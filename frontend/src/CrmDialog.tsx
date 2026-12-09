import { IntegrationAvailability } from './IntegrationAvailability'
import { t as tr } from './i18n'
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
  return { opportunity: tr('toolUI.opportunity'), account: tr('toolUI.account'), contact: tr('toolUI.contact') }[targetType]
}

function targetLabel(target: CrmTarget, targetType: TargetType): string {
  const details = targetType === 'contact'
    ? [target.customerName, target.email].filter(Boolean)
    : [target.customerName, target.ownerName].filter(Boolean)
  return `${target.name}${details.length ? ` — ${details.join(' · ')}` : ''}`
}

export function CrmDialog({ onClose, onSettings, initialTranscriptId = "", meeting }: { onClose: () => void; onSettings?: () => void; initialTranscriptId?: string; meeting?: {label:string; change?:()=>void} }) {
  const [ctx, setCtx] = useState<Context | null>(null)
  const [transcriptId, setTranscriptId] = useState('')
  const [targetType, setTargetType] = useState<TargetType>('opportunity')
  const [targetId, setTargetId] = useState('')
  const [subject, setSubject] = useState('')
  const [description, setDescription] = useState('')
  const [attachSource, setAttachSource] = useState(false)
  const [direction, setDirection] = useState<'incoming' | 'outgoing'>('outgoing')
  const [loading, setLoading] = useState(true)
  const [unavailable, setUnavailable] = useState(false)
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
    setUnavailable(false)
    setLoading(true); setErr(''); setCtx(null); setResult(null); setNeedsConnect(false)
    const query = new URLSearchParams()
    if (selectedTranscriptId) query.set('transcript', selectedTranscriptId)
    if (refresh) query.set('refresh', 'true')
    const suffix = query.toString() ? `?${query.toString()}` : ''
    fetch(`/api/crm/context${suffix}`)
      .then((response) => response.json())
      .then((data) => {
        if (!data.ok) {
          setUnavailable(data.disabled === true)
          if (data.needsConnect) setNeedsConnect(true)
          else setErr(data.error || tr('toolUI.cRMUnavailable'))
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

  if (!ctx && !result && (meeting || unavailable || (!loading && err && !needsConnect))) return <IntegrationAvailability
    service="crm" disabled={unavailable} loading={loading} needsConnect={needsConnect} message={connectMsg}
    error={err} meeting={meeting?.label} close={onClose} settings={onSettings && (() => onSettings())} connect={connect}
    retry={() => load(transcriptId || initialTranscriptId, true)} />
  if (meeting && ctx && !needsConnect && !result) return <div className="mock-detail crm-page">
    <div className="page-heading"><h1>{tr('exportUI.crmTitle')}</h1></div><div className="meeting-context"><strong>{meeting.label}</strong>{meeting.change && <button className="text-action" onClick={meeting.change}>{tr('compactActions.change')}</button>}</div><p className="fine">{tr('exportUI.crmHint')}</p>
    {err&&<p role="alert">{err}</p>}
    <section className="surface"><div className="form-grid"><label>{tr('exportUI.recordType')}<select disabled={busy} value={targetType} onChange={e=>changeTargetType(e.target.value as TargetType)}>{(['opportunity','account','contact'] as const).map(type=><option value={type} key={type} disabled={!ctx.targets[type].length}>{tr('exportUI.'+type)}</option>)}</select></label>
      <label>{tr('exportUI.record')}<SearchableSelect disabled={busy} ariaLabel={tr('exportUI.record')} value={targetId} options={ctx.targets[targetType].map(item=>({value:item.id,label:targetLabel(item,targetType)}))} onChange={id=>rememberTarget(targetType,id)} placeholder={tr('toolUI.searchRecords')}/></label>
      <label className="full">{tr('toolUI.subject')}<input disabled={busy} maxLength={200} value={subject} onChange={e=>setSubject(e.target.value)}/></label><label className="full">{tr('toolUI.description')}<textarea disabled={busy} rows={3} value={description} onChange={e=>setDescription(e.target.value)}/></label>
      <label>{tr('exportUI.duration')}<input readOnly value={`${ctx.durationMinutes} ${tr('mockup.minutesFull')}`}/></label><label>{tr('toolUI.direction')}<select disabled={busy} value={direction} onChange={e=>setDirection(e.target.value as 'incoming'|'outgoing')}><option value="outgoing">{tr('toolUI.outgoing')}</option><option value="incoming">{tr('toolUI.incoming')}</option></select></label></div>
      <label className="check"><input type="checkbox" disabled={busy} checked={attachSource} onChange={e=>setAttachSource(e.target.checked)}/>{tr(ctx.sourceKind==='notes'?'exportUI.attachNotes':'toolUI.attachSource')}{ctx.sourceKind==='notes'?'':ctx.sourceKind+')'}</label>
      {attachSource&&<div className="document-preview"><span className="eyebrow">{tr('toolUI.attachmentPreview')}</span><pre>{ctx.sourceText}</pre></div>}
      <p className="fine">{tr('exportUI.crmVisibility')}</p>{ctx.targetWarnings?.map(w=><p role="alert" key={w}>{w}</p>)}</section>
    <div className="bottom-actions"><button className="action" disabled={busy} onClick={onClose}>{tr('toolUI.cancel')}</button><button className="action primary" disabled={busy||loading||!targetId||!subject.trim()} onClick={create}>{tr(busy?'toolUI.creating':'exportUI.createCall')}</button></div>
  </div>
  if (result) {
    return (
      <div className="settings workspace-panel crm-dialog integration-dialog">
        <div className="settings-head"><span>{tr('toolUI.cRMPhoneCallCreated')} </span></div>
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
          <span className="settings-status">{tr('toolUI.done')} </span>
          <span className="settings-buttons">
            <button className="ghost" onClick={() => window.open(result.url, '_blank')}>{tr('toolUI.openPhoneCall')} </button>
            <button className="primary" onClick={onClose}>{tr('toolUI.close')} </button>
          </span>
        </div>
      </div>
    )
  }

  return (
    <div className="settings workspace-panel crm-dialog integration-dialog">
      <div className="settings-head"><span>{tr('toolUI.addPhoneCallToDynamics365')} </span></div>
      <div className="settings-body">
        {loading && (
          <div className="dialog-loading" role="status" aria-live="polite">
            <span className="spinner" aria-hidden="true" />
            <span>{tr('toolUI.loadingAccessibleCRMRecords')} </span>
          </div>
        )}
        {err && <div className="jira-error"><pre className="jira-errtext">⚠️ {err}</pre></div>}
        {needsConnect && (
          <div className="jira-connect-prompt">
            <p className="muted">{tr('toolUI.dynamics365IsnTConnectedYetSignInToGrantThisAppAccessToYourCRMRecords')} </p>
            <span className="settings-buttons">
              <button className="primary" onClick={connect}>{tr('toolUI.connectCRM')} </button>
              <button className="ghost" onClick={() => load(initialTranscriptId)}>{tr('toolUI.iVeConnected')} </button>
            </span>
            {connectMsg && <div className="jira-msg">{connectMsg}</div>}
          </div>
        )}
        {ctx && (
          <>
            {(ctx.transcripts?.length ?? 0) > 1 && (
              <>
                <div className="dialog-section">{tr('toolUI.source')} </div>
                <label className="settings-field field-block compact-field">
                  <span className="settings-flabel">{tr('toolUI.transcript')} </span>
                  <select value={transcriptId} onChange={(event) => load(event.target.value)}>
                    {ctx.transcripts.map((item) => (
                      <option key={item.id} value={item.id}>{transcriptLabel(item)}</option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <div className="dialog-section">{tr('toolUI.destination')} </div>
            {Boolean(ctx.targetWarnings?.length) && (
              <div className="jira-msg">{ctx.targetWarnings?.join(' · ')}</div>
            )}
            <label className="settings-field">
              <span className="settings-flabel">{tr('toolUI.regardingType')} </span>
              <select value={targetType}
                onChange={(event) => changeTargetType(event.target.value as TargetType)}>
                <option value="opportunity" disabled={!ctx.targets.opportunity.length}>{tr('toolUI.opportunity')} </option>
                <option value="account" disabled={!ctx.targets.account.length}>{tr('toolUI.accountCompany')} </option>
                <option value="contact" disabled={!ctx.targets.contact.length}>{tr('toolUI.contactPerson')} </option>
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
                placeholder={tr('toolUI.searchRecords')}
                maxVisibleOptions={100}
              />
            </label>
            {reason && <span className="field-reason">{tr('toolUI.suggested')} {reason}</span>}
            <label className="settings-field">
              <span className="settings-flabel">{tr('toolUI.direction')} </span>
              <select value={direction} onChange={(event) => setDirection(event.target.value as 'incoming' | 'outgoing')}>
                <option value="outgoing">{tr('toolUI.outgoing')} </option>
                <option value="incoming">{tr('toolUI.incoming')} </option>
              </select>
            </label>
            <div className="jira-msg">{tr('toolUI.callFrom')} {direction === 'outgoing' ? tr('toolUI.signedInCRMUser') : (selectedTarget?.contactName || selectedTarget?.name || tr('toolUI.selectedCRMRecord'))}
              {' '}{tr('toolUI.callTo')} {direction === 'outgoing' ? (selectedTarget?.contactName || selectedTarget?.name || tr('toolUI.selectedCRMRecord')) : tr('toolUI.signedInCRMUser')}
            </div>
            <label className="settings-field field-block compact-field">
              <span className="settings-flabel">{tr('toolUI.subject')} </span>
              <input type="text" maxLength={200} value={subject} onChange={(event) => setSubject(event.target.value)} />
            </label>
            <label className="settings-field field-block"><span>{tr('toolUI.description')} </span><textarea aria-label={tr('toolUI.description')} value={description} onChange={e => setDescription(e.target.value)} /></label>
            <label><input type="checkbox" checked={attachSource} onChange={e => setAttachSource(e.target.checked)} />{tr('toolUI.attachSource')}{ctx.sourceKind})</label>
            {attachSource && <details><summary>{tr('toolUI.attachmentPreview')} </summary><pre style={{whiteSpace: "pre-wrap"}}>{ctx.sourceText}</pre></details>}
            <div className="jira-msg">{tr('toolUI.theReviewedDescriptionIsAddedToThePhoneCallOnlyTheSelectedSourceIsAttachedWhenYouEnableTheCheckbox')} {' '}{tr('toolUI.callRecordHint', {minutes: ctx.durationMinutes})}
            </div>
          </>
        )}
      </div>
      <div className="settings-foot">
        <span className="settings-status">{busy ? tr('toolUI.creatingCRMPhoneCall') : ''}</span>
        <span className="settings-buttons">
          <button className="ghost" onClick={() => load(transcriptId, true)}
            disabled={busy || loading}>
            {loading && <span className="spinner button-spinner" aria-hidden="true" />}
            <span>{loading ? tr('toolUI.refreshing') : tr('toolUI.refresh')}</span>
          </button>
          <button className="ghost" onClick={onClose} disabled={busy}>{tr('toolUI.cancel')} </button>
          {!needsConnect && <button className="primary" onClick={create}
            disabled={busy || loading || !ctx || !targetId || !subject.trim()}>
            {busy && <span className="spinner button-spinner" aria-hidden="true" />}
            <span>{busy ? tr('toolUI.creating') : tr('toolUI.createPhoneCall')}</span>
          </button>}
        </span>
      </div>
    </div>
  )
}
