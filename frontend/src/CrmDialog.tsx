import { useEffect, useMemo, useRef, useState } from 'react'
import { SearchableSelect } from './SearchableSelect'

interface TranscriptOption { id: string; title: string; startedAt?: string | null }
type TargetType = 'opportunity' | 'account' | 'contact'
interface CrmTarget {
  id: string
  name: string
  ownerName?: string
  customerName?: string
  contactName?: string
  email?: string
}
interface Context {
  description: string
  privacyReviewId?: string; privacyEpoch?: number; retentionDeadline?: number
  sourceText: string
  sourceHash: string
  sourceKind: string
  crmUrl: string
  targets: Record<TargetType, CrmTarget[]>
  selectedTargetType: TargetType
  selectedTargetId: string
  selectionReason?: string
  targetWarnings?: string[]
  transcripts: TranscriptOption[]
  selectedTranscriptId: string
  subject: string
  durationMinutes: number
  defaultDirection: 'incoming' | 'outgoing'
}
interface Result {
  id: string
  url: string
  targetName?: string
  targetType?: TargetType
  completionWarning?: string | null
  attachmentWarning?: string | null
}

function transcriptLabel(transcript: TranscriptOption): string {
  const time = transcript.startedAt
    ? new Date(transcript.startedAt).toLocaleString([], {
        month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
      })
    : ''
  return `${time ? `${time} · ` : ''}${transcript.title}`
}

function targetTypeLabel(targetType: TargetType): string {
  return { opportunity: 'Opportunity', account: 'Account', contact: 'Contact' }[targetType]
}

function targetLabel(target: CrmTarget, targetType: TargetType): string {
  const details = targetType === 'contact'
    ? [target.customerName, target.email].filter(Boolean)
    : [target.customerName, target.ownerName].filter(Boolean)
  return `${target.name}${details.length ? ` — ${details.join(' · ')}` : ''}`
}

export function CrmDialog({ onClose, initialTranscriptId = "" }: { onClose: () => void; initialTranscriptId?: string }) {
  const [ctx, setCtx] = useState<Context | null>(null)
  const [transcriptId, setTranscriptId] = useState('')
  const [targetType, setTargetType] = useState<TargetType>('opportunity')
  const [targetId, setTargetId] = useState('')
  const [subject, setSubject] = useState('')
  const [description, setDescription] = useState('')
  const [attachSource, setAttachSource] = useState(false)
  const [direction, setDirection] = useState<'incoming' | 'outgoing'>('outgoing')
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const [reason, setReason] = useState('')
  const [needsConnect, setNeedsConnect] = useState(false)
  const [connectMsg, setConnectMsg] = useState('')
  const createInFlight = useRef(false)
  useEffect(() => {
    if (!ctx?.privacyReviewId) return
    let active = true
    const expire = () => { if (active) { setCtx(null); setDescription(''); setAttachSource(false); onClose() } }
    async function check() {
      try {
        if (ctx?.retentionDeadline && Date.now() >= ctx.retentionDeadline * 1000) { expire(); return }
        const response = await fetch(`/api/notes/insights/${ctx?.privacyReviewId}`, {cache:'no-store'})
        if (!response.ok) { expire(); return }
        const value = await response.json()
        if (value.privacyEpoch !== ctx?.privacyEpoch || !value.context?.retainTranscript) expire()
      } catch { expire() }
    }
    void check()
    const timer = window.setInterval(check, 2000)
    return () => { active = false; window.clearInterval(timer) }
  }, [ctx?.privacyReviewId, ctx?.privacyEpoch, ctx?.retentionDeadline, onClose])

  const load = (selectedTranscriptId = '', refresh = false) => {
    setLoading(true); setErr(''); setCtx(null); setResult(null); setNeedsConnect(false)
    const query = new URLSearchParams()
    if (selectedTranscriptId) query.set('transcript', selectedTranscriptId)
    if (refresh) query.set('refresh', 'true')
    const suffix = query.toString() ? `?${query.toString()}` : ''
    fetch(`/api/crm/context${suffix}`)
      .then((response) => response.json())
      .then((data) => {
        if (!data.ok) {
          if (data.needsConnect) setNeedsConnect(true)
          else setErr(data.error || 'CRM unavailable')
          return
        }
        const next = data as Context
        setCtx(next)
        setTranscriptId(next.selectedTranscriptId || '')
        setTargetType(next.selectedTargetType || 'opportunity')
        setTargetId(next.selectedTargetId || '')
        setReason(next.selectionReason || '')
        setSubject(next.subject || '')
        setDescription(next.description || '')
        setAttachSource(false)
        setDirection(next.defaultDirection || 'outgoing')
      })
      .catch(() => setErr('Could not load Dynamics 365 CRM data'))
      .finally(() => setLoading(false))
  }
  useEffect(() => { load(initialTranscriptId) }, [])

  const connect = () => {
    setConnectMsg('Opening browser — complete the Microsoft sign-in…')
    fetch('/api/crm/connect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      .then((response) => response.json())
      .then((data) => {
        if (!data.ok) { setConnectMsg(data.error || 'CRM connect failed'); return }
        setConnectMsg('')
        load(initialTranscriptId)
      })
      .catch(() => setConnectMsg('CRM connect failed'))
  }

  const selectedTarget = useMemo(
    () => ctx?.targets[targetType]?.find((item) => item.id === targetId) ?? null,
    [ctx, targetId, targetType],
  )

  const rememberTarget = (nextType: TargetType, nextId: string) => {
    setTargetType(nextType)
    setTargetId(nextId)
    // The caption explains a suggestion; once this is the user's own pick it
    // would only be noise.
    setReason('')
    fetch('/api/crm/choice', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetType: nextType,
        targetId: nextId,
        transcriptId,
      }),
    }).catch(() => {})
  }

  const changeTargetType = (nextType: TargetType) => {
    rememberTarget(nextType, ctx?.targets[nextType]?.[0]?.id || '')
  }

  const create = () => {
    if (createInFlight.current) return
    createInFlight.current = true
    setBusy(true); setErr('')
    fetch('/api/crm/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        transcriptId,
        targetType,
        targetId,
        subject,
        direction,
        durationMinutes: ctx?.durationMinutes,
        description, attachSource, sourceHash: ctx?.sourceHash,
      }),
    })
      .then((response) => response.json())
      .then((data) => {
        if (!data.ok) { setErr(data.error || 'Could not create CRM phone call'); return }
        setResult(data as Result)
      })
      .catch(() => setErr('Could not create CRM phone call'))
      .finally(() => {
        createInFlight.current = false
        setBusy(false)
      })
  }

  if (result) {
    return (
      <div className="settings workspace-panel crm-dialog integration-dialog">
        <div className="settings-head"><span>CRM phone call created</span></div>
        <div className="settings-body">
          <div className="onenote-default">
            <span className="settings-flabel">{targetTypeLabel(result.targetType || targetType)}</span>
            <strong>{result.targetName || selectedTarget?.name || 'Dynamics 365'}</strong>
            <span>The completed phone call was added to the timeline.</span>
          </div>
          {result.completionWarning && <p role="alert">{result.completionWarning}</p>}
          {result.attachmentWarning && (
            <div className="jira-error">
              The phone call was created, but the transcript note failed: {result.attachmentWarning}
            </div>
          )}
        </div>
        <div className="settings-foot">
          <span className="settings-status">Done</span>
          <span className="settings-buttons">
            <button className="ghost" onClick={() => window.open(result.url, '_blank')}>Open phone call</button>
            <button className="primary" onClick={onClose}>Close</button>
          </span>
        </div>
      </div>
    )
  }

  return (
    <div className="settings workspace-panel crm-dialog integration-dialog">
      <div className="settings-head"><span>Add phone call to Dynamics 365</span></div>
      <div className="settings-body">
        {loading && (
          <div className="dialog-loading" role="status" aria-live="polite">
            <span className="spinner" aria-hidden="true" />
            <span>Loading accessible CRM records...</span>
          </div>
        )}
        {err && <div className="jira-error"><pre className="jira-errtext">⚠️ {err}</pre></div>}
        {needsConnect && (
          <div className="jira-connect-prompt">
            <p className="muted">
              Dynamics 365 isn’t connected yet. Sign in to grant this app access to
              your CRM records.
            </p>
            <span className="settings-buttons">
              <button className="primary" onClick={connect}>Connect CRM</button>
              <button className="ghost" onClick={() => load(initialTranscriptId)}>I’ve connected</button>
            </span>
            {connectMsg && <div className="jira-msg">{connectMsg}</div>}
          </div>
        )}
        {ctx && (
          <>
            {(ctx.transcripts?.length ?? 0) > 1 && (
              <>
                <div className="dialog-section">Source</div>
                <label className="settings-field field-block compact-field">
                  <span className="settings-flabel">Transcript</span>
                  <select value={transcriptId} onChange={(event) => load(event.target.value)}>
                    {ctx.transcripts.map((item) => (
                      <option key={item.id} value={item.id}>{transcriptLabel(item)}</option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <div className="dialog-section">Destination</div>
            {Boolean(ctx.targetWarnings?.length) && (
              <div className="jira-msg">{ctx.targetWarnings?.join(' · ')}</div>
            )}
            <label className="settings-field">
              <span className="settings-flabel">Regarding type</span>
              <select value={targetType}
                onChange={(event) => changeTargetType(event.target.value as TargetType)}>
                <option value="opportunity" disabled={!ctx.targets.opportunity.length}>Opportunity</option>
                <option value="account" disabled={!ctx.targets.account.length}>Account (company)</option>
                <option value="contact" disabled={!ctx.targets.contact.length}>Contact (person)</option>
              </select>
            </label>
            <label className="settings-field field-block compact-field">
              <span className="settings-flabel">{targetTypeLabel(targetType)}</span>
              <SearchableSelect
                value={targetId}
                options={ctx.targets[targetType].map((item) => ({
                  value: item.id,
                  label: targetLabel(item, targetType),
                }))}
                onChange={(nextTargetId) => rememberTarget(targetType, nextTargetId)}
                placeholder={`Search ${targetTypeLabel(targetType).toLocaleLowerCase()}s…`}
                maxVisibleOptions={100}
              />
            </label>
            {reason && <span className="field-reason">Suggested — {reason}</span>}
            <label className="settings-field">
              <span className="settings-flabel">Direction</span>
              <select value={direction} onChange={(event) => setDirection(event.target.value as 'incoming' | 'outgoing')}>
                <option value="outgoing">Outgoing</option>
                <option value="incoming">Incoming</option>
              </select>
            </label>
            <div className="jira-msg">
              Call from: {direction === 'outgoing' ? 'signed-in CRM user' : (selectedTarget?.contactName || selectedTarget?.name || 'selected CRM record')}
              {' '}· Call to: {direction === 'outgoing' ? (selectedTarget?.contactName || selectedTarget?.name || 'selected CRM record') : 'signed-in CRM user'}
            </div>
            <label className="settings-field field-block compact-field">
              <span className="settings-flabel">Subject</span>
              <input type="text" maxLength={200} value={subject} onChange={(event) => setSubject(event.target.value)} />
            </label>
            <label className="settings-field field-block"><span>Description</span><textarea aria-label="Description" value={description} onChange={e => setDescription(e.target.value)} /></label>
            <label><input type="checkbox" checked={attachSource} onChange={e => setAttachSource(e.target.checked)} />Attach source ({ctx.sourceKind})</label>
            {attachSource && <details><summary>Attachment preview</summary><pre style={{whiteSpace: "pre-wrap"}}>{ctx.sourceText}</pre></details>}
            <div className="jira-msg">
              The reviewed description is added to the phone call. Only the selected source is attached when you enable the checkbox.
              {' '}Creates a completed {ctx.durationMinutes}-minute phone call only after you confirm below.
            </div>
          </>
        )}
      </div>
      <div className="settings-foot">
        <span className="settings-status">{busy ? 'Creating CRM phone call...' : ''}</span>
        <span className="settings-buttons">
          <button className="ghost" onClick={() => load(transcriptId, true)}
            disabled={busy || loading}>
            {loading && <span className="spinner button-spinner" aria-hidden="true" />}
            <span>{loading ? 'Refreshing...' : 'Refresh'}</span>
          </button>
          <button className="ghost" onClick={onClose} disabled={busy}>Cancel</button>
          {!needsConnect && <button className="primary" onClick={create}
            disabled={busy || loading || !ctx || !targetId || !subject.trim()}>
            {busy && <span className="spinner button-spinner" aria-hidden="true" />}
            <span>{busy ? 'Creating...' : 'Create phone call'}</span>
          </button>}
        </span>
      </div>
    </div>
  )
}
