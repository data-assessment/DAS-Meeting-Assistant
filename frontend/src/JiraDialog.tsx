import { IntegrationAvailability } from './IntegrationAvailability'
import { t as tr } from './i18n'
import { useEffect, useState } from 'react'
import { SearchableSelect } from './SearchableSelect'

interface Org { id: string; name: string }
interface IssueType { id: string; name: string }
interface JiraSpace { id: string; key: string; name: string; type?: string }
interface TranscriptOption { id: string; title: string; startedAt?: string | null }
interface Context {
  projectKey?: string
  spaces?: JiraSpace[]
  title?: string
  description?: string
  transcripts?: TranscriptOption[]
  selectedTranscriptId?: string
  organizations?: Org[]
  defaultOrgId?: string
  orgReason?: string
  spaceReason?: string
  issueTypes?: IssueType[]
  defaultIssueType?: string
}
interface JiraTopic { id: string; title: string }
interface JiraDraft { title: string; description: string; evidence?: string; included?: boolean }
interface CreateResult { title: string; key?: string; url?: string; orgSet?: boolean; error?: string }

function transcriptLabel(transcript: TranscriptOption): string {
  const time = transcript.startedAt
    ? new Date(transcript.startedAt).toLocaleString([], {
        month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
      })
    : ''
  return `${time ? `${time} · ` : ''}${transcript.title}`
}

// transcriptId ties the choice to the meeting, so the next occurrence of a
// recurring meeting starts from the same space and organization.
function rememberChoice(
  orgId: string, issueType: string, projectKey = '', transcriptId = '',
) {
  fetch('/api/jira/choice', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orgId, issueType, projectKey, transcriptId }),
  }).catch(() => {})
}

function rememberProject(projectKey: string, transcriptId = '') {
  fetch('/api/jira/choice', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectKey, transcriptId }),
  }).catch(() => {})
}

export function JiraDialog({ onClose, onSettings, initialTranscriptId = "", meeting }: { onClose: () => void; onSettings?: () => void; initialTranscriptId?: string; meeting?: {label:string; change?:()=>void} }) {
  const [ctx, setCtx] = useState<Context | null>(null)
  const [err, setErr] = useState('')
  const [orgId, setOrgId] = useState('')
  const [issueType, setIssueType] = useState('')
  const [transcriptId, setTranscriptId] = useState('')
  const [title, setTitle] = useState('')
  const [loading, setLoading] = useState(true)
  const [unavailable, setUnavailable] = useState(false)
  const [busy, setBusy] = useState(false)
  const [topicBusy, setTopicBusy] = useState(false)
  const [topics, setTopics] = useState<JiraTopic[]>([])
  const [editingTopicId, setEditingTopicId] = useState('')
  const [topicMsg, setTopicMsg] = useState('')
  const [orgReason, setOrgReason] = useState('')
  const [spaceReason, setSpaceReason] = useState('')
  const [needsConnect, setNeedsConnect] = useState(false)
  const [connectMsg, setConnectMsg] = useState('')
  const [results, setResults] = useState<CreateResult[]>([])
  const [drafts, setDrafts] = useState<JiraDraft[]>([])
  const [description, setDescription] = useState('')

  const load = (selectedTranscriptId = '', selectedProjectKey = '', refresh = false) => {
    setDrafts([]); setErr(''); setNeedsConnect(false); setCtx(null); setTopics([]); setEditingTopicId(''); setTopicMsg(''); setResults([])
    setUnavailable(false)
    setLoading(true)
    const params = new URLSearchParams()
    if (selectedTranscriptId) params.set('transcript', selectedTranscriptId)
    if (selectedProjectKey) params.set('project', selectedProjectKey)
    if (refresh) params.set('refresh', 'true')
    const suffix = params.toString() ? `?${params.toString()}` : ''
    fetch(`/api/jira/context${suffix}`).then((r) => r.json()).then((d) => {
      if (!d.ok) {
        setUnavailable(d.disabled === true)
        if (d.needsConnect) setNeedsConnect(true)
        else setErr(d.error || tr('toolUI.jiraUnavailable'))
        return
      }
      setCtx(d)
      setTranscriptId(d.selectedTranscriptId || '')
      setOrgId(d.defaultOrgId || '')
      setOrgReason(d.orgReason || '')
      setSpaceReason(d.spaceReason || '')
      setIssueType(d.defaultIssueType || '')
      setTitle(d.title || '')
      setDescription(d.description || '')
    }).catch(() => setErr(tr('toolUI.failedToLoadJiraContext')))
      .finally(() => setLoading(false))
  }
  useEffect(() => { load(initialTranscriptId) }, [])

  const connect = () => {
    setConnectMsg(tr('toolUI.openingBrowserCompleteTheAtlassianConsent'))
    fetch('/api/jira/connect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then((r) => r.json()).then((d) => {
      if (!d.ok) { setConnectMsg(d.error || tr('toolUI.connectFailed')); return }
      // Poll until connected, then load the form automatically.
      let tries = 0
      const id = window.setInterval(() => {
        tries += 1
        fetch('/api/jira/status').then((r) => r.json()).then((s) => {
          if (s.connected) { window.clearInterval(id); load(initialTranscriptId) }
          else if (tries > 40) window.clearInterval(id)
        }).catch(() => {})
      }, 3000)
    }).catch(() => setConnectMsg(tr('toolUI.connectFailed')))
  }

  const createIssue = (nextTitle: string, description: string): Promise<CreateResult> => {
    return fetch('/api/jira/create', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectKey: ctx?.projectKey, issueType, orgId, title: nextTitle,
        transcriptId, description }),
    })
      .then((r) => r.json())
      .then((d) => d.ok
        ? { title: nextTitle, key: d.key, url: d.url, orgSet: d.orgSet }
        : { title: nextTitle, error: d.error || 'Create failed' })
      .catch(() => ({ title: nextTitle, error: 'Create failed' }))
  }

  const create = () => {
    setBusy(true); setErr('')
    createIssue(title, description).then((nextResult) => {
      setBusy(false)
      nextResult.error ? setErr(nextResult.error) : setResults([nextResult])
    })
  }

  const detectTopics = () => {
    setDrafts([]); setTopicBusy(true); setErr(''); setTopicMsg('')
    fetch('/api/jira/topics', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcriptId }),
    })
      .then((r) => r.json())
      .then((d) => {
        setTopicBusy(false)
        if (!d.ok) { setErr(d.error || 'Topic detection failed'); return }
        const nextTopics = Array.isArray(d.topics) ? d.topics : []
        setTopicMsg(d.message || `Detected ${nextTopics.length} ${nextTopics.length === 1 ? 'topic' : 'topics'}.`)
        setTopics(nextTopics.map((item: Partial<JiraTopic>, index: number) => ({
          id: `${Date.now()}-${index}`,
          title: item.title || '',
        })))
        setEditingTopicId('')
      })
      .catch(() => { setTopicBusy(false); setErr('Topic detection failed') })
  }

  const updateTopic = (id: string, patch: Partial<JiraTopic>) => {
    setDrafts([])
    setTopics((prev) => prev.map((item) => item.id === id ? { ...item, ...patch } : item))
  }

  const addTopic = () => {
    const id = `${Date.now()}-${topics.length}`
    setDrafts([])
    setTopics((prev) => [...prev, { id, title: title || 'New Jira topic' }])
    setEditingTopicId(id)
  }

  const draftTopics = async () => {
    const confirmed = topics
      .map((item) => ({ ...item, title: item.title.trim() }))
      .filter((item) => item.title)
    if (!confirmed.length) { setErr(tr('toolUI.addAtLeastOneTopicTitle')); return }
    setBusy(true); setErr(''); setResults([])
    const drafts = await fetch('/api/jira/drafts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcriptId, topics: confirmed.map((item) => item.title) }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (!d.ok) throw new Error(d.error || tr('toolUI.ticketDraftingFailed'))
        return (Array.isArray(d.tickets) ? d.tickets : []) as JiraDraft[]
      })
      .catch((exc) => {
        setErr(exc instanceof Error ? exc.message : tr('toolUI.ticketDraftingFailed'))
        return []
      })
    if (!drafts.length) { setBusy(false); return }
    setDrafts(drafts)
    setBusy(false)
  }
  const createReviewedDrafts = async () => {
    setBusy(true); setErr('')
    const nextResults: CreateResult[] = []
    for (const item of drafts.filter(draft => draft.included !== false)) {
      const nextResult = await createIssue(item.title, item.description)
      nextResults.push(nextResult)
    }
    setResults(nextResults); setBusy(false)
  }

  if (!ctx && !results.length && (meeting || unavailable || (!loading && err && !needsConnect))) return <IntegrationAvailability
    service="jira" disabled={unavailable} loading={loading} needsConnect={needsConnect} message={connectMsg}
    error={err} meeting={meeting?.label} close={onClose} settings={onSettings && (() => onSettings())} connect={connect}
    retry={() => load(transcriptId || initialTranscriptId, '', true)} />
  if (meeting && ctx && !needsConnect && !results.length) return <div className="mock-detail jira-page">
    <div className="page-heading"><h1>{tr('toolUI.createJiraTicket')}</h1></div><div className="meeting-context"><strong>{meeting.label}</strong>{meeting.change && <button className="text-action" onClick={meeting.change}>{tr('compactActions.change')}</button>}</div>
    {err&&<p role="alert">{err}</p>}
    <section className="surface"><div className="form-grid three">
      <label>{tr('exportUI.project')}<select disabled={busy||loading} value={ctx.projectKey||''} onChange={e=>{rememberProject(e.target.value,transcriptId);load(transcriptId,e.target.value)}}>{ctx.spaces?.length?ctx.spaces.map(space=><option key={space.key} value={space.key}>{space.key} · {space.name}</option>):<option value={ctx.projectKey}>{ctx.projectKey}</option>}</select></label>
      <label>{tr('toolUI.issueType')}<select disabled={busy} value={issueType} onChange={e=>{setIssueType(e.target.value);rememberChoice(orgId,e.target.value,ctx.projectKey,transcriptId)}}>{ctx.issueTypes?.map(item=><option key={item.id} value={item.name}>{item.name}</option>)}</select></label>
      <label>{tr('exportUI.organization')}<select disabled={busy} value={orgId} onChange={e=>{setOrgId(e.target.value);rememberChoice(e.target.value,issueType,ctx.projectKey,transcriptId)}}><option value="">{tr('toolUI.none')}</option>{ctx.organizations?.map(org=><option key={org.id} value={org.id}>{org.name}</option>)}</select></label>
    </div><div className="divider"/>
    {drafts.length?drafts.map((draft,index)=>{const fields=<><label className="check"><input type="checkbox" disabled={busy} checked={draft.included!==false} onChange={e=>setDrafts(old=>old.map((d,i)=>i===index?{...d,included:e.target.checked}:d))}/>{tr('toolUI.createThisTicket')}</label><label>{tr('toolUI.title')}<input maxLength={255} disabled={busy} value={draft.title} onChange={e=>setDrafts(old=>old.map((d,i)=>i===index?{...d,title:e.target.value}:d))}/></label><label>{tr('toolUI.description')}<textarea aria-label={tr('toolUI.description')} rows={4} disabled={busy} value={draft.description} onChange={e=>setDrafts(old=>old.map((d,i)=>i===index?{...d,description:e.target.value}:d))}/></label>{draft.evidence&&<div className="source-note"><span>{tr('toolUI.modelProposedEvidenceVerify')}</span>{draft.evidence}</div>}</>;return index===0?<div className="jira-first-draft" key={index}><h2>{tr('toolUI.ticketNumber',{number:index+1})}</h2>{fields}</div>:<details key={index}><summary>{tr('toolUI.ticketNumber',{number:index+1})+' · '+draft.title}</summary>{fields}</details>}) : <>
      <label>{tr('toolUI.title')}<input disabled={busy} value={title} onChange={e=>setTitle(e.target.value)}/></label><label>{tr('toolUI.description')}<textarea rows={4} disabled={busy} value={description} onChange={e=>setDescription(e.target.value)}/></label>
      {topics.length>0&&<div>{topics.map(topic=><label key={topic.id}>{tr('toolUI.title')}<input value={topic.title} onChange={e=>updateTopic(topic.id,{title:e.target.value})}/></label>)}</div>}
      <div className="actions"><button className="text-action" disabled={busy||topicBusy} onClick={detectTopics}>{tr('toolUI.detectTopics')}</button>{topics.length>0&&<><button className="text-action" onClick={addTopic}>{tr('toolUI.addTopic')}</button><button className="action" disabled={busy||topicBusy} onClick={draftTopics}>{tr('toolUI.prepareEditableDrafts')}</button></>}</div>
    </>}
    {topicMsg&&!drafts.length&&<p role="status">{topicMsg}</p>}</section>
    <div className="bottom-actions"><button className="action" disabled={busy} onClick={onClose}>{tr('toolUI.cancel')}</button><button className="action primary" disabled={busy||topicBusy||loading||!issueType||(!drafts.length&&!title.trim())||(drafts.length>0&&!drafts.some(d=>d.included!==false))} onClick={drafts.length?createReviewedDrafts:create}>{busy?tr('toolUI.creating'):drafts.length?tr('toolUI.createTickets',{count:drafts.filter(d=>d.included!==false).length}):tr('toolUI.createOneTicket')}</button></div>
  </div>
  return (
    <div className="settings workspace-panel integration-dialog">
      <div className="settings-head"><span>{tr('toolUI.createJiraTicket')} </span></div>
      <div className="settings-body">
        {err && (
          <div className="jira-error">
            <pre className="jira-errtext">⚠️ {err}</pre>
            <button className="ghost" onClick={() => navigator.clipboard?.writeText(err)}>{tr('toolUI.copy')} </button>
          </div>
        )}
        {results.length ? (
          <div className="jira-results">
            {results.map((item, index) => (
              <div className="jira-result" key={`${item.title}-${index}`}>
                <strong>{item.title}</strong>
                {item.error ? (
                  <span className="jira-result-error">{item.error}</span>
                ) : item.url ? (
                  <a href={item.url} target="_blank" rel="noreferrer">{item.key}</a>
                ) : (
                  <span>{item.key}</span>
                )}
                {item.orgSet === false && <div className="jira-msg">{tr('toolUI.organizationCouldnTBeAttached')} </div>}
              </div>
            ))}
          </div>
        ) : needsConnect ? (
          <div className="jira-connect-prompt">
            <p className="muted">{tr('toolUI.jiraIsnTConnectedYetSignInToAtlassianSeparateFromTheMicrosoftSignInToCreateTickets')} </p>
            <span className="settings-buttons">
              <button className="primary" onClick={connect}>{tr('toolUI.connectJira')} </button>
              <button className="ghost" onClick={() => load(initialTranscriptId)}>{tr('toolUI.iVeConnected')} </button>
            </span>
            {connectMsg && <div className="jira-msg">{connectMsg}</div>}
          </div>
        ) : !ctx ? (
          <div className="dialog-loading" role="status" aria-live="polite">
            <span className="spinner" aria-hidden="true" />
            <span>{loading ? tr('toolUI.loadingJiraData') : tr('toolUI.loading')}</span>
          </div>
        ) : (
          <>
            {(ctx.transcripts?.length ?? 0) > 1 && (
              <>
                <div className="dialog-section">{tr('toolUI.source')} </div>
                <label className="settings-field field-block compact-field">
                  <span className="settings-flabel">{tr('toolUI.transcript')} </span>
                  <select value={transcriptId} onChange={(e) => load(e.target.value, ctx.projectKey || '')}>
                    {(ctx.transcripts ?? []).map((t) => (
                      <option key={t.id} value={t.id}>{transcriptLabel(t)}</option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <div className="dialog-section">{tr('toolUI.destination')} </div>
            {(ctx.spaces?.length ?? 0) > 1 && (
              <label className="settings-field field-block compact-field">
                <span className="settings-flabel">{tr('toolUI.space')} </span>
                <SearchableSelect
                  value={ctx.projectKey || ''}
                  options={(ctx.spaces ?? []).map((space) => ({
                    value: space.key,
                    label: `${space.name} (${space.key})`,
                  }))}
                  onChange={(projectKey) => {
                    setSpaceReason('')
                    rememberProject(projectKey, transcriptId)
                    load(transcriptId, projectKey)
                  }}
                  placeholder={tr('toolUI.searchJiraSpaces')}
                />
              </label>
            )}
            {spaceReason && (
              <span className="field-reason">{tr('toolUI.suggested')} {spaceReason}</span>
            )}
            <label className="settings-field field-block compact-field">
              <span className="settings-flabel">{tr('toolUI.customerOrganization')} </span>
              <SearchableSelect
                value={orgId}
                options={[
                  { value: '', label: tr('toolUI.none') },
                  ...(ctx.organizations ?? []).map((org) => ({ value: org.id, label: org.name })),
                ]}
                onChange={(nextOrgId) => {
                  setOrgId(nextOrgId)
                  setOrgReason('')
                  rememberChoice(
                    nextOrgId, issueType, ctx.projectKey || '', transcriptId,
                  )
                }}
                placeholder={tr('toolUI.searchCustomerOrganizations')}
              />
            </label>
            <label className="settings-field field-block"><span>{tr('toolUI.description')} </span><textarea aria-label={tr('toolUI.description')} className="jira-desc" value={description} onChange={e => setDescription(e.target.value)} disabled={busy} /></label>
            {drafts.length > 0 && <section><h3>{tr('toolUI.reviewTicketDrafts')} </h3><p>{tr('toolUI.checkAllTitlesDetailsAndEvidenceBeforeCreatingTickets')} </p>
              {drafts.map((draft, index) => <fieldset className="jira-draft" disabled={busy} key={index}><legend>{tr('toolUI.ticketNumber', {number: index + 1})}</legend><label className="jira-draft-select"><input type="checkbox" checked={draft.included !== false} onChange={e => setDrafts(old => old.map((d,i) => i === index ? {...d,included:e.target.checked} : d))} />{tr('toolUI.createThisTicket')}</label><label className="settings-field field-block"><span>{tr('toolUI.title')} </span><input aria-label={tr('toolUI.title')} maxLength={255} value={draft.title} onChange={e => setDrafts(old => old.map((d,i) => i === index ? {...d,title:e.target.value} : d))} /></label>
                <label className="settings-field field-block"><span>{tr('toolUI.description')} </span><textarea aria-label={tr('toolUI.description')} className="jira-desc" rows={8} value={draft.description} onChange={e => setDrafts(old => old.map((d,i) => i === index ? {...d,description:e.target.value} : d))} /></label>
                {draft.evidence && <p>{tr('toolUI.modelProposedEvidenceVerify')} {draft.evidence}</p>}
              </fieldset>)}
            </section>}
            {orgReason && (
              <span className="field-reason">{tr('toolUI.suggested')} {orgReason}</span>
            )}
            <label className="settings-field">
              <span className="settings-flabel">{tr('toolUI.issueType')} </span>
              <select value={issueType} onChange={(e) => {
                setIssueType(e.target.value)
                rememberChoice(
                  orgId, e.target.value, ctx.projectKey || '', transcriptId,
                )
              }}>
                {(ctx.issueTypes ?? []).map((t) => <option key={t.id} value={t.name}>{t.name}</option>)}
              </select>
            </label>
            <label className="settings-field field-block compact-field">
              <span className="settings-flabel">{tr('toolUI.title')} </span>
              <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} />
            </label>
            {topicMsg && <div className="jira-topic-msg">{topicMsg}</div>}
            {topics.length > 0 && (
              <div className="jira-topics">
                {topics.map((topic, index) => (
                  <div className="jira-topic-row" key={topic.id}>
                    <span className="jira-topic-index">{index + 1}</span>
                    {editingTopicId === topic.id ? (
                      <textarea rows={2} value={topic.title} title={topic.title} autoFocus
                        onBlur={() => setEditingTopicId('')}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') setEditingTopicId('')
                        }}
                        onChange={(e) => updateTopic(topic.id, { title: e.target.value })} />
                    ) : (
                      <button className="jira-topic-card" title={topic.title}
                        onClick={() => setEditingTopicId(topic.id)}>
                        {topic.title || tr('toolUI.untitledJiraTopic')}
                      </button>
                    )}
                    <button className="mini jira-topic-delete" title={tr('toolUI.deleteTopic')}
                      onClick={() => {
                        setDrafts([])
                        setTopics((prev) => prev.filter((item) => item.id !== topic.id))
                        if (editingTopicId === topic.id) setEditingTopicId('')
                      }}>{tr('toolUI.delete')} </button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
      <div className="settings-foot">
        <span className="settings-status">
          {loading ? tr('toolUI.loadingJiraData')
            : topicBusy ? tr('toolUI.detectingTopics')
              : busy ? tr('toolUI.creatingJiraTickets')
                : ''}
        </span>
        <span className="settings-buttons">
          {!results.length && (
            <button className="ghost"
              onClick={() => load(transcriptId, ctx?.projectKey || '', true)}
              disabled={busy || topicBusy || loading}>
              {loading && <span className="spinner button-spinner" aria-hidden="true" />}
              <span>{loading ? tr('toolUI.refreshing') : tr('toolUI.refresh')}</span>
            </button>
          )}
          <button className="ghost" onClick={onClose}>{results.length ? tr('toolUI.close') : tr('toolUI.cancel')}</button>
          {!results.length && ctx && topics.length > 0 && <button className="ghost" onClick={addTopic} disabled={busy}>{tr('toolUI.addTopic')} </button>}
          {!results.length && ctx && <button className="ghost" onClick={detectTopics} disabled={busy || topicBusy || loading}>
            {topicBusy && <span className="spinner button-spinner" aria-hidden="true" />}
            <span>{topicBusy ? tr('toolUI.detecting') : tr('toolUI.detectTopics')}</span>
          </button>}
          {!results.length && ctx && topics.length > 0 && <button className="primary" onClick={drafts.length ? createReviewedDrafts : draftTopics} disabled={busy || loading || !issueType || (drafts.length > 0 && !drafts.some(draft => draft.included !== false))}>
            {busy && <span className="spinner button-spinner" aria-hidden="true" />}
            <span>{busy ? tr('toolUI.creating') : drafts.length ? tr('toolUI.createTickets', {count: drafts.filter(draft => draft.included !== false).length}) : tr('toolUI.prepareEditableDrafts')}</span>
          </button>}
          {!results.length && ctx && topics.length === 0 && <button className="primary" onClick={create} disabled={busy || loading || !issueType}>
            {busy && <span className="spinner button-spinner" aria-hidden="true" />}
            <span>{busy ? tr('toolUI.creating') : tr('toolUI.createOneTicket')}</span>
          </button>}
        </span>
      </div>
    </div>
  )
}
