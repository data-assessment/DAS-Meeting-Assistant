import { RecorderIcon } from './RecorderIcon'
import { NotesSettingsHome } from './NotesSettingsHome'
import { createContext, useContext, useEffect, useReducer, useRef, useState, type ReactNode } from 'react'
import './meeting-notes.css'
import { LanguageSwitch } from './LanguageSwitch'
import { WorkspaceChrome } from './WorkspaceChrome'
import { DocsDialog } from './DocsDialog'
import { UsageDialog } from './UsageDialog'
import { NotesInsights } from './NotesInsights'
import { JiraDialog } from './JiraDialog'
import { CrmDialog } from './CrmDialog'
import { SettingsPanel } from './Settings'
import { NotesOneNote, oneNoteSavedLabel, type OneNoteState } from './NotesOneNote'
import { NotesCalendar, type CalendarContext, type CalendarCandidate } from './NotesCalendar'

import { NotesTasks, unresolved, type Draft, type Person, type Task } from './NotesTasks'
import { setAppLanguage, subscribeAppLanguage, t, tIn, uiLocale } from './i18n'
type Review = { customer?: string; displayTitle?: string; language?: string; onenote?: OneNoteState; calendarContext?: CalendarContext | null; calendarSelected?: boolean; calendarAccessNeeded?: boolean; calendarNote?: string; calendarCandidates?: CalendarCandidate[]; peopleAccessNeeded?: boolean; people: Person[]; peopleNote: string; id: string; title: string; started: string; ended: string; status: string; error: string; warning: string;
  draft: Draft | null; tasksEditable?: boolean; busy: boolean; canSummarize: boolean; sourceCharacters: number; savedPath: string;
  documentName?: string; savedAt: string; storeError: string; revision: number; phase: string; editable: boolean; autoRetry: boolean }
type Screen = 'meeting' | 'settings' | 'history'
type NotesState = { compact?: boolean; usageEnabled?: boolean; health: string; autoStartSuppressed: boolean; storagePath: string; enabled: boolean;
  active: boolean; currentId: string | null; autoStart: boolean; error: string; uiView: Screen; uiRequest: number;
  options: Record<string, string | boolean>; reviews: Review[] }
type Device = { name: string; loopback: boolean; default: boolean }

async function request(url: string, body?: unknown) {
  const response = await fetch(url, body === undefined ? { cache: 'no-store' } : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(t('errors.clientUnreachableChangesKept'))
  const data = await response.json()
  if (data.ok === false) throw new Error(data.error || t('errors.actionFailed'))
  return data
}
const post = (url: string, body: unknown = {}) => request(url, body)
function MeetingTitle({ review, refresh, heading = false }: { review: Review; refresh: () => void; heading?: boolean }) {
  const [editing, setEditing] = useState(false), [value, setValue] = useState('')
  const [original, setOriginal] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  async function save() {
    setBusy(true); setError('')
    try {
      const result = await post(`/api/notes/${review.id}/rename`, { title: value.trim(), expectedTitle: original })
      refresh()
      if (!result.saved) { setOriginal(result.title); throw new Error(result.storeError || t('common.notSaved')) }
      setEditing(false)
    } catch (e) { setError(errorText(e)) } finally { setBusy(false) }
  }
  return <div className="meeting-title-editor">{editing ? <form onSubmit={e => { e.preventDefault(); void save() }}>
    <input autoFocus aria-label={t('rename.title')} maxLength={200} value={value} disabled={busy}
      onChange={e => setValue(e.target.value)} onKeyDown={e => { if (e.key === 'Escape' && !busy) setEditing(false) }} />
    <button type="submit" disabled={busy || !value.trim()}>{t('rename.save')}</button>
    <button type="button" disabled={busy} onClick={() => setEditing(false)}>{t('rename.cancel')}</button>
  </form> : <>{heading ? <h1>{review.displayTitle || review.title}</h1> : <strong>{review.title}</strong>}<button className="meeting-switch-icon" aria-label={t('rename.action')} title={t('rename.action')}
    onClick={() => { setValue(review.title); setOriginal(review.title); setError(''); setEditing(true) }}>✎</button></>}
    {editing && error && <span className="notes-error" role="alert">{error}</span>}
  </div>
}
const errorText = (e: unknown) => e instanceof Error ? e.message : t('errors.actionFailed')
// Manual start needs no Teams presence, so Zoom and other PC audio can be captured too.
const canStart = (state: NotesState) => state.enabled && !state.active && (state.options.managed === true
  ? state.options.setupComplete === true && state.options.onboardingComplete === true
  : state.options.hasSpeechKey === true && state.options.hasChatKey === true)

// Serialize explicit size changes so rapid toggles cannot finish out of order.

type Edit = { operationId: string; tasks?: Record<string, Partial<Task>>; people?: Person[]; text?: Pick<Draft, 'summary' | 'decisions' | 'openQuestions'> }
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
function overlay(draft: Draft, patch: Edit): Draft {
  const people = new Map(draft.people.map(p => [p.id, p])); patch.people?.forEach(p => people.set(p.id, p))
  return { ...draft, ...patch.text, people: [...people.values()], tasks: draft.tasks.map(t => ({ ...t, ...patch.tasks?.[t.id] })) }
}
function useDraft(review: Review) {
  const [draft, setDraft] = useState(review.draft), [saving, setSaving] = useState(false)
  const [error, setError] = useState(''), [savedAt, setSavedAt] = useState(review.savedAt)
  const latest = useRef(review.draft), revision = useRef(review.revision)
  const queue = useRef<Edit[]>([]), working = useRef(false), blocked = useRef(false), alive = useRef(true)
  async function flush() {
    if (working.current || blocked.current) return
    working.current = true; setSaving(true)
    while (queue.current.length && !blocked.current) {
      const patch = queue.current[0]
      try {
        const data = await post(`/api/notes/${review.id}/edit`, patch)
        queue.current.shift(); revision.current = data.revision
        latest.current = queue.current.reduce(overlay, data.draft as Draft)
        if (alive.current) { setDraft(latest.current); setSavedAt(data.savedAt); setError(data.storeError || '') }
      } catch (e) {
        blocked.current = true
        if (alive.current) setError(errorText(e))
      }
    }
    working.current = false
    if (alive.current) setSaving(false)
  }
  function change(update: Draft | ((current: Draft) => Draft)) {
    if (!latest.current) return
    const previous = latest.current, value = typeof update === 'function' ? update(previous) : update
    const tasks: Record<string, Partial<Task>> = {}
    for (const task of value.tasks) {
      const old = previous.tasks.find(t => t.id === task.id)
      if (!old) continue
      const fields = ['title','owner','ownerId','recipient','due','questions','included'] as const
      const changed = Object.fromEntries(fields.filter(k => !same(old[k], task[k])).map(k => [k, task[k]]))
      if (Object.keys(changed).length) tasks[task.id] = changed
    }
    const patch: Edit = { operationId: crypto.randomUUID() }
    if (Object.keys(tasks).length) patch.tasks = tasks
    const added = value.people.filter(p => !previous.people.some(v => same(v, p)))
    if (added.length) patch.people = added
    if (['summary','decisions','openQuestions'].some(k => previous[k as keyof Draft] !== value[k as keyof Draft]))
      patch.text = { summary: value.summary, decisions: value.decisions, openQuestions: value.openQuestions }
    if (Object.keys(patch).length === 1) return
    latest.current = value; setDraft(value)
    // Coalesce unsent keystrokes; never mutate an in-flight/retried operation.
    if (queue.current.length > 1) {
      const tail = queue.current[queue.current.length - 1]
      if (patch.text) tail.text = patch.text
      for (const [id, fields] of Object.entries(patch.tasks || {})) {
        tail.tasks ||= {}; tail.tasks[id] = { ...tail.tasks[id], ...fields }
      }
      if (patch.people) tail.people = [...new Map([...(tail.people || []), ...patch.people].map(p => [p.id, p])).values()]
    } else queue.current.push(patch)
    void flush()
  }
  useEffect(() => {
    alive.current = true
    const guard = (e: BeforeUnloadEvent) => {
      if (queue.current.length) { e.preventDefault(); e.returnValue = '' }
    }
    window.addEventListener('beforeunload', guard)
    return () => { alive.current = false; window.removeEventListener('beforeunload', guard) }
  }, [])
  useEffect(() => {
    if (!working.current && !queue.current.length && review.revision >= revision.current) {
      revision.current = review.revision; latest.current = review.draft; setDraft(review.draft); setSavedAt(review.savedAt); setError(review.storeError)
    }
  }, [review.revision, review.savedAt, review.storeError])
  return { draft, change, saving, error, savedAt, blocked: blocked.current, retry: () => { blocked.current = false; void flush() } }
}

// Provided by MeetingNotes to the always-visible navigation controls in every Popup.
const Navigation = createContext<{ refresh: () => Promise<void>; openSettings: (() => void) | null; overview?: () => void; history?: () => void; help?: () => void; usage?: () => void; compact?: () => void; current?: Screen; utility?: 'help' | 'usage' | null; hidden?: boolean; onboarding?: boolean }>({
  refresh: async () => {}, openSettings: null,
})

function SettingsButton() {
  const { openSettings, current, onboarding } = useContext(Navigation)
  if (!openSettings) return current === 'settings' && !onboarding ? <button aria-current="page" disabled>{t('navigation.settings')}</button> : null
  const label = t('navigation.settings')
  return <button className="settings-button" title={label} aria-label={label} onClick={openSettings}>
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </svg><span>{label}</span>
  </button>
}

function Popup({ children, storage, saved, error, onFolder, onHistory, documentName, oneNote, onOneNote, footer, onClose, closeDisabled, expanded = false, settings = false, compact = false }: {
  footer?: ReactNode; expanded?: boolean; settings?: boolean; compact?: boolean;
  onClose?: () => void; closeDisabled?: boolean;
  oneNote?: OneNoteState; onOneNote?: () => void; children: ReactNode; storage: string; saved: string; error?: boolean; onFolder: () => void; onHistory?: () => void; documentName?: string
}) {
  const navigation = useContext(Navigation)
  const folder = storage.split(/[\\/]/).filter(Boolean).pop() || 'Meeting-Notizen'
  return <main className={'meeting-notes' + (expanded ? ' summary-expanded' : '') + (settings ? ' notes-settings-page' : '') + (compact ? ' notes-mini' : ' notes-full')}>
    <nav className="recorder-navigation notes-navigation" aria-label={t('navigation.label')}>
      {!navigation.onboarding && <>
      <button aria-current={!navigation.utility && navigation.current === 'meeting' ? 'page' : undefined} onClick={navigation.overview}>{t('workspace.overview')}</button>
      <button aria-current={!navigation.utility && navigation.current === 'history' ? 'page' : undefined} onClick={onHistory || navigation.history}>{t('workspace.meetings')}</button>
      <SettingsButton />
      <button aria-current={navigation.utility === 'help' ? 'page' : undefined} onClick={navigation.help}>{t('workspace.help')}</button>
      {navigation.usage && <button aria-current={navigation.utility === 'usage' ? 'page' : undefined} onClick={navigation.usage}>{t('workspace.usage')}</button>}
      </>}
      <LanguageSwitch refresh={navigation.refresh} />
      {!compact && navigation.compact && <button className="compact-toggle" onClick={navigation.compact}>{t('workspace.compact')}</button>}
    </nav>
    <div className="notes-workspace">
      <div className="notes-scroll"><div className="notes-content">{children}</div></div>
    </div>
    {footer !== null && <footer className="notes-footer">{footer !== undefined ? footer : <>
      <div className="storage-copy"><div className={error ? 'notes-error' : 'storage-status'} role="status">{saved}</div>
        <div className="storage-location">{oneNote?.mode === 'onenote' ? `OneNote · ${oneNote.target?.bookName || t('meeting.storage.chooseDestination')}` : t('meeting.storage.localFolder', { folder })}</div>
        {documentName && oneNote?.mode !== 'onenote' && <div className="storage-filename" title={documentName}>{documentName}</div>}
      </div>
      <div className="onenote-actions">{oneNote?.mode === 'onenote' ? oneNote.status === 'saved' && <button onClick={onOneNote}>{t('common.openOneNote')}</button> : <button onClick={onFolder}>{t('common.openFolder')}</button>}
        {onClose && <button className="primary" disabled={closeDisabled} onClick={onClose}>{t('common.closeMeetingWindow')}</button>}</div>
    </>}</footer>}
  </main>
}

function elapsed(started: string) {
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(started).getTime()) / 1000))
  return `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`
}
function meetingDuration(review: Review, full = false) {
  if (!review.ended) return ''
  const minutes = Math.max(0, Math.round((Date.parse(review.ended) - Date.parse(review.started)) / 60000))
  return Number.isFinite(minutes) ? `${minutes} ${t(full ? 'mockup.minutesFull' : 'mockup.minutes')}` : ''
}

// Part of the notes themselves (edited and saved back into the summary), so the headings
// follow the meeting's notes language, not the app language.
function documentText(d: Draft, language?: string) {
  return [d.summary, d.decisions && tIn(language, 'summary.sections.decisions') + '\n' + d.decisions,
    d.openQuestions && tIn(language, 'summary.sections.openQuestions') + '\n' + d.openQuestions].filter(Boolean).join('\n\n')
}
function Spinner() { return <span className="notes-spinner" aria-hidden="true" /> }
function ResizeIcon({ expanded }: { expanded: boolean }) {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    {expanded ? <path d="M4 4l6 6m0-6v6H4m16 10l-6-6m0 6v-6h6" /> : <path d="M10 10L4 4m0 6V4h6m4 10l6 6m0-6v6h-6" />}
  </svg>
}
// Copy progress markers; translated at render time, so a language switch mid-copy stays consistent.
const copying = '\u0000copying', copied = '\u0000copied'
function ReviewPanel({ review, visible, current, state, history, configure, refresh, connectionError }: {
  review: Review; visible: boolean; current: boolean; state: NotesState; history: () => void;
  configure: () => void; refresh: () => void; connectionError: string
}) {
  // Remains mounted across navigation. Stable task IDs preserve active editors.
  const edit = useDraft(review)
  const [integration, setIntegration] = useState<'jira' | 'crm' | null>(null)
  const [sourceRequest, setSourceRequest] = useState<{ taskId: string; sequence: number }>()
  const [expanded, setExpanded] = useState(false)
  const [copyState, setCopyState] = useState(''), [copyError, setCopyError] = useState(false)
  const [message, setMessage] = useState(''), [actionBusy, setActionBusy] = useState(false)
  if (!visible) return null
  if (integration === 'jira') return <WorkspaceChrome><JiraDialog initialTranscriptId={'notes:' + review.id} onClose={() => setIntegration(null)} /></WorkspaceChrome>
  if (integration === 'crm') return <WorkspaceChrome><CrmDialog initialTranscriptId={'notes:' + review.id} onClose={() => setIntegration(null)} /></WorkspaceChrome>
  const oneNote = review.onenote || { mode: 'local', status: 'ready' } as OneNoteState
  const published = oneNote.status === 'saved'
  const d = edit.draft, live = state.currentId === review.id && state.active && !review.ended
  const finalizing = !!review.ended && review.busy
  const complete = review.phase === 'complete' && !live && !review.busy
  const issue = connectionError || review.error || review.warning || (current && state.error) || ''
  const saveError = edit.error || review.storeError
  const count = d?.tasks.filter(unresolved).length || 0
  const selected = d?.tasks.filter(t => t.included !== false).length || 0
  const title = connectionError ? t('meeting.status.clientUnreachable') : live ? t('meeting.status.inProgress') : finalizing ? t('meeting.status.processing') : complete ? t('meeting.status.notesReady') : t('meeting.status.incomplete')
  const statusError = !!connectionError || (!live && !finalizing && !complete)
  const saved = !saveError && oneNote.mode === 'onenote' ? published ? oneNoteSavedLabel(oneNote) : ['preparing', 'sending'].includes(oneNote.status) ? t('meeting.save.savingToOneNote') : oneNote.status === 'uncertain' ? t('common.savedLocallyOneNoteUnconfirmed') : oneNote.error ? t('meeting.save.savedLocallyNotInOneNote') : complete ? t('meeting.save.startingOneNoteSave') : t('meeting.save.draftSavedOneNoteLater') : saveError ? t('meeting.save.notSavedYet') : edit.saving ? t('common.savingChanges') : !d ? t('meeting.save.savedAutomatically') : live || finalizing ? t('meeting.save.preliminarySaved') : t('meeting.save.savedOnPc')
  const savedTime = edit.savedAt ? new Date(edit.savedAt).toLocaleTimeString(uiLocale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : ''
  const saveLabel = saveError ? t('common.notSaved') : edit.saving ? t('summary.saving') : savedTime ? t('summary.savedAt', { time: savedTime }) : t('summary.savedAutomatically')
  const summaryStatus = published ? t('summary.status.savedVersion') : (issue && !complete) ? t('summary.status.checkProcessing') : finalizing ? t('summary.status.creatingFinal') : d ? complete ? t('summary.status.editDirectly') : t('summary.status.updatedContinuously') : live ? t('summary.status.processingConversation') : t('summary.status.noneAvailable')
  async function action(url: string) {
    setActionBusy(true); setMessage('')
    try { await post(url); refresh() } catch (e) { setMessage(errorText(e)) }
    finally { setActionBusy(false) }
  }
  async function copyNotes() {
    setCopyState(copying); setCopyError(false)
    try { await post(`/api/notes/${review.id}/copy`); setCopyState(copied) }
    catch (e) { setCopyState(errorText(e)); setCopyError(true) }
  }
  const notices = <>
    {connectionError && <div className="notice" role="alert">{t('meeting.notices.connectionUnconfirmed')}</div>}
    {!!saveError && <div className="notice" role="alert"><strong>{t('common.notesNotSaved')}</strong><p>{saveError}</p>{edit.blocked && <button onClick={edit.retry}>{t('common.retry')}</button>}</div>}
    {(review.error || review.warning || message) && <div className="notice" role="alert"><p>{message || review.error || review.warning}</p>
      {review.autoRetry ? <p>{t('meeting.notices.autoRetry')}</p> : review.canSummarize && <button disabled={review.busy} onClick={() => void action(`/api/notes/${review.id}/summarize`)}>{t('common.retry')}</button>}</div>}
    {current && state.error && <div className="notice" role="alert"><p>{state.error}</p><button onClick={configure}>{t('common.openSettings')}</button></div>}
    {current && state.health !== 'ok' && !connectionError && <div className="notice" role="alert"><p>{t('meeting.notices.teamsUnreachable')}</p>{state.health === 'auth' && <button onClick={() => void action('/api/sign-in')}>{t('common.signInWithMicrosoft')}</button>}</div>}
  </>
  return <Popup expanded={expanded} storage={state.storagePath} saved={saved} onHistory={history} onFolder={() => void action('/api/notes/open-folder')}
    footer={<>
      <span className={saveError ? 'notes-error' : 'quiet'} role="status">{saveError ? t('common.notesNotSaved') : edit.saving ? t('common.savingChanges') : live ? t('meeting.footer.recordingContinues') : finalizing ? t('meeting.footer.processingContinues') : saved}</span>
      <button className="primary" disabled={edit.saving || edit.blocked} onClick={() => void action('/api/notes/close')}>{t('common.closeMeetingWindow')}</button>
    </>}>
    <div className="notes-status"><span className={'status-label' + (statusError ? ' notes-error' : '')}><span className="status-dot" />{title}</span>
      {live && <><span className="notes-time">{elapsed(review.started)}</span><button disabled={actionBusy} onClick={() => void action('/api/stop')}>{t('meeting.stop')}</button><button disabled={actionBusy} onClick={() => void action(`/api/notes/insights/${review.id}/stop-processing`)}>{t('insights.stopProcessing')}</button></>}
      {current && !live && canStart(state) && <button className="notes-start" disabled={actionBusy} onClick={() => void action('/api/start')}>{t('meeting.startNew')}</button>}
    </div>
    <p className="participant-notice" role="note">{t('insights.participantNotice')}</p>
    <MeetingTitle key={review.id} review={review} refresh={refresh} heading /><div className="meeting-date">{t('meeting.recording')} {new Date(review.started).toLocaleString(uiLocale(), { dateStyle: 'medium', timeStyle: 'short' })}</div>
    <NotesOneNote id={review.id} value={oneNote} complete={complete} ended={!!review.ended} savedLocally={!!review.savedPath && !saveError} revision={review.revision} disabled={edit.saving || edit.blocked || !!saveError || !!connectionError} refresh={refresh}
      storage={state.storagePath} documentName={review.documentName} onFolder={() => void action('/api/notes/open-folder')} />
    <NotesCalendar key={review.id} id={review.id} selected={review.calendarSelected} context={review.calendarContext}
      candidates={review.calendarCandidates} accessNeeded={review.calendarAccessNeeded} note={review.calendarNote}
      locked={['preparing', 'sending', 'uncertain', 'saved'].includes(oneNote.status)} refresh={refresh} />
    {notices}
    <NotesInsights key={review.id} id={review.id} visible={visible} sourceRequest={sourceRequest} />
    {review.ended && d && !review.busy && <div className="notes-more">
      <button onClick={() => setIntegration('jira')}>Jira</button>
      <button onClick={() => setIntegration('crm')}>Dynamics 365</button>
    </div>}
    <div>
      <section className="summary-card" aria-label={t('summary.title')}>
        <div className="summary-heading"><div className="summary-heading-copy"><h2>{live ? t('summary.live') : t('summary.title')}</h2>{d && (review.editable ? <span className={saveError ? 'notes-error inline-save' : 'inline-save'} role="status">{saveLabel}</span> : <span className="provisional">{published ? t('summary.inOneNote') : complete ? t('summary.transferring') : t('summary.preliminary')}</span>)}</div>
          {d && <button className="summary-size-toggle" aria-expanded={expanded} aria-controls={`summary-${review.id}`} onClick={() => setExpanded(value => !value)}><ResizeIcon expanded={expanded} />{expanded ? t('summary.collapse') : t('summary.expand')}</button>}
        </div>
        <div className="summary-state" role="status">{!issue && (finalizing || (!d && live)) && <Spinner />}{summaryStatus}</div>
        <div className="summary-body" id={`summary-${review.id}`}>{d ? (review.editable ? <textarea className="summary-inline-editor" aria-label={t('summary.editLabel')} value={documentText(d, review.language)} maxLength={64000} onChange={e => edit.change(current => ({ ...current, summary: e.target.value, decisions: '', openQuestions: '' }))} /> : <p className="notes-summary">{documentText(d, review.language)}</p>) : <p className="quiet">{live ? t('summary.appearsAutomatically') : finalizing ? t('summary.noInterim') : t('summary.tasksKept')}</p>}</div>
      </section>
      <div className="tasks-heading"><h2>{t('meeting.tasks.title')}</h2>{d && !!d.tasks.length && <span>{t('meeting.tasks.selectedOf', { selected, total: d.tasks.length })}</span>}</div>
      {!d?.tasks.length && <p className="quiet">{live || finalizing ? t('meeting.tasks.noneYet') : t('meeting.tasks.noFollowUp')}</p>}
      {!!d?.tasks.length && <p className="quiet tasks-help">{published ? t('meeting.tasks.helpPublished') : t('meeting.tasks.helpLocal')}</p>}
      {complete && count > 0 && <p className="task-attention">{t('meeting.tasks.missingDetails', { count })}</p>}
      {d && <NotesTasks draft={d} people={review.people || []} peopleNote={review.peopleNote || ''} editable={review.tasksEditable ?? true} expanded change={edit.change}
        sources={taskId => setSourceRequest(old => ({ taskId, sequence: (old?.sequence || 0) + 1 }))} />}
      {!!d?.tasks.length && !published && <button disabled={actionBusy} onClick={() => void action(`/api/notes/${review.id}/people-refresh`)}>{t('meeting.tasks.reloadPeople')}</button>}
      {!!d?.tasks.length && !published && review.peopleAccessNeeded && <div className="notice"><p>{t('meeting.tasks.peopleAccessHint')}</p><button disabled={actionBusy} onClick={() => void action(`/api/notes/${review.id}/people-connect`)}>{t('meeting.tasks.connectPeople')}</button></div>}
      {d && <div className="notes-copy"><button disabled={edit.saving || edit.blocked || copyState === copying} onClick={() => void copyNotes()}>{t('meeting.copy.action')}</button>
        <span className="quiet">{t('meeting.copy.hint')}</span>
        {copyState && <p className={copyError ? 'notes-error' : 'copy-success'} role={copyError ? 'alert' : 'status'}>{copyState === copying ? t('meeting.copy.copying') : copyState === copied ? t('meeting.copy.copied') : copyState}</p>}</div>}
    </div>
  </Popup>
}

type SettingsProps = { state: NotesState; back: () => void; backTo: Screen; refresh: () => void; history: () => void }

function BackButton({ back, backTo }: Pick<SettingsProps, 'back' | 'backTo'>) {
  return <button className="back" onClick={back}>{backTo === 'history' ? t('settings.backToMeetings') : t('settings.backToMeeting')}</button>
}

// Always a list of the common languages. Community also offers "Other …" with a text field for
// any locale such as de-CH or it-IT; Managed keeps the fixed list.
function MeetingLanguageSelect({ value, onChange, free = false }: { value: string; onChange: (value: string) => void; free?: boolean }) {
  const label = t('settings.meetingLanguage'), customLabel = t('settings.meetingLanguageCustom')
  const known = [['de-DE,en-US', 'Deutsch + English'], ['de-DE', t('settings.languages.german')], ['en-US', t('settings.languages.english')], ['fr-FR', t('settings.languages.french')]]
  const listed = known.some(([code]) => code === value)
  const [other, setOther] = useState(free && !listed)
  const custom = free && (other || !listed)
  return <>
    <label>{label}<select aria-label={label} value={custom ? 'other' : value}
      onChange={e => { if (e.target.value === 'other') setOther(true); else { setOther(false); onChange(e.target.value) } }}>
      {known.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
      {free ? <option value="other">{t('settings.languages.other')}</option>
        : !listed && <option value={value}>{value}</option>}
    </select><span className="quiet">{t('settings.meetingLanguageHint')}</span></label>
    {custom && <label>{customLabel}<input aria-label={customLabel} autoComplete="off" maxLength={100} value={value} onChange={e => onChange(e.target.value)} /></label>}
  </>
}

function Settings(props: SettingsProps) {
  const recent = props.state.reviews.find(r=>r.id===props.state.currentId) || props.state.reviews[0]
  if (props.state.options.onboardingComplete === true || (props.state.options.managed !== true && props.state.options.hasSpeechKey && props.state.options.hasChatKey)) return <Popup settings storage={props.state.storagePath} saved="" onFolder={()=>{}} footer={null}>
    <NotesSettingsHome options={props.state.options} enabled={props.state.enabled} active={props.state.active} autoStart={props.state.autoStart}
      refresh={props.refresh} back={props.back} context={<CompanyContext />} advanced={<SettingsPanel onClose={props.back} />} privacy={<NotesInsights id="next" initiallyOpen />}
      diagnostics={recent ? <NotesInsights id={recent.id} initiallyOpen /> : <p>{t('history.empty')}</p>}
      oneNote={recent ? <><h1>{recent.title}</h1><NotesOneNote id={recent.id} value={recent.onenote || {mode:'local',status:'ready'}} complete={recent.phase==='complete'} ended={!!recent.ended} savedLocally={!!recent.savedPath&&!recent.storeError} revision={recent.revision} disabled={recent.busy||!!recent.storeError||!recent.draft} refresh={props.refresh} storage={props.state.storagePath} onFolder={()=>void post('/api/notes/open-folder')} openOnMount={!!recent.draft} /></> : <p>{t('history.empty')}</p>} />
  </Popup>
  return props.state.options.managed === true ? <ManagedSettings {...props} /> : <CommunitySettings {...props} />
}

// Business dictionary (speech recognition and spelling) and company background for the notes.
// Saved on its own with the user settings; also editable during a meeting (applies to the next
// meeting for recognition, to the next summary for the notes).
function CompanyContext() {
  const [terms, setTerms] = useState(''), [context, setContext] = useState('')
  const [loaded, setLoaded] = useState(false), [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(''), [failed, setFailed] = useState(false)
  // Shows what is stored: the backend removes duplicate terms and normalizes spacing.
  async function load() {
    const data = await request('/api/settings')
    setTerms((Array.isArray(data.values?.STT_DICTIONARY) ? data.values.STT_DICTIONARY : []).join('\n'))
    setContext(String(data.values?.COMPANY_CONTEXT ?? '')); setLoaded(true)
  }
  useEffect(() => { load().catch(e => { setMessage(errorText(e)); setFailed(true) }) }, [])
  async function save() {
    setBusy(true); setMessage(''); setFailed(false)
    try {
      await post('/api/settings', { values: { STT_DICTIONARY: terms.split('\n').map(term => term.trim()).filter(Boolean), COMPANY_CONTEXT: context } })
      await load()
      setMessage(t('settings.context.saved'))
    } catch (e) { setMessage(errorText(e)); setFailed(true) }
    finally { setBusy(false) }
  }
  return <section className="company-context" aria-labelledby="company-context-title">
    <h2 id="company-context-title">{t('settings.context.title')}</h2>
    <p className="quiet">{t('settings.context.intro')}</p>
    <div className="context-fields"><label>{t('settings.context.dictionary')}
      <textarea rows={5} aria-label={t('settings.context.dictionary')} value={terms} disabled={!loaded || busy} placeholder={t('settings.context.dictionaryPlaceholder')} onChange={e => setTerms(e.target.value)} />
      <span className="quiet">{t('settings.context.dictionaryHint')}</span></label>
    <label>{t('settings.context.text')}
      <textarea rows={5} maxLength={4000} aria-label={t('settings.context.text')} value={context} disabled={!loaded || busy} placeholder={t('settings.context.textPlaceholder')} onChange={e => setContext(e.target.value)} />
      <span className="quiet">{t('settings.context.textHint', { used: context.length, max: 4000 })}</span></label>
    </div>
    {message && <p className={failed ? 'notes-error' : 'copy-success'} role={failed ? 'alert' : 'status'}>{message}</p>}
    <button className="context-save" disabled={!loaded || busy} onClick={() => void save()}>{busy ? t('common.pleaseWait') : t('settings.context.save')}</button>
  </section>
}

function ManagedSettings({ state, back, backTo, refresh, history }: SettingsProps) {
  const signedIn = state.options.setupComplete === true
  const finished = state.options.onboardingComplete === true
  const [form, setForm] = useState(() => ({
    language: String(state.options.language || 'de-DE'), mic: String(state.options.mic || ''),
    loopback: String(state.options.loopback || ''), autoStart: state.autoStart,
  }))
  const [devices, setDevices] = useState<Device[]>([])
  const [error, setError] = useState('')
  const [pending, setPending] = useState<'signin' | 'save' | null>(null)
  const busy = pending !== null || state.options.setupBusy === true
  async function loadDevices() {
    try { setDevices((await request('/api/notes/devices')).devices) }
    catch (e) { setError(errorText(e)) }
  }
  async function signIn() {
    setPending('signin'); setError('')
    try { await post('/api/notes/connect'); await refresh() }
    catch (e) { setError(errorText(e)); refresh() }
    finally { setPending(null) }
  }
  async function finish() {
    setPending('save'); setError('')
    try {
      await post(state.active ? '/api/notes/close' : '/api/notes/finish-setup',
        state.active ? {} : { enabled: state.enabled, ...form })
      refresh()
    } catch (e) { setError(errorText(e)) }
    finally { setPending(null) }
  }
  return <Popup settings storage={state.storagePath} saved="" onFolder={() => {}}
    onHistory={finished && signedIn && !busy ? history : undefined}
    footer={<>
      <p className="quiet setup-footer-copy">{signedIn
        ? t('setup.closesToTray')
        : t('setup.signInFirst')}</p>
      {signedIn && <button className="primary" disabled={busy} onClick={() => void finish()}>
        {pending === 'save' ? t('common.pleaseWait') : state.active ? t('common.close') : t('common.done')}
      </button>}
    </>}>
    {/* After setup, settings are also opened from a meeting (gear): leave them without "Fertig". */}
    {finished && signedIn && !busy && <BackButton back={back} backTo={backTo} />}
    {!finished && <p className="setup-step">{signedIn ? t('setup.stepFinish') : t('setup.stepSignIn')}</p>}
    <h1>{signedIn ? finished ? t('navigation.settings') : t('setup.signedIn') : t('setup.welcome')}</h1>
    {error && <p className="notice" role="alert">{error}</p>}
    {!signedIn ? <>
      <p>{t('setup.signInIntro')}</p>
      <p className="quiet">{t('setup.browserHint')}</p>
      <button className="primary" disabled={busy} onClick={() => void signIn()}>{busy ? t('common.pleaseWait') : t('common.signInWithMicrosoft')}</button>
      {busy && <p className="setup-progress" role="status"><Spinner /> {t('setup.checking')}</p>}
      <p className="quiet">{t('setup.incompleteHint')}</p>
    </> : <>
      <p className="setup-success" role="status">{t('setup.ready')}</p>
      {state.active ? <p className="notice">{t('setup.meetingInProgress')}</p>
        : !finished && <p>{t('setup.keepSettings')}</p>}
      {!finished && <p className="quiet">{form.autoStart ? t('setup.autoStartOn') : t('setup.autoStartOff')}</p>}
      <details className="setup-options" open={finished || undefined} onToggle={e => { if (e.currentTarget.open) void loadDevices() }}>
        <summary>{t('settings.adjust')} <span>{t('settings.optional')}</span></summary>
        <fieldset disabled={state.active || busy}>
          <label className="checkbox"><input type="checkbox" checked={form.autoStart} onChange={e => setForm({ ...form, autoStart: e.target.checked })} />{t('settings.autoStartTeams')}</label>
          {(['mic', 'loopback'] as const).map(source => <label key={source}>{source === 'mic' ? t('settings.microphone') : t('settings.teamsPlayback')}
            <select aria-label={source === 'mic' ? t('settings.microphone') : t('settings.teamsPlayback')} value={form[source]} onChange={e => setForm({ ...form, [source]: e.target.value })}>
              <option value="">{t('settings.windowsDefaultDevice')}</option>
              {form[source] && !devices.some(d => d.loopback === (source === 'loopback') && d.name === form[source]) && <option value={form[source]}>{form[source]}{t('settings.currentlyUnavailable')}</option>}
              {devices.filter(d => d.loopback === (source === 'loopback')).map((d, i) => <option value={d.name} key={i}>{d.name}</option>)}
            </select></label>)}
          <button onClick={() => void loadDevices()}>{t('settings.reloadDevices')}</button>
          <MeetingLanguageSelect value={form.language} onChange={language => setForm({ ...form, language })} />
          <button onClick={() => void signIn()}>{t('settings.checkDasConnection')}</button>
          <p className="quiet">{t('settings.dasPrivacy')}</p>
        </fieldset>
      </details>
      <CompanyContext />
    <IntegrationSettings />
      {!finished && <p className="quiet">{t('settings.reopenLater')}</p>}
    </>}
  </Popup>
}

function IntegrationSettings() {
  const [open, setOpen] = useState(false)
  return open ? <div className="integration-settings"><SettingsPanel onClose={() => setOpen(false)} /></div> : <button className="integration-launch" onClick={() => setOpen(true)}><span><strong>{t('settingsDesign.integrations')}</strong><small>{t('settingsDesign.integrationsHint')}</small></span><span aria-hidden="true">↗</span></button>
}

function CommunitySettings({ state, back, backTo, refresh, history }: SettingsProps) {
  const [form, setForm] = useState<Record<string, string>>(() => ({ region: 'westeurope', language: 'de-DE', mic: '', loopback: '', endpoint: '', model: '',
    ...Object.fromEntries(Object.entries(state.options).filter(([k, v]) => ['region','language','mic','loopback','endpoint','model'].includes(k) && typeof v === 'string')), speechKey: '', chatKey: '' }) as Record<string, string>)
  const [enabled, setEnabled] = useState(state.enabled)
  const [devices, setDevices] = useState<Device[]>([])
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  async function load() { try { setDevices((await request('/api/notes/devices')).devices) } catch (e) { setMessage(errorText(e)) } }
  useEffect(() => { void load() }, [])
  async function configure() {
    setBusy(true)
    try { await post('/api/notes/configure', { enabled, ...form }); refresh(); back() }
    catch (e) { setMessage(errorText(e)) } finally { setBusy(false) }
  }
  return <Popup settings storage={state.storagePath} onHistory={history} saved={t('settings.storageLocation')} onFolder={() => void post('/api/notes/open-folder').catch(e => setMessage(errorText(e)))}>
    <BackButton back={back} backTo={backTo} /><h1>{t('navigation.settings')}</h1>
    {(message || state.options.credentialError) && <p className="notice" role="alert">{message || state.options.credentialError}</p>}
    {state.active && <p className="notice">{t('settings.changeAfterMeeting')}</p>}
    <button disabled={busy} onClick={() => post(`/api/auto-start/${state.autoStart ? 'off' : 'on'}`).then(refresh).catch(e => setMessage(errorText(e)))}>{state.autoStart ? t('settings.turnOffAutoStart') : t('common.turnOnAutoStart')}</button>
    <fieldset disabled={state.active || busy}>
      <label className="checkbox"><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />{t('settings.notesInsteadOfRecording')}</label>
      {(['mic', 'loopback'] as const).map(source => <label key={source}>{source === 'mic' ? t('settings.microphone') : t('settings.teamsPlayback')}
        <select value={form[source]} onChange={e => setForm({ ...form, [source]: e.target.value })}><option value="">{t('settings.windowsDefaultDevice')}</option>
          {devices.filter(d => d.loopback === (source === 'loopback')).map((d, i) => <option value={d.name} key={i}>{d.name}</option>)}
        </select></label>)}
      <button onClick={load}>{t('settings.reloadDevices')}</button>
      <MeetingLanguageSelect free value={form.language} onChange={language => setForm({ ...form, language })} />
      <h2>{t('settings.azureConnections')}</h2>
      {(['region', 'speechKey', 'endpoint', 'model', 'chatKey'] as const).map(key => <label key={key}>{{region:t('settings.speechRegion'),speechKey:t('settings.speechKey'),endpoint:t('settings.textModelEndpoint'),model:t('settings.deployment'),chatKey:t('settings.textModelKey')}[key]}
        <input type={key.endsWith('Key') ? 'password' : 'text'} autoComplete="off" value={form[key]} maxLength={2048}
          placeholder={key.endsWith('Key') && state.options[key === 'speechKey' ? 'hasSpeechKey' : 'hasChatKey'] ? state.options[key + 'Saved'] ? t('settings.keySavedEncrypted') : t('settings.keyLoadedForSession') : ''}
          onChange={e => setForm({ ...form, [key]: e.target.value })} />
      </label>)}
      {<div className="notes-more">{(['speechKey', 'chatKey'] as const).map(key => state.options[key === 'speechKey' ? 'hasSpeechKey' : 'hasChatKey'] && <button key={key} onClick={async () => {
        setBusy(true)
        try { await post('/api/notes/credentials/remove', { key }); setForm(f => ({ ...f, [key]: '' })); refresh(); setMessage(t('settings.keyRemoved')) }
        catch (e) { setMessage(errorText(e)) } finally { setBusy(false) }
      }}>{key === 'speechKey' ? t('settings.removeSpeechKey') : t('settings.removeTextModelKey')}</button>)}</div>}
      <p className="quiet">{t('settings.keysPrivacy')}</p>
      <button className="primary" onClick={configure}>{t('settings.apply')}</button>
    </fieldset>
    <CompanyContext />
    <IntegrationSettings />
  </Popup>
}

function UtilityPage({ kind, close, usageAvailable }: { kind: 'help' | 'usage'; close: () => void; usageAvailable: boolean }) {
  return kind === 'help' ? <DocsDialog onClose={close} /> : <UsageDialog onClose={close} available={usageAvailable} embedded />
}

function CompactRecorder({ state, review, error, busy, action, expand, configure, history, refresh }: {
  state: NotesState; review?: Review; error: string; busy: boolean;
  action: (url: string) => Promise<void>; expand: () => void; configure: () => void; history: () => void; refresh: () => Promise<void>
}) {
  const [integration, setIntegration] = useState<'jira' | 'crm' | 'onenote' | null>(null)
  const [prepare, setPrepare] = useState(false)
  const live = state.active, activeReview = state.reviews.find(r => r.id === state.currentId), processing = !live && !!activeReview?.busy
  const exportReady = !!review?.ended && !!review.draft && !review.busy && !review.storeError && !error
  const oneNote = review?.onenote || {mode: 'local', status: 'ready'} as OneNoteState
  const closeIntegration = () => setIntegration(null)
  if (integration && review) return <WorkspaceChrome onBack={closeIntegration}>
    <div className="export-meeting-context">{review.displayTitle || review.title}</div>
    {integration === 'jira' ? <JiraDialog initialTranscriptId={'notes:' + review.id} onClose={closeIntegration} />
      : integration === 'crm' ? <CrmDialog initialTranscriptId={'notes:' + review.id} onClose={closeIntegration} />
      : <div className="meeting-notes compact-onenote"><NotesOneNote key={review.id} id={review.id} value={oneNote} complete={review.phase === 'complete' && !review.busy} ended={!!review.ended} savedLocally={!!review.savedPath && !review.storeError} revision={review.revision} disabled={!exportReady} refresh={refresh} storage={state.storagePath} onFolder={() => void action('/api/notes/open-folder')} openOnMount={oneNote.mode === 'local' && exportReady} /></div>}
  </WorkspaceChrome>
  const issue = error || state.error || review?.error || review?.warning || review?.storeError
  const status = live ? t('meeting.status.inProgress') : processing ? t('meeting.status.processing') : canStart(state) ? t('mockup.ready') : t('idle.setUpNotes')
  return <Popup compact storage={state.storagePath} saved="" onFolder={() => {}} footer={null}>
    <section className={'recorder-hero' + (live ? ' is-recording' : '')} aria-label={t('workspace.overview')}>
      <div className="hero-state"><span className={'status-label' + (error || state.error ? ' notes-error' : '')}>● {status}</span><span>{state.autoStart ? t('workspace.autoOn') : t('mockup.manual')}</span></div>
      <h1 className="mini-title">{live || processing ? activeReview?.displayTitle || activeReview?.title || t('workspace.workspace') : t('compactActions.nextMeeting')}</h1>
      {!live && !processing && <div className="hero-caption">{t(state.autoStart ? 'workspace.autoOn' : 'workspace.autoOff')}</div>}
      {live && activeReview && <span className="mini-timer">{elapsed(activeReview.started)}</span>}
      {live || canStart(state) ? <><button className={'recorder-control' + (live ? ' recording' : '')} disabled={busy} aria-label={busy ? t('common.pleaseWait') : live ? t('meeting.stop') : t('idle.startNow')} onClick={() => void action(live ? '/api/stop' : '/api/start')}><RecorderIcon recording={live} /></button><span className="hero-caption" aria-hidden="true">{busy ? t('common.pleaseWait') : live ? t('meeting.stop') : t('mockup.startMeeting')}</span></>
        : <button className="primary" onClick={configure}>{t('common.openSettings')}</button>}
    </section>
    {!live && !processing && <><button className="recorder-prepare" aria-expanded={prepare} onClick={() => setPrepare(!prepare)}>{t('mockup.prepare')}</button>{prepare && <NotesInsights id="next" initiallyOpen />}</>}
    {!review?.ended && <button className="recorder-details-link" onClick={expand}>{t('workspace.expand')}</button>}
    {issue && <p className="notice" role="alert">{issue}</p>}
    {review?.ended && <section className="compact-meeting-actions" aria-label={t('compactActions.label')}>
      <div className="compact-meeting-title"><MeetingTitle key={review.id} review={review} refresh={refresh} /><button className="meeting-switch-icon" aria-label={t('compactActions.change')} title={t('compactActions.change')} onClick={history}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m8 3-4 4 4 4"/><path d="M4 7h16"/><path d="m16 21 4-4-4-4"/><path d="M20 17H4"/></svg></button></div>
      <span className="compact-meeting-date">{[new Date(review.started).toLocaleDateString(uiLocale(), {day:'2-digit',month:'2-digit',year:'numeric'}),meetingDuration(review)].filter(Boolean).join(' · ')}</span>
      <div className="compact-action-row">
        <button onClick={expand}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/></svg>{t('compactActions.minutes')}</button>
        <button disabled={!exportReady} onClick={() => setIntegration('jira')}>{t('compactActions.jira')}</button>
        <button disabled={!exportReady} onClick={() => oneNote.status === 'saved' ? void action(`/api/notes/${review.id}/onenote/open`) : setIntegration('onenote')}>{t(oneNote.status === 'saved' ? 'compactActions.openOneNote' : 'compactActions.oneNote')}</button>
        <button disabled={!exportReady} onClick={() => setIntegration('crm')}>{t('compactActions.crm')}</button>
      </div>
    </section>}
    {!live && <details className="mini-privacy"><summary>{t('workspace.beforeStart')}</summary><p>{t('insights.participantNotice')}</p><p>{t('workspace.audioStartHint')}</p></details>}
    {live && state.currentId && <button className="mini-privacy-stop" disabled={busy} onClick={() => void action(`/api/notes/insights/${state.currentId}/stop-processing`)}>{t('insights.stopProcessing')}</button>}
    {live && <span className="mini-source-hint">{t('workspace.audioActive')}</span>}
  </Popup>
}

export function MeetingNotes() {
  const [state, setState] = useState<NotesState | null>(null)
  const [screen, setScreen] = useState<Screen>('meeting')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [compactChoice, setCompactChoice] = useState<boolean | null>(null)
  const [utility, setUtility] = useState<'help' | 'usage' | null>(null)
  const [message, setMessage] = useState('')
  const [connectionError, setConnectionError] = useState('')
  const sequence = useRef(-1)
  const mounted = useRef(true)
  const fetching = useRef(false)
  const actionPending = useRef(false)
  const [actionBusy, setActionBusy] = useState(false)
  async function refresh() {
    if (fetching.current) return
    fetching.current = true
    try {
      const data: NotesState = await request('/api/notes')
      if (!mounted.current) return
      setState(data)
      setConnectionError('')
      if ((data.uiRequest ?? 0) !== sequence.current) {
        sequence.current = data.uiRequest ?? 0
        // Opened by the app (tray, onboarding): settings then return to the current meeting.
        setScreen(data.uiView || 'meeting'); setSelected(null); setReturnTo({ screen: 'meeting', selected: null })
      }
    } catch (e) { if (mounted.current) setConnectionError(errorText(e)) }
    finally { fetching.current = false }
  }
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  useEffect(() => subscribeAppLanguage(rerender), [])
  useEffect(() => {
    mounted.current = true; void refresh()
    const timer = window.setInterval(refresh, 1000)
    return () => { mounted.current = false; window.clearInterval(timer) }
  }, [])
  // Settings return to where they were opened from, including a meeting picked in the history.
  const [returnTo, setReturnTo] = useState<{ screen: Screen; selected: string | null }>({ screen: 'meeting', selected: null })
  const history = () => { setMessage(''); setSearch(''); setScreen('history') }
  const configure = () => { setMessage(''); setReturnTo({ screen: screen === 'settings' ? 'meeting' : screen, selected }); setScreen('settings') }
  const closeSettings = () => { setMessage(''); setScreen(returnTo.screen); setSelected(returnTo.selected) }
  // Set before children render, so every screen of this pass uses the saved app language.
  setAppLanguage(state?.options.uiLanguage)
  const currentId = state?.currentId || state?.reviews[0]?.id
  const displayedId = selected || currentId
  const needsSetup = state?.options.managed === true && (!state.options.setupComplete || !state.options.onboardingComplete)
  const visibleScreen = needsSetup ? 'settings' : screen
  const compact = (compactChoice ?? state?.compact ?? false) && visibleScreen === 'meeting' && !needsSetup
  async function chooseLayout(value: boolean, resize = false) {
    const previous = compactChoice
    setCompactChoice(value); setMessage('')
    try { await post('/api/notes/layout', { compact: value }); if (resize) await post('/api/notes/fit', {height: 392, compact: value, expanded: false}); await refresh() }
    catch (e) { setCompactChoice(previous); setMessage(errorText(e)) }
  }
  const navigation = { refresh, openSettings: state && (visibleScreen !== 'settings' || utility) ? () => { setUtility(null); configure() } : null,
    overview: () => { setUtility(null); setScreen('meeting'); void chooseLayout(true) }, history: () => { setUtility(null); history() }, help: () => setUtility('help'), usage: () => setUtility('usage'),
    compact: visibleScreen === 'meeting' && !utility ? () => void chooseLayout(true, true) : undefined, current: visibleScreen, utility, hidden: !!utility, onboarding: needsSetup }
  const historyReviews = state?.reviews.filter(r => (r.title + ' ' + (r.customer || '') + ' ' + new Date(r.started).toLocaleDateString(uiLocale())).toLocaleLowerCase().includes(search.toLocaleLowerCase())) || []
  async function action(url: string) {
    if (actionPending.current) return
    actionPending.current = true; setActionBusy(true)
    try { await post(url); setMessage(''); await refresh() }
    catch (e) { setMessage(errorText(e)) }
    finally { actionPending.current = false; setActionBusy(false) }
  }
  const idle = () => {
    const managed = state?.options.managed === true
    const missing = state && (managed ? !state.options.setupComplete : !state.options.hasSpeechKey || !state.options.hasChatKey)
    const health = state?.health && state.health !== 'ok'
    const heading = !state ? t('idle.connecting') : !state.enabled ? t('idle.setUpNotes') : missing ? managed ? t('idle.setUpDas') : t('idle.azureMissing') : !state.autoStart ? t('idle.autoStartOff') : health ? t('idle.teamsMissing') : state.autoStartSuppressed ? t('idle.paused') : t('idle.ready')
    return <Popup storage={state?.storagePath || ''} onHistory={history} saved={t('idle.fallbackDestination')} onFolder={() => void action('/api/notes/open-folder')} onClose={() => void action('/api/notes/close')}>
      <section className="meeting-welcome"><p className="welcome-eyebrow">DAS Meeting Assistant</p><h1>{state && canStart(state) ? t('workspace.readyTitle') : t('navigation.settings')}</h1><p>{t('workspace.readyDescription')}</p><div className="notes-status"><span className="status-label"><span className="status-dot" />{heading}</span></div></section>
      <p className="participant-notice" role="note">{t('insights.participantNotice')}</p>

      {connectionError || message || state?.error ? <p className="notice" role="alert">{connectionError || message || state?.error}</p> : <p className="quiet">{state?.enabled && !missing && state.autoStart && !health && !state.autoStartSuppressed ? t('idle.hintReady') : state && canStart(state) ? t('idle.hintManual') : t('idle.hintNotReady')}</p>}
      {state && (!state.enabled || missing) ? <button className="primary" onClick={configure}>{t('idle.setUpAccess')}</button>
        : state && <div className="notes-start-actions">
          {canStart(state) && <button className="primary" disabled={actionBusy} onClick={() => void action('/api/start')}>{actionBusy ? t('common.pleaseWait') : t('idle.startNow')}</button>}
          {!state.autoStart ? <button disabled={actionBusy} onClick={() => void action('/api/auto-start/on')}>{t('common.turnOnAutoStart')}</button>
            : health ? <button disabled={actionBusy} onClick={() => void action(managed ? '/api/notes/connect' : '/api/sign-in')}>{t('common.signInWithMicrosoft')}</button>
            : (state.autoStartSuppressed || state.error) ? <button onClick={configure}>{t('common.openSettings')}</button> : null}
        </div>}
      <NotesInsights id="next" />
    </Popup>
  }
  return <Navigation.Provider value={navigation}>
    {utility && <Popup storage={state?.storagePath || ''} saved="" onFolder={() => {}} footer={null}><div className="notes-utility"><UtilityPage kind={utility} close={() => setUtility(null)} usageAvailable={state?.usageEnabled === true} /></div></Popup>}
    <div className="notes-main-surface" hidden={!!utility}>
    {compact && state && <CompactRecorder key={displayedId || 'empty'} state={state} review={state.reviews.find(r => r.id === displayedId)} error={connectionError || message} busy={actionBusy}
      action={action} expand={() => void chooseLayout(false)} configure={configure} history={history} refresh={refresh} />}
    {state?.reviews.map(review => <ReviewPanel key={review.id} review={review} state={state}
      visible={!compact && !utility && visibleScreen === 'meeting' && review.id === displayedId} current={!selected} configure={configure} refresh={refresh} connectionError={connectionError}
      history={history} />)}
    {!compact && visibleScreen === 'meeting' && !state?.reviews.some(r => r.id === displayedId) && idle()}
    {visibleScreen === 'settings' && state && <Settings state={state} back={closeSettings} backTo={returnTo.screen} refresh={refresh} history={history} />}
    {visibleScreen === 'history' && state && <Popup storage={state.storagePath} saved={t('history.savedNotes')} onFolder={() => void action('/api/notes/open-folder')} footer={null}>
      <section className="meeting-history-page">
      <h1>{t('navigation.allMeetings')}</h1>
      <div className="meeting-search-row"><label>{t('history.search')}<input className="history-search" type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder={t('history.searchPlaceholder')} /></label><button onClick={() => void action('/api/notes/open-folder')}>{t('common.openFolder')}</button></div>
      {message && <p className="notice">{message}</p>}
      {!state.reviews.length && <p className="quiet">{t('history.empty')}</p>}
      {state.reviews.length >= 100 && <p className="quiet">{t('history.last100')}</p>}
      {!!state.reviews.length && !historyReviews.length && <p className="quiet">{t('history.noMatch')}</p>}
      {!!historyReviews.length && <div className="meeting-list">{historyReviews.map(r => <div className="history-row" key={r.id}>
        <div className="meeting-date-tile" aria-hidden="true"><strong>{new Date(r.started).toLocaleDateString(uiLocale(), {day:'2-digit'})}</strong><span>{new Date(r.started).toLocaleDateString(uiLocale(), {month:'short'})}</span></div>
        <div className="meeting-list-detail"><MeetingTitle review={r} refresh={refresh} /><p className="quiet">{[new Date(r.started).toLocaleTimeString(uiLocale(), {hour:'2-digit',minute:'2-digit'}),meetingDuration(r,true),r.draft?.tasks?.length ? t('mockup.tasks',{count:r.draft.tasks.length}) : r.draft?.openQuestions?.trim() ? t('mockup.openQuestions',{count:r.draft.openQuestions.split(/\n+/).filter(v=>v.trim()).length}) : ''].filter(Boolean).join(' · ')}</p>
        {(r.error || r.storeError) && <p className="notes-error">{r.storeError ? t('common.notSaved') : t('history.incomplete')}</p>}</div>
        <span className={'meeting-list-status' + (r.storeError || r.error || r.phase !== 'complete' ? ' needs-review' : '')}>{r.onenote?.status === 'saved' ? 'OneNote' : r.storeError || r.error || r.phase !== 'complete' ? t('mockup.review') : t('mockup.local')}</span>
        <button className="meeting-open" onClick={() => { setSelected(r.id); setScreen('meeting') }}>{t('mockup.openMinutes')}</button></div>)}</div>}
      </section>
    </Popup>}
    </div>
  </Navigation.Provider>
}
