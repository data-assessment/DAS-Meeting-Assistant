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
interface JiraDraft { title: string; description: string; evidence?: string }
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

export function JiraDialog({ onClose, initialTranscriptId = "" }: { onClose: () => void; initialTranscriptId?: string }) {
  const [ctx, setCtx] = useState<Context | null>(null)
  const [err, setErr] = useState('')
  const [orgId, setOrgId] = useState('')
  const [issueType, setIssueType] = useState('')
  const [transcriptId, setTranscriptId] = useState('')
  const [title, setTitle] = useState('')
  const [loading, setLoading] = useState(false)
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
    setLoading(true)
    const params = new URLSearchParams()
    if (selectedTranscriptId) params.set('transcript', selectedTranscriptId)
    if (selectedProjectKey) params.set('project', selectedProjectKey)
    if (refresh) params.set('refresh', 'true')
    const suffix = params.toString() ? `?${params.toString()}` : ''
    fetch(`/api/jira/context${suffix}`).then((r) => r.json()).then((d) => {
      if (!d.ok) {
        if (d.needsConnect) setNeedsConnect(true)
        else setErr(d.error || 'Jira unavailable')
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
    }).catch(() => setErr('Failed to load Jira context'))
      .finally(() => setLoading(false))
  }
  useEffect(() => { load(initialTranscriptId) }, [])

  const connect = () => {
    setConnectMsg('Opening browser — complete the Atlassian consent…')
    fetch('/api/jira/connect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then((r) => r.json()).then((d) => {
      if (!d.ok) { setConnectMsg(d.error || 'connect failed'); return }
      // Poll until connected, then load the form automatically.
      let tries = 0
      const id = window.setInterval(() => {
        tries += 1
        fetch('/api/jira/status').then((r) => r.json()).then((s) => {
          if (s.connected) { window.clearInterval(id); load(initialTranscriptId) }
          else if (tries > 40) window.clearInterval(id)
        }).catch(() => {})
      }, 3000)
    }).catch(() => setConnectMsg('connect failed'))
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
    if (!confirmed.length) { setErr('Add at least one topic title'); return }
    setBusy(true); setErr(''); setResults([])
    const drafts = await fetch('/api/jira/drafts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcriptId, topics: confirmed.map((item) => item.title) }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (!d.ok) throw new Error(d.error || 'Ticket drafting failed')
        return (Array.isArray(d.tickets) ? d.tickets : []) as JiraDraft[]
      })
      .catch((exc) => {
        setErr(exc instanceof Error ? exc.message : 'Ticket drafting failed')
        return []
      })
    if (!drafts.length) { setBusy(false); return }
    setDrafts(drafts)
    setBusy(false)
  }
  const createReviewedDrafts = async () => {
    setBusy(true); setErr('')
    const nextResults: CreateResult[] = []
    for (const item of drafts) {
      const nextResult = await createIssue(item.title, item.description)
      nextResults.push(nextResult)
    }
    setResults(nextResults); setBusy(false)
  }

  return (
    <div className="settings workspace-panel integration-dialog">
      <div className="settings-head"><span>Create Jira ticket</span></div>
      <div className="settings-body">
        {err && (
          <div className="jira-error">
            <pre className="jira-errtext">⚠️ {err}</pre>
            <button className="ghost" onClick={() => navigator.clipboard?.writeText(err)}>Copy</button>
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
                {item.orgSet === false && <div className="jira-msg">Organization couldn’t be attached.</div>}
              </div>
            ))}
          </div>
        ) : needsConnect ? (
          <div className="jira-connect-prompt">
            <p className="muted">Jira isn’t connected yet. Sign in to Atlassian (separate from the Microsoft sign-in) to create tickets.</p>
            <span className="settings-buttons">
              <button className="primary" onClick={connect}>Connect Jira</button>
              <button className="ghost" onClick={() => load(initialTranscriptId)}>I’ve connected</button>
            </span>
            {connectMsg && <div className="jira-msg">{connectMsg}</div>}
          </div>
        ) : !ctx ? (
          <div className="dialog-loading" role="status" aria-live="polite">
            <span className="spinner" aria-hidden="true" />
            <span>{loading ? 'Loading Jira data...' : 'Loading...'}</span>
          </div>
        ) : (
          <>
            {(ctx.transcripts?.length ?? 0) > 1 && (
              <>
                <div className="dialog-section">Source</div>
                <label className="settings-field field-block compact-field">
                  <span className="settings-flabel">Transcript</span>
                  <select value={transcriptId} onChange={(e) => load(e.target.value, ctx.projectKey || '')}>
                    {(ctx.transcripts ?? []).map((t) => (
                      <option key={t.id} value={t.id}>{transcriptLabel(t)}</option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <div className="dialog-section">Destination</div>
            {(ctx.spaces?.length ?? 0) > 1 && (
              <label className="settings-field field-block compact-field">
                <span className="settings-flabel">Space</span>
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
                  placeholder="Search Jira spaces…"
                />
              </label>
            )}
            {spaceReason && (
              <span className="field-reason">Suggested — {spaceReason}</span>
            )}
            <label className="settings-field field-block compact-field">
              <span className="settings-flabel">Customer organization</span>
              <SearchableSelect
                value={orgId}
                options={[
                  { value: '', label: '(none)' },
                  ...(ctx.organizations ?? []).map((org) => ({ value: org.id, label: org.name })),
                ]}
                onChange={(nextOrgId) => {
                  setOrgId(nextOrgId)
                  setOrgReason('')
                  rememberChoice(
                    nextOrgId, issueType, ctx.projectKey || '', transcriptId,
                  )
                }}
                placeholder="Search customer organizations…"
              />
            </label>
            <label className="settings-field field-block"><span>Description</span><textarea aria-label="Description" className="jira-desc" value={description} onChange={e => setDescription(e.target.value)} disabled={busy} /></label>
            {drafts.length > 0 && <section><h3>Review ticket drafts</h3><p>Check all titles, details and evidence before creating tickets.</p>
              {drafts.map((draft, index) => <fieldset disabled={busy} key={index}><label className="settings-field field-block"><span>Title</span><input aria-label="Title" maxLength={255} value={draft.title} onChange={e => setDrafts(old => old.map((d,i) => i === index ? {...d,title:e.target.value} : d))} /></label>
                <label className="settings-field field-block"><span>Description</span><textarea aria-label="Description" className="jira-desc" rows={8} value={draft.description} onChange={e => setDrafts(old => old.map((d,i) => i === index ? {...d,description:e.target.value} : d))} /></label>
                {draft.evidence && <p>Model-proposed evidence (verify): {draft.evidence}</p>}
              </fieldset>)}
            </section>}
            {orgReason && (
              <span className="field-reason">Suggested — {orgReason}</span>
            )}
            <label className="settings-field">
              <span className="settings-flabel">Issue type</span>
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
              <span className="settings-flabel">Title</span>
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
                        {topic.title || 'Untitled Jira topic'}
                      </button>
                    )}
                    <button className="mini jira-topic-delete" title="Delete topic"
                      onClick={() => {
                        setDrafts([])
                        setTopics((prev) => prev.filter((item) => item.id !== topic.id))
                        if (editingTopicId === topic.id) setEditingTopicId('')
                      }}>Delete</button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
      <div className="settings-foot">
        <span className="settings-status">
          {loading ? 'Loading Jira data...'
            : topicBusy ? 'Detecting topics...'
              : busy ? 'Creating Jira tickets...'
                : ''}
        </span>
        <span className="settings-buttons">
          {!results.length && (
            <button className="ghost"
              onClick={() => load(transcriptId, ctx?.projectKey || '', true)}
              disabled={busy || topicBusy || loading}>
              {loading && <span className="spinner button-spinner" aria-hidden="true" />}
              <span>{loading ? 'Refreshing...' : 'Refresh'}</span>
            </button>
          )}
          <button className="ghost" onClick={onClose}>{results.length ? 'Close' : 'Cancel'}</button>
          {!results.length && ctx && topics.length > 0 && <button className="ghost" onClick={addTopic} disabled={busy}>Add topic</button>}
          {!results.length && ctx && <button className="ghost" onClick={detectTopics} disabled={busy || topicBusy || loading}>
            {topicBusy && <span className="spinner button-spinner" aria-hidden="true" />}
            <span>{topicBusy ? 'Detecting...' : 'Detect topics'}</span>
          </button>}
          {!results.length && ctx && topics.length > 0 && <button className="primary" onClick={drafts.length ? createReviewedDrafts : draftTopics} disabled={busy || loading || !issueType}>
            {busy && <span className="spinner button-spinner" aria-hidden="true" />}
            <span>{busy ? 'Creating...' : drafts.length ? `Create ${drafts.length} reviewed tickets` : 'Prepare editable drafts'}</span>
          </button>}
          {!results.length && ctx && topics.length === 0 && <button className="primary" onClick={create} disabled={busy || loading || !issueType}>
            {busy && <span className="spinner button-spinner" aria-hidden="true" />}
            <span>{busy ? 'Creating...' : 'Create one ticket'}</span>
          </button>}
        </span>
      </div>
    </div>
  )
}
