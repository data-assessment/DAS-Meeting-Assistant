import { MeetingMenu, SavedPreparation, moreItems, type MeetingAction } from './MeetingFollowUp'
import { RecordingAudio, type CaptureStatus } from './RecordingAudio'
import { DasLogo } from './DasLogo'
import { AtlasIcon } from './AtlasIcon'
import { EmptyStateIcon } from './EmptyStateIcon'
import { MeetingPreparation } from './MeetingPreparation'
import { ProtocolTasks } from './ProtocolTasks'
import { ProtocolText } from './ProtocolText'
import { RecorderIcon } from './RecorderIcon'
import { NotesSettingsHome, ProtocolPreferences, type SettingsEdits } from './NotesSettingsHome'
import { createContext, useContext, useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from 'react'
import './meeting-notes.css'
import { LanguageSwitch } from './LanguageSwitch'
import { DocsDialog } from './DocsDialog'
import { UsageDialog } from './UsageDialog'
import { SettingsPanel } from './Settings'
import { NotesOneNote, type OneNoteState } from './NotesOneNote'
import { NotesCalendar, type CalendarContext, type CalendarCandidate } from './NotesCalendar'

import { type Draft, type Person, type Task } from './NotesTasks'
import { setAppLanguage, subscribeAppLanguage, t, tIn, uiLocale } from './i18n'
type Review = { completedTaskIds?: string[]; calendarEventId?:string; customer?: string; displayTitle?: string; language?: string; onenote?: OneNoteState; calendarContext?: CalendarContext | null; calendarSelected?: boolean; calendarAccessNeeded?: boolean; calendarNote?: string; calendarCandidates?: CalendarCandidate[]; peopleAccessNeeded?: boolean; people: Person[]; peopleNote: string; id: string; title: string; started: string; ended: string; status: string; error: string; warning: string;
  draft: Draft | null; tasksEditable?: boolean; busy: boolean; canSummarize: boolean; sourceCharacters: number; savedPath: string;
  documentName?: string; savedAt: string; storeError: string; revision: number; phase: string; editable: boolean; autoRetry: boolean }
type Screen = 'meeting' | 'settings' | 'history' | 'protocol'
type NotesState = { preparedMeeting?: {title:string; start?:string} | null; capture?: CaptureStatus | null; compact?: boolean; usageEnabled?: boolean; directEntra?: boolean; health: string; autoStartSuppressed: boolean; storagePath: string; enabled: boolean;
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
  const pencil = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  useEffect(() => {
    if (!editing && restoreFocus.current) {
      pencil.current?.focus({preventScroll:true})
      restoreFocus.current = false
    }
  }, [editing])
  async function save() {
    setBusy(true); setError('')
    try {
      const result = await post(`/api/notes/${review.id}/rename`, { title: value.trim(), expectedTitle: original })
      refresh()
      if (!result.saved) { setOriginal(result.title); throw new Error(result.storeError || t('common.notSaved')) }
      setEditing(false)
    } catch (e) { setError(errorText(e)) } finally { setBusy(false) }
  }
  return <div className="meeting-title-editor">
    <div className="meeting-title-line">
      <span className="meeting-title-display" aria-hidden={editing || undefined} style={{ visibility:editing ? 'hidden' : undefined }}>
        {heading ? <strong role="heading" aria-level={1}>{review.displayTitle || review.title}</strong> : <strong>{review.title}</strong>}
        <button ref={pencil} className="meeting-switch-icon title-pencil" aria-label={t('rename.action')} title={t('rename.action')}
          onClick={() => { setValue(review.title); setOriginal(review.title); setError(''); restoreFocus.current = true; setEditing(true) }}>✎</button>
      </span>
      {editing && <form className="title-inline-form" onSubmit={e => { e.preventDefault(); if (!busy && value.trim()) void save() }}>
        <input autoFocus aria-label={t('rename.title')} maxLength={200} value={value} disabled={busy}
          onChange={e => setValue(e.target.value)} onKeyDown={e => { if (e.key === 'Escape' && !busy) setEditing(false) }} />
        <button type="submit" disabled={busy || !value.trim()} aria-label={t('rename.save')} title={t('rename.save')}>✓</button>
        <button type="button" disabled={busy} onClick={() => setEditing(false)} aria-label={t('rename.cancel')} title={t('rename.cancel')}>×</button>
      </form>}
    </div>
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
const Navigation = createContext<{ refresh: () => Promise<void>; openSettings: (() => void) | null; overview?: () => void; history?: () => void; help?: () => void; usage?: () => void; current?: Screen; utility?: 'help' | 'usage' | null; hidden?: boolean }>({
  refresh: async () => {}, openSettings: null,
})

function SettingsButton() {
  const { openSettings, current } = useContext(Navigation)
  if (!openSettings) return current === 'settings' ? <button aria-current="page" onClick={() => window.dispatchEvent(new Event('notes:settings-home'))}>{t('navigation.settings')}</button> : null
  const label = t('navigation.settings')
  return <button className="settings-button" title={label} aria-label={label} onClick={openSettings}>
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </svg><span>{label}</span>
  </button>
}

function Popup({ children, setupNavigation, storage, saved, error, onFolder, onHistory, documentName, oneNote, onOneNote, footer, onClose, closeDisabled, expanded = false, settings = false, compact = false }: {
  setupNavigation?: ReactNode; footer?: ReactNode; expanded?: boolean; settings?: boolean; compact?: boolean;
  onClose?: () => void; closeDisabled?: boolean;
  oneNote?: OneNoteState; onOneNote?: () => void; children: ReactNode; storage: string; saved: string; error?: boolean; onFolder: () => void; onHistory?: () => void; documentName?: string
}) {
  const navigation = useContext(Navigation)
  const folder = storage.split(/[\\/]/).filter(Boolean).pop() || 'Meeting-Notizen'
  return <main className={'meeting-notes' + (expanded ? ' summary-expanded' : '') + (settings ? ' notes-settings-page' : '') + (compact ? ' notes-mini' : ' notes-full')}>
    <nav className="recorder-navigation notes-navigation" aria-label={t('navigation.label')}>
      {setupNavigation ?? <>
      <button aria-current={!navigation.utility && navigation.current === 'meeting' ? 'page' : undefined} onClick={navigation.overview}>{t('workspace.overview')}</button>
      <button aria-current={!navigation.utility && navigation.current === 'history' ? 'page' : undefined} onClick={onHistory || navigation.history}>{t('workspace.meetings')}</button>
      <SettingsButton />
      <button aria-current={navigation.utility === 'help' ? 'page' : undefined} onClick={navigation.help}>{t('workspace.help')}</button>
      {navigation.usage && <button aria-current={navigation.utility === 'usage' ? 'page' : undefined} onClick={navigation.usage}>{t('workspace.usage')}</button>}
      </>}
      <LanguageSwitch refresh={navigation.refresh} />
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
  return `${Math.floor(seconds / 3600).toString().padStart(2, '0')}:${(Math.floor(seconds / 60)%60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`
}
function startTime(started: string) {
  const date = new Date(started)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString(uiLocale(), {hour:'2-digit', minute:'2-digit', hourCycle:'h23'})
}
function meetingDuration(review: Review, full = false) {
  if (!review.ended) return ''
  const minutes = Math.max(0, Math.round((Date.parse(review.ended) - Date.parse(review.started)) / 60000))
  return Number.isFinite(minutes) ? `${minutes} ${t(full ? 'workspaceLabels.minutesFull' : 'workspaceLabels.minutes')}` : ''
}

function Spinner() { return <span className="notes-spinner" aria-hidden="true" /> }
// Copy progress markers; translated at render time, so a language switch mid-copy stays consistent.
const copying = '\u0000copying', copied = '\u0000copied'
function ReviewPanel({ review, visible, current, state, history, configure, refresh, connectionError, entry, backToRecorder }: {
  backToRecorder?: () => void
  entry?: {id:string; page:'details'|'summary'; action?:MeetingAction}; review: Review; visible: boolean; current: boolean; state: NotesState; history: () => void;
  configure: (start?: 'home' | 'connections' | 'integrations') => void; refresh: () => void; connectionError: string
}) {
  // Remains mounted across navigation. Stable task IDs preserve active editors.
  const edit = useDraft(review)
  const [tab, setTab] = useState<'details' | 'summary' | 'tasks'>('details')
  const [editing, setEditing] = useState(false), [confirmDelete,setConfirmDelete] = useState(false), [showOneNote, setShowOneNote] = useState(false)
  const [summaryExpanded, setSummaryExpanded] = useState(false)
  const [copyState, setCopyState] = useState(''), [copyError, setCopyError] = useState(false)
  const [message, setMessage] = useState(''), [actionBusy, setActionBusy] = useState(false)
  const [editTitle,setEditTitle]=useState(''), [expectedTitle,setExpectedTitle]=useState('')
  const [editText,setEditText]=useState({summary:'',decisions:'',openQuestions:''})
  const originalText=useRef(editText)
  function beginEdit() {
    setExpectedTitle(review.title);setEditTitle(review.title)
    originalText.current={summary:edit.draft?.summary||'',decisions:edit.draft?.decisions||'',openQuestions:edit.draft?.openQuestions||''}
    setEditText(originalText.current)
    setEditing(true);setConfirmDelete(false);setMessage('')
  }
  useEffect(()=>{
    if(entry?.id!==review.id)return
    setTab(entry.page);setEditing(false);setConfirmDelete(entry.action==='delete');setShowOneNote(false);setMessage('')
    if(entry.action==='edit')beginEdit()
    if(entry.action==='onenote')setShowOneNote(true)
  },[entry,review.id])
  if (!visible) return null
  const oneNote = review.onenote || { mode: 'local', status: 'ready' } as OneNoteState
  const published = oneNote.status === 'saved'
  const d = edit.draft, live = state.currentId === review.id && state.active && !review.ended
  const finalizing = !!review.ended && review.busy
  const complete = review.phase === 'complete' && !live && !review.busy
  const saveError = edit.error || review.storeError
  const count = d?.tasks.filter(task=>task.included!==false&&!task.owner.trim()).length || 0
  const title = connectionError ? t('meeting.status.clientUnreachable') : live ? t('meeting.status.inProgress') : finalizing ? t('meeting.status.processing') : complete ? t('meeting.status.notesReady') : t('meeting.status.incomplete')
  const statusError = !!connectionError || (!live && !finalizing && !complete)
  const savedTime = edit.savedAt ? new Date(edit.savedAt).toLocaleTimeString(uiLocale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : ''
  const saveLabel = saveError ? t('common.notSaved') : edit.saving ? t('summary.saving') : savedTime ? t('summary.savedAt', { time: savedTime }) : t('summary.savedAutomatically')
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
  async function saveMeeting(){
    setActionBusy(true);setMessage('')
    try{
      if(editTitle.trim()!==expectedTitle){
        const result=await post('/api/notes/'+review.id+'/rename',{title:editTitle.trim(),expectedTitle})
        if(!result.saved)throw Error(result.storeError||t('common.notSaved'))
        setExpectedTitle(result.title)
      }
      const changes=Object.fromEntries(Object.entries(editText).filter(([key,value])=>originalText.current[key as keyof typeof editText]!==value))
      if(review.editable && d && Object.keys(changes).length)edit.change(current=>({...current,...changes}))
      setEditing(false);await refresh()
    }catch(e){setMessage(errorText(e))}finally{setActionBusy(false)}
  }
  async function deleteMeeting(){
    setActionBusy(true);setMessage('')
    try{await post('/api/notes/'+review.id+'/delete',{expectedTitle:review.title,expectedRevision:review.revision});history();await refresh()}
    catch(e){setMessage(errorText(e))}finally{setActionBusy(false)}
  }
  function choose(action:MeetingAction){
    if(action==='edit')beginEdit()
    if(action==='delete'){setConfirmDelete(true);setEditing(false)}
    if(action==='copy')void copyNotes()
    if(action==='onenote'){if(published)void openPublished();else setShowOneNote(true)}
  }
  async function openPublished(){await action('/api/notes/'+review.id+'/onenote/open')}
  const waiting=actionBusy||edit.saving||edit.blocked||!!saveError||!!connectionError
  const exportDisabled = (!live && !d) || review.busy || waiting
  const exportItems = [
    {action:'copy' as const,label:t('follow.copy'),unavailable:!d||waiting||copyState===copying?t('follow.unavailable'):undefined},
    {action:'onenote' as const,label:t(published ? 'common.openOneNote' : live ? 'oneNote.destination.titleChoose' : 'protocol.oneNote'),unavailable:exportDisabled?t('follow.unavailable'):undefined},
  ]
  const compactWarning = !complete && !live && !finalizing && !connectionError &&
    !review.autoRetry && !review.canSummarize && !message && (review.error || review.warning)
  const notices = <>
    {connectionError && <div className="notice" role="alert">{t('meeting.notices.connectionUnconfirmed')}</div>}
    {!!saveError && <div className="notice" role="alert"><strong>{t('common.notesNotSaved')}</strong><p>{saveError}</p>{edit.blocked && <button onClick={edit.retry}>{t('common.retry')}</button>}</div>}
    {(!compactWarning || message) && (review.error || review.warning || message) && <div className="notice" role="alert"><p>{message || review.error || review.warning}</p>
      {review.autoRetry ? <p>{t('meeting.notices.autoRetry')}</p> : review.canSummarize && <button disabled={review.busy} onClick={() => void action(`/api/notes/${review.id}/summarize`)}>{t('common.retry')}</button>}</div>}
    {current && state.error && <div className="notice" role="alert"><p>{state.error}</p><button onClick={()=>configure()}>{t('common.openSettings')}</button></div>}
    {current && state.health !== 'ok' && !connectionError && <div className="notice" role="alert"><p>{t('meeting.notices.teamsUnreachable')}</p>{state.health === 'auth' && <button onClick={() => void action('/api/sign-in')}>{t('common.signInWithMicrosoft')}</button>}</div>}
  </>
  if(showOneNote) return <Popup saved="" storage={state.storagePath} onFolder={()=>{}} footer={null}><NotesOneNote id={review.id} value={oneNote} complete={complete} ended={!!review.ended} savedLocally={!!review.savedPath&&!saveError} revision={review.revision} disabled={exportDisabled} refresh={refresh} storage={state.storagePath} onFolder={()=>void action('/api/notes/open-folder')} openOnMount presentation={{title:review.title,label:`${review.title} · ${new Date(review.started).toLocaleDateString(uiLocale(),{day:'2-digit',month:'2-digit',year:'numeric'})} · ${meetingDuration(review)}`,tasks:d?.tasks.filter(task=>task.included!==false).length||0,change:history,back:()=>setShowOneNote(false)}} /></Popup>
  return <Popup saved="" storage={state.storagePath} onFolder={() => void action('/api/notes/open-folder')} footer={null}>
    <div className={'protocol-page' + (summaryExpanded && tab === 'summary' && !editing && !confirmDelete ? ' reading-summary' : '')}>
      <div className="follow-toolbar"><button className="text-action" onClick={backToRecorder || history}>← {t(backToRecorder ? (live ? 'recorder.backRecording' : 'transcriptView.backRecorder') : 'workspace.meetings')}</button><div className="actions">
        <MeetingMenu label={t('follow.export')} meeting={review.title} items={exportItems} choose={choose}/>
        <MeetingMenu label={t('follow.more')} meeting={review.title} more items={moreItems(!!live||!review.ended||review.busy||waiting)} choose={choose}/>
      </div></div>
      <header className="follow-heading"><h1 className="protocol-context-title">{review.title}</h1><p>{[new Date(review.started).toLocaleDateString(uiLocale()),startTime(review.started),meetingDuration(review),review.customer].filter(Boolean).join(' · ')}</p></header>
      {compactWarning && <details className="protocol-warning"><summary>{title}</summary><p>{compactWarning}</p></details>}
      {!compactWarning && (live || finalizing || !complete) && <div className="notes-status"><span className={'status-label' + (statusError ? ' notes-error' : '')}><span className="status-dot" />{title}</span>
        {live && <><span className="notes-time">{elapsed(review.started)}</span><button disabled={actionBusy} onClick={() => void action('/api/stop')}>{t('meeting.stop')}</button></>}
      </div>}
      {notices}
      {(showOneNote || oneNote.error || oneNote.taskSync?.error || ['preparing','sending','uncertain'].includes(oneNote.status)) && <NotesOneNote id={review.id} value={oneNote} complete={complete} ended={!!review.ended} savedLocally={!!review.savedPath && !saveError} revision={review.revision} disabled={edit.saving || edit.blocked || !!saveError || !!connectionError} refresh={refresh}
        storage={state.storagePath} documentName={review.documentName} onFolder={() => void action('/api/notes/open-folder')} openOnMount={showOneNote && oneNote.mode === 'local'} />}
      {confirmDelete ? <section className="surface" role="group" aria-label={t('follow.delete')}><h2>{t('follow.delete')}?</h2><p>{t('follow.deleteHint')}</p>
        <div className="actions"><button className="action" disabled={actionBusy} onClick={()=>setConfirmDelete(false)}>{t('common.cancel')}</button><button className="action danger" disabled={waiting} onClick={()=>void deleteMeeting()}>{t('follow.delete')}</button></div>
      </section> : editing ? <form className="surface follow-edit" onSubmit={e=>{e.preventDefault();void saveMeeting()}}>
        <div className="section-title"><h2>{t('follow.editMeeting')}</h2><div className="actions"><button type="button" className="action" disabled={actionBusy} onClick={()=>setEditing(false)}>{t('common.cancel')}</button><button className="action primary" disabled={!editTitle.trim()||waiting}>{t('rename.save')}</button></div></div>
        <label>{t('rename.title')}<input autoFocus required maxLength={200} value={editTitle} onChange={e=>setEditTitle(e.target.value)}/></label>
        {d && Object.entries(editText).map(([key,value])=><label key={key}>{t(`follow.${key}`)}<textarea aria-label={t(`follow.${key}`)} disabled={!review.editable} rows={3} maxLength={64000} value={value} onChange={e=>setEditText({...editText,[key]:e.target.value})}/></label>)}
      </form> : <>
      <div className="local-tabs" role="tablist" aria-label={t('protocol.title')}>
        <button role="tab" id={'details-tab-'+review.id} aria-controls={'details-'+review.id} aria-selected={tab==='details'} className={tab==='details'?'selected':''} onClick={()=>setTab('details')}>{t('follow.context')}</button>
        <button role="tab" id={`summary-tab-${review.id}`} aria-controls={`summary-${review.id}`} aria-selected={tab === 'summary'} className={tab === 'summary' ? 'selected' : ''} onClick={() => setTab('summary')}>{t('summary.title')}</button>
        <button role="tab" id={`tasks-tab-${review.id}`} aria-controls={`tasks-${review.id}`} aria-selected={tab === 'tasks'} className={tab === 'tasks' ? 'selected' : ''} onClick={() => setTab('tasks')}>{t('protocol.tasks') + ' '}<span className="count">{d?.tasks.length || 0}</span></button>
      </div>
      <section hidden={tab!=='details'} role="tabpanel" aria-labelledby={'details-tab-'+review.id} id={'details-'+review.id} className="protocol-details">

        <NotesCalendar compact eventId={review.calendarEventId} key={review.id} id={review.id} selected={review.calendarSelected} context={review.calendarContext}
          candidates={review.calendarCandidates} accessNeeded={review.calendarAccessNeeded} note={review.calendarNote}
          locked={['preparing', 'sending', 'uncertain', 'saved'].includes(oneNote.status)} refresh={refresh} />
        {tab==='details' && <SavedPreparation id={review.id} locked={review.busy}/>}
      </section>
      <section className="surface protocol-summary" role="tabpanel" aria-labelledby={`summary-tab-${review.id}`} id={`summary-${review.id}`} hidden={tab !== 'summary'}>
        {d && <button className="text-action summary-size-toggle" aria-expanded={summaryExpanded} onClick={() => setSummaryExpanded(value => !value)}>{t(summaryExpanded ? 'summary.collapse' : 'summary.expand')}</button>}
        {d ? <div className="protocol-text">
          {!!d.openQuestions && <section className="follow-questions"><h3>{t('follow.openQuestions')}</h3><ProtocolText text={d.openQuestions}/></section>}
          {!!d.decisions && <><h3>{tIn(review.language, 'summary.sections.decisions').replace(/^#+\s*/, '')}</h3><ProtocolText text={d.decisions} /></>}
          <h3>{t('follow.summary')}</h3><ProtocolText text={d.summary} />
        </div> : <p className="quiet">{live ? t('summary.appearsAutomatically') : finalizing ? t('summary.noInterim') : t('summary.tasksKept')}</p>}
      </section>
      <section className="surface protocol-tasks" role="tabpanel" aria-labelledby={`tasks-tab-${review.id}`} id={`tasks-${review.id}`} hidden={tab !== 'tasks'}>
        <div className="section-title"><h2>{t('protocol.tasks')}</h2>{count > 0 && <span className="pill amber">{t(count === 1 ? 'protocol.assignments' : 'protocol.assignmentsPlural', {count})}</span>}</div>
        {!!d?.tasks.length && !published && <details className="protocol-people"><summary>{t('meeting.tasks.reloadPeople')}</summary><button disabled={actionBusy} onClick={() => void action(`/api/notes/${review.id}/people-refresh`)}>{t('meeting.tasks.reloadPeople')}</button>
          {review.peopleAccessNeeded && <><p>{t('meeting.tasks.peopleAccessHint')}</p><button disabled={actionBusy} onClick={() => void action(`/api/notes/${review.id}/people-connect`)}>{t('meeting.tasks.connectPeople')}</button></>}
        </details>}
        {!d?.tasks.length && <p className="quiet">{live || finalizing ? t('meeting.tasks.noneYet') : t('meeting.tasks.noFollowUp')}</p>}
        {review.peopleNote && <p className="quiet">{review.peopleNote}</p>}
        {d && <ProtocolTasks completed={review.completedTaskIds||[]} onComplete={async (id,completed)=>{setActionBusy(true);setMessage('');try{await post('/api/notes/'+review.id+'/task-status',{id,completed});await refresh()}catch(e){setMessage(errorText(e))}finally{setActionBusy(false)}}} completionLocked={!review.ended||review.busy||waiting} draft={d} people={review.people || []} editable={review.tasksEditable ?? true} change={edit.change}
          />}

      </section>
      </>}
      {(edit.saving||saveError)&&<p role="status">{saveLabel}</p>}
      {copyState && <p className={copyError ? 'notes-error' : 'copy-success'} role={copyError ? 'alert' : 'status'}>{copyState === copying ? t('meeting.copy.copying') : copyState === copied ? t('meeting.copy.copied') : copyState}</p>}
    </div>
  </Popup>
}

type SettingsProps = { edits: SettingsEdits; setEdits: React.Dispatch<React.SetStateAction<SettingsEdits>>; visible?: boolean; initialView?: 'home' | 'connections' | 'integrations'; state: NotesState; back: () => void; backTo: Screen; refresh: () => Promise<void>; history: () => void }

// Always a list of the common languages. Community also offers "Other …" with a text field for
// any locale such as de-CH or it-IT; Managed keeps the fixed list.
function MeetingLanguageSelect({ value, onChange, free = false, compact = false }: { value: string; onChange: (value: string) => void; free?: boolean; compact?: boolean }) {
  const label = t('settings.meetingLanguage'), customLabel = t('settings.meetingLanguageCustom')
  const known = [['auto', t('settings.languages.auto')], ['de-DE', t('settings.languages.german')], ['en-US', t('settings.languages.english')], ['fr-FR', t('settings.languages.french')]]
  const listed = known.some(([code]) => code === value)
  const [other, setOther] = useState(free && !listed)
  const custom = free && (other || !listed)
  return <>
    <label className={compact ? 'dense-row' : undefined}>{label}<select aria-label={label} title={!custom && value === 'auto' ? t('settings.autoLanguages') : undefined} value={custom ? 'other' : value}
      onChange={e => { if (e.target.value === 'other') setOther(true); else { setOther(false); onChange(e.target.value) } }}>
      {known.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
      {free ? <option value="other">{t('settings.languages.other')}</option>
        : !listed && <option value={value}>{value}</option>}
    </select>{!compact && <span className="quiet">{t('settings.meetingLanguageHint')}</span>}</label>
    {custom && <label>{customLabel}<input aria-label={customLabel} autoComplete="off" maxLength={100} value={value} onChange={e => onChange(e.target.value)} /></label>}
  </>
}

function historyStatus(review: Review) {
  if (review.storeError) return t('common.notSaved')
  if (review.onenote?.status === 'saved') return t('history.savedToOneNote')
  if (review.onenote?.mode === 'onenote') return t(review.onenote.error || review.onenote.status === 'uncertain' ? 'common.savedLocallyOneNoteUnconfirmed' : 'history.oneNotePending')
  return t(review.ended && review.phase === 'complete' ? 'history.savedOnPc' : 'history.preliminary')
}

function Settings(props: SettingsProps) {
  const [azure, setAzure] = useState(false)
  useEffect(() => {
    const home = () => setAzure(false)
    window.addEventListener('notes:settings-home', home)
    return () => window.removeEventListener('notes:settings-home', home)
  }, [])
  if (azure && !props.state.options.managed) return <CommunitySettings {...props} back={() => setAzure(false)} />
  const recent = props.state.reviews.find(r=>r.id===props.state.currentId) || props.state.reviews[0]
  if (props.state.options.onboardingComplete === true || (props.state.options.managed !== true && props.state.options.hasSpeechKey && props.state.options.hasChatKey)) return <Popup settings storage={props.state.storagePath} saved="" onFolder={()=>{}} footer={null}>
    <NotesSettingsHome edits={props.edits} setEdits={props.setEdits} openAzure={() => setAzure(true)} initialView={props.initialView} options={props.state.options} enabled={props.state.enabled} active={props.state.active} autoStart={props.state.autoStart}
      refresh={props.refresh} back={props.back} context={<CompanyContext />} advanced={<SettingsPanel compact onClose={()=>window.dispatchEvent(new Event('notes:settings-home'))} />}
      oneNote={recent ? <NotesOneNote presentation={{title:recent.title,label:`${recent.title} · ${new Date(recent.started).toLocaleDateString(uiLocale(),{day:'2-digit',month:'2-digit',year:'numeric'})} · ${meetingDuration(recent)}`,tasks:recent.draft?.tasks.filter(task=>task.included!==false).length||0,change:props.history,back:()=>window.dispatchEvent(new Event('notes:settings-home'))}} id={recent.id} value={recent.onenote || {mode:'local',status:'ready'}} complete={recent.phase==='complete'} ended={!!recent.ended} savedLocally={!!recent.savedPath&&!recent.storeError} revision={recent.revision} disabled={recent.busy||!!recent.storeError||(!recent.draft && !!recent.ended)} refresh={props.refresh} storage={props.state.storagePath} onFolder={()=>void post('/api/notes/open-folder')} openOnMount={!recent.ended || !!recent.draft} /> : <div className="workspace-detail onenote-page"><div className="page-heading"><h1>{t('exportUI.oneNoteTitle')}</h1></div><section className="surface empty-state"><EmptyStateIcon /><h2>{t('emptyViews.meetings')}</h2><p>{t('emptyViews.meetingsHint')}</p><button className="action primary" onClick={props.history}>{t('emptyViews.chooseMeeting')}</button></section></div>} />
  </Popup>
  return <CommunitySettings {...props} />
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
  return <section className="workspace-detail company-context" aria-labelledby="company-context-title">
    <div className="page-heading compact-page-heading"><h1 id="company-context-title">{t('detail.contextTitle')}</h1><button className="action primary context-save" disabled={!loaded || busy} onClick={() => void save()}>{busy ? t('common.pleaseWait') : t('settings.context.save')}</button></div>
    <div className="split"><section className="surface"><h2>{t('settings.context.dictionary')}</h2><label>{t('detail.termPerLine')}
      <textarea rows={7} aria-label={t('settings.context.dictionary')} value={terms} disabled={!loaded || busy} onChange={e => setTerms(e.target.value)} />
    </label><p className="fine">{t('detail.termLimits')}</p><span className="pill">{t('detail.termCount', { count:terms.split('\n').filter(value => value.trim()).length })}</span></section>
    <section className="surface"><h2>{t('settings.context.text')}</h2><label>{t('detail.background')}
      <textarea rows={7} maxLength={4000} aria-label={t('settings.context.text')} value={context} disabled={!loaded || busy} onChange={e => setContext(e.target.value)} />
    </label><p className="fine">{t('detail.contextLimit')}</p><span className="pill">{t('detail.optional')}</span></section></div>
    <div className="notice"><AtlasIcon name="info" /><span>{t('detail.contextTiming')}</span></div>
    {message && <p className={failed ? 'notes-error' : 'copy-success'} role={failed ? 'alert' : 'status'}>{message}</p>}

  </section>
}

type SetupPage = 'setup' | 'settings' | 'help'

function ManagedSetup({ state, refresh, openRecorder }: { state: NotesState; refresh: () => Promise<void>; openRecorder: () => void }) {
  const [page, setPage] = useState<SetupPage>('setup')
  const [helpTopic, setHelpTopic] = useState('')
  const helpButton = useRef<HTMLButtonElement>(null)
  const signedIn = state.options.setupComplete === true
  const [form, setForm] = useState(() => ({
    language: String(state.options.language || 'auto'), mic: String(state.options.mic || ''),
    loopback: String(state.options.loopback || ''), autoStart: state.autoStart,
    outputLanguage: String(state.options.outputLanguage || ''), template: String(state.options.template || 'general'),
  }))
  const [devices, setDevices] = useState<Device[]>([])
  const [error, setError] = useState('')
  const [pending, setPending] = useState<'signin' | 'save' | null>(null)
  const busy = pending !== null || state.options.setupBusy === true
  const [deviceAttempt, setDeviceAttempt] = useState(0)
  const [deviceError, setDeviceError] = useState('')
  useEffect(() => {
    if (page !== 'settings') return
    let current = true
    setDeviceError('')
    request('/api/notes/devices')
      .then(data => { if (current) setDevices(data.devices) })
      .catch(e => { if (current) setDeviceError(errorText(e)) })
    return () => { current = false }
  }, [page, deviceAttempt])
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
      if (!state.active) openRecorder()
      await refresh()
    } catch (e) { setError(errorText(e)) }
    finally { setPending(null) }
  }
  const tabs: [SetupPage, string][] = [
    ['setup', t('setup.tab')], ['settings', t('navigation.settings')], ['help', t('workspace.help')],
  ]
  const navigation = tabs.map(([value, name]) =>
    <button key={value} ref={value === 'help' ? helpButton : undefined} aria-current={page === value ? 'page' : undefined}
      onClick={() => setPage(value)}>{name}</button>)
  return <Popup settings setupNavigation={navigation} storage={state.storagePath} saved="" onFolder={() => {}} footer={null}>
    {page === 'help' && <div className="notes-utility"><DocsDialog initialTopic={helpTopic} /></div>}
    {page === 'setup' && <div className="managed-setup">
      <section className="setup-card" aria-labelledby="setup-title">
        <div className="setup-brand"><DasLogo /><span>DAS Meeting Assistant</span></div>
        <div className="setup-card-body">
          {signedIn && <span className="setup-account"><span aria-hidden="true">✓</span> {t('setup.accountConnected')}</span>}
          <h1 id="setup-title">{t(signedIn ? 'setup.readyTitle' : 'detail.signinTitle')}</h1>
          <p>{signedIn ? t(state.active ? 'setup.meetingInProgress' : form.autoStart ? 'setup.autoSummary' : 'setup.manualSummary') : t('setup.signInHelp')}</p>
          {error && <p className="setup-feedback" role="alert">{error}</p>}
          <button className="action primary setup-primary" disabled={busy} onClick={() => void (signedIn ? finish() : signIn())}>
            {busy && <Spinner />}{t(busy ? 'common.pleaseWait' : signedIn ? (state.active ? 'common.close' : 'common.done') : 'detail.signinAction')}
          </button>
          {busy && !signedIn && <p className="setup-note" role="status">{t('setup.checking')}</p>}
          {signedIn && !state.active && <p className="setup-note">{t('setup.recorderHint')}</p>}
        </div>
      </section>
      {!signedIn && <button className="text-action setup-alternative" onClick={() => {
        setHelpTopic('own-azure'); setPage('help'); helpButton.current?.focus()
      }}>{t('detail.ownAzure')}</button>}
    </div>}
    {page === 'settings' && <div className="reference-settings setup-preferences">
      <div className="page-heading"><h1>{t('navigation.settings')}</h1></div>
      <p className="fine">{t('setup.preferenceHint')}</p>
      {deviceError && <p className="notice" role="alert">{deviceError}</p>}
      <fieldset className="dense-section" disabled={state.active || busy}>
        <legend>{t('denseSettings.meetingAudio')}</legend>
        <label className="dense-row">{t('denseSettings.auto')}
          <input type="checkbox" checked={form.autoStart} onChange={e => setForm({ ...form, autoStart: e.target.checked })} />
        </label>
        {(['mic', 'loopback'] as const).map(source => {
          const label = source === 'mic' ? t('settings.microphone') : t('settings.teamsPlayback')
          const available = devices.filter(device => device.loopback === (source === 'loopback'))
          return <label className="dense-row" key={source}>{label}
            <select aria-label={label} value={form[source]} onChange={e => setForm({ ...form, [source]: e.target.value })}>
              <option value="">{t('settings.windowsDefaultDevice')}</option>
              {form[source] && !available.some(device => device.name === form[source]) && <option value={form[source]}>{form[source]}{t('settings.currentlyUnavailable')}</option>}
              {available.map(device => <option value={device.name} key={device.name}>{device.name}</option>)}
            </select>
          </label>
        })}
        <button className="text-action" onClick={() => setDeviceAttempt(n => n + 1)}>{t('settings.reloadDevices')}</button>
        <MeetingLanguageSelect compact value={form.language} onChange={language => setForm({ ...form, language })} />
      </fieldset>
      <fieldset className="dense-section" disabled={state.active || busy}>
        <legend>{t('compactActions.minutes')}</legend>
        <ProtocolPreferences outputLanguage={form.outputLanguage} template={form.template}
          onLanguage={outputLanguage => setForm({ ...form, outputLanguage })}
          onTemplate={template => setForm({ ...form, template })} />
      </fieldset>
    </div>}
  </Popup>
}

function IntegrationSettings() {
  const [open, setOpen] = useState(false)
  return open ? <div className="integration-settings"><SettingsPanel onClose={() => setOpen(false)} /></div> : <button className="integration-launch" onClick={() => setOpen(true)}><span><strong>{t('detail.advancedTitle')}</strong></span><span aria-hidden="true">↗</span></button>
}

function CommunitySettings({ state, back, refresh }: SettingsProps) {
  const [form, setForm] = useState<Record<string, string>>(() => ({ region: 'westeurope', language: 'auto', mic: '', loopback: '', endpoint: '', model: '',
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
  return <Popup settings storage={state.storagePath} saved="" onFolder={()=>{}} footer={null}>
    <div className="workspace-detail community-setup">
      <div className="page-heading"><h1>{t('azureSetup.title')}</h1></div>
    {(message || state.options.credentialError) && <p className="notice" role="alert">{message || state.options.credentialError}</p>}
    {state.active && <p className="notice">{t('settings.changeAfterMeeting')}</p>}
      <section className="surface">
        <div className="form-grid">
      {(['region', 'speechKey', 'endpoint', 'model', 'chatKey'] as const).map(key => <label key={key} className={key === 'endpoint' ? 'full' : undefined}>{{region:t('settings.speechRegion'),speechKey:t('settings.speechKey'),endpoint:t('settings.textModelEndpoint'),model:t('settings.deployment'),chatKey:t('settings.textModelKey')}[key]}
        <input disabled={state.active || busy} type={key.endsWith('Key') ? 'password' : 'text'} autoComplete="off" value={form[key]} maxLength={2048}
          placeholder={key.endsWith('Key') && state.options[key === 'speechKey' ? 'hasSpeechKey' : 'hasChatKey'] ? state.options[key + 'Saved'] ? t('settings.keySavedEncrypted') : t('settings.keyLoadedForSession') : key === 'endpoint' ? 'https://example.openai.azure.com' : t(`azureSetup.placeholder.${key}`)}
          onChange={e => setForm({ ...form, [key]: e.target.value })} />
      </label>)}
        </div>
        <p className="fine">{t('azureSetup.keyHint')}</p>
        <button className="action primary" disabled={busy || state.active} onClick={()=>configure()}>{t('rename.save')}</button>
      </section>
      <details className="surface"><summary>{t('navigation.settings')}</summary>
    <button disabled={busy} onClick={() => post(`/api/auto-start/${state.autoStart ? 'off' : 'on'}`).then(refresh).catch(e => setMessage(errorText(e)))}>{state.autoStart ? t('settings.turnOffAutoStart') : t('common.turnOnAutoStart')}</button>
    <fieldset disabled={state.active || busy}>
      <label className="checkbox"><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />{t('settings.notesInsteadOfRecording')}</label>
      {(['mic', 'loopback'] as const).map(source => <label key={source}>{source === 'mic' ? t('settings.microphone') : t('settings.teamsPlayback')}
        <select value={form[source]} onChange={e => setForm({ ...form, [source]: e.target.value })}><option value="">{t('settings.windowsDefaultDevice')}</option>
          {devices.filter(d => d.loopback === (source === 'loopback')).map((d, i) => <option value={d.name} key={i}>{d.name}</option>)}
        </select></label>)}
      <button onClick={load}>{t('settings.reloadDevices')}</button>
      <MeetingLanguageSelect free value={form.language} onChange={language => setForm({ ...form, language })} />
      {<div className="notes-more">{(['speechKey', 'chatKey'] as const).map(key => state.options[key === 'speechKey' ? 'hasSpeechKey' : 'hasChatKey'] && <button key={key} onClick={async () => {
        setBusy(true)
        try { await post('/api/notes/credentials/remove', { key }); setForm(f => ({ ...f, [key]: '' })); refresh(); setMessage(t('settings.keyRemoved')) }
        catch (e) { setMessage(errorText(e)) } finally { setBusy(false) }
      }}>{key === 'speechKey' ? t('settings.removeSpeechKey') : t('settings.removeTextModelKey')}</button>)}</div>}
    </fieldset>
    <CompanyContext />
    <IntegrationSettings />
      </details>
      <button className="text-action" onClick={back}>{t('detail.back')}</button>
    </div>
  </Popup>
}

function UtilityPage({ kind, close, usageAvailable, directEntra, connections }: { kind: 'help' | 'usage'; close: () => void; usageAvailable: boolean; directEntra: boolean; connections: () => void }) {
  return kind === 'help' ? <DocsDialog /> : <UsageDialog onClose={close} available={usageAvailable} directEntra={directEntra} onConnections={connections} embedded />
}

function CompactRecorder({ state, review, error, busy, action, openProtocol, configure, refresh }: {
  state: NotesState; visible: boolean; review?: Review; error: string; busy: boolean;
  action: (url: string) => Promise<void>; openProtocol: (id: string) => void; configure: (start?: 'home' | 'connections' | 'integrations') => void; refresh: () => Promise<void>
}) {
  const [integration, setIntegration] = useState<'onenote' | null>(null)
  const [checkAudio, setCheckAudio] = useState(false)
  const [prepare, setPrepare] = useState(false)
  useEffect(()=>{const home=()=>{setCheckAudio(false);setPrepare(false);setIntegration(null)};const prep=()=>setPrepare(true);window.addEventListener('notes:recorder-home',home);window.addEventListener('notes:prepare',prep);return()=>{window.removeEventListener('notes:recorder-home',home);window.removeEventListener('notes:prepare',prep)}},[])
  const live = state.active, activeReview = state.reviews.find(r => r.id === state.currentId), processing = !live && !!activeReview?.busy
  useEffect(() => { if (!live) setCheckAudio(false) }, [live])
  const exportReady = !!review?.ended && !!review.draft && !review.busy && !review.storeError && !error
  const oneNote = review?.onenote || {mode: 'local', status: 'ready'} as OneNoteState
  const closeIntegration = () => setIntegration(null)
  if (live && checkAudio) return <Popup compact saved="" storage={state.storagePath} onFolder={() => {}} footer={null}>
    <RecordingAudio playbackEnabled={state.options.captureLoopback !== 'false'} capture={state.capture} back={() => setCheckAudio(false)} settings={() => configure()} error={error || state.error} />
  </Popup>
  if (integration && review) return <Popup saved="" storage={state.storagePath} onFolder={()=>{}} footer={null}>
      <div className="compact-onenote"><NotesOneNote presentation={{title:review.title,label:`${review.title} · ${new Date(review.started).toLocaleDateString(uiLocale(),{day:'2-digit',month:'2-digit',year:'numeric'})} · ${meetingDuration(review)}`,tasks:review.draft?.tasks.filter(task=>task.included!==false).length||0,back:closeIntegration}} key={review.id} id={review.id} value={oneNote} complete={review.phase === 'complete' && !review.busy} ended={!!review.ended} savedLocally={!!review.savedPath && !review.storeError} revision={review.revision} disabled={!exportReady} refresh={refresh} storage={state.storagePath} onFolder={() => void action('/api/notes/open-folder')} openOnMount={exportReady && oneNote.mode === 'local'} /></div>
  </Popup>
  if (prepare) return <Popup saved="" storage={state.storagePath} onFolder={() => {}} footer={null}><MeetingPreparation back={() => setPrepare(false)} /></Popup>
  const issue = error || state.error || review?.storeError || ((live || processing) && (activeReview?.error || activeReview?.warning))
  const idleTitle = state.reviews.length ? 'compactActions.nextMeeting' : 'compactActions.firstMeeting'
  const status = live ? t('recorder.live') : processing ? t('meeting.status.processing') : canStart(state) ? t('workspaceLabels.ready') : t('idle.setUpNotes')
  return <Popup compact storage={state.storagePath} saved="" onFolder={() => {}} footer={null}>
    <section className={'recorder-hero' + (live ? ' is-recording' : '')} aria-label={t('workspace.overview')}>
      <div className="hero-state"><span className={'status-label' + (error || state.error ? ' notes-error' : '')}>{'● '+status}</span><span>{state.autoStart ? t('workspace.autoOn') : t('workspaceLabels.manual')}</span></div>
      <h1 className="mini-title">{live || processing ? activeReview?.displayTitle || activeReview?.title || t('workspace.workspace') : state.preparedMeeting?.title || t(idleTitle)}</h1>
      {!live && !processing && state.preparedMeeting?.start && <time className="hero-caption" dateTime={state.preparedMeeting.start}>{t('recorder.scheduledAt', {time:startTime(state.preparedMeeting.start)})}</time>}
      {live && activeReview && <><span className="mini-timer">{elapsed(activeReview.started)}</span>
        <time dateTime={activeReview.started} className="hero-caption">{t('recorder.startedAt', {time:startTime(activeReview.started)})}</time></>}
      {live || canStart(state) ? <><button className={'recorder-control' + (live ? ' recording' : '')} disabled={busy} aria-label={busy ? t('common.pleaseWait') : live ? t('meeting.stop') : t('workspaceLabels.startMeeting')} onClick={() => void action(live ? '/api/stop' : '/api/start')}><RecorderIcon recording={live} /></button><span className="hero-caption" aria-hidden="true">{busy ? t('common.pleaseWait') : live ? t('recorder.stop') : t('workspaceLabels.startMeeting')}</span></>
        : <button className="primary" onClick={()=>configure()}>{t('common.openSettings')}</button>}
    </section>
    {!live && !processing && <><button className="recorder-prepare" aria-expanded={prepare} onClick={() => setPrepare(!prepare)}>{t('workspaceLabels.prepare')}</button></>}
    {live && <div className="recorder-quick-actions"><button onClick={() => setCheckAudio(true)}>{t('recorder.audio')}</button><button disabled={!activeReview} onClick={()=>activeReview && openProtocol(activeReview.id)}>{t('recorder.interim')}</button></div>}
    {issue && <p className="notice" role="alert">{issue}</p>}
    {!live && review?.ended && <section className="compact-meeting-actions" aria-label={t('compactActions.label')}>
      <div className="compact-meeting-title"><MeetingTitle key={review.id} review={review} refresh={refresh} /></div>
      <span className="compact-meeting-date"><time dateTime={review.started}>{new Date(review.started).toLocaleDateString(uiLocale(), {day:'2-digit',month:'2-digit',year:'numeric'})} · {startTime(review.started)}</time> · {meetingDuration(review)}</span>
      <div className="compact-action-row">
        <button onClick={()=>openProtocol(review.id)}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/></svg>{t('compactActions.minutes')}</button>
        <button disabled={!exportReady} onClick={() => oneNote.status === 'saved' ? void action(`/api/notes/${review.id}/onenote/open`) : setIntegration('onenote')}>{t(oneNote.status === 'saved' ? 'compactActions.openOneNote' : 'compactActions.oneNote')}</button>
      </div>
    </section>}
    {!live && <details className="mini-privacy"><summary>{t('workspace.beforeStart')}</summary><p>{t('workspace.audioStartHint')}</p></details>}

  </Popup>
}

export function MeetingNotes() {
  const [state, setState] = useState<NotesState | null>(null)
  const [screen, setScreen] = useState<Screen>('meeting')
  const [settingsEdits, setSettingsEdits] = useState<SettingsEdits>({})
  const historyList = useRef<HTMLElement>(null)
  const historyPosition = useRef<{id: string; top: number} | null>(null)
  const [search, setSearch] = useState('')
  const [openOnly,setOpenOnly]=useState(false)
  const [entry,setEntry]=useState<{id:string;page:'details'|'summary';action?:MeetingAction; fromRecorder:boolean}>()
  const [selected, setSelected] = useState<string | null>(null)
  const [compactChoice, setCompactChoice] = useState<boolean | null>(null)
  const [utility, setUtility] = useState<'help' | 'usage' | null>(null)
  const [message, setMessage] = useState('')
  const [connectionError, setConnectionError] = useState('')
  const sequence = useRef(-1)
  const mounted = useRef(true)
  useEffect(() => {
    if (state?.options.managed && !state.options.onboardingComplete) setSettingsEdits({})
  }, [state?.options.managed, state?.options.onboardingComplete])
  const fetching = useRef<Promise<void> | null>(null)
  const actionPending = useRef(false)
  const [actionBusy, setActionBusy] = useState(false)
  function refresh(): Promise<void> {
    if (fetching.current) return fetching.current.then(refresh)
    fetching.current = loadState().finally(() => { fetching.current = null })
    return fetching.current
  }
  async function loadState() {
    try {
      const data: NotesState = await request('/api/notes')
      if (!mounted.current) return
      setState(data)
      setConnectionError('')
      if ((data.uiRequest ?? 0) !== sequence.current) {
        sequence.current = data.uiRequest ?? 0
        // Opened by the app (tray, onboarding): settings then return to the current meeting.
        setScreen(data.uiView || 'meeting'); setSelected(null); setEntry(undefined); setReturnTo({ screen: 'meeting', selected: null })
      }
    } catch (e) { if (mounted.current) setConnectionError(errorText(e)) }
  }
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  useEffect(() => subscribeAppLanguage(rerender), [])
  useEffect(() => {
    mounted.current = true; void refresh()
    const timer = window.setInterval(() => { if (!fetching.current) void refresh() }, 1000)
    return () => { mounted.current = false; window.clearInterval(timer) }
  }, [])
  // Settings return to where they were opened from, including a meeting picked in the history.
  const [returnTo, setReturnTo] = useState<{ screen: Screen; selected: string | null }>({ screen: 'meeting', selected: null })
  const history = () => { setMessage(''); setScreen('history') }
  const [settingsStart, setSettingsStart] = useState<'home' | 'connections' | 'integrations'>('home')
  const configure = (start: 'home' | 'connections' | 'integrations' = 'home') => {
    if (screen === 'settings') {
      window.dispatchEvent(new CustomEvent('notes:settings-home', {detail: start}))
      return
    }
    setSettingsStart(start)
    setMessage('')
    setReturnTo({screen, selected})
    setScreen('settings')
  }
  const closeSettings = () => { setMessage(''); setScreen(returnTo.screen); setSelected(returnTo.selected) }
  // Set before children render, so every screen of this pass uses the saved app language.
  setAppLanguage(state?.options.uiLanguage)
  const currentId = state?.currentId || state?.reviews[0]?.id
  // Restored files can arrive in modification order after an older protocol was edited.
  const recorderReview = state?.active ? state.reviews.find(r => r.id === state.currentId) :
    state?.reviews.reduce<Review | undefined>((latest, r) => {
      if (!r.ended) return latest
      return !latest || Date.parse(r.started) > Date.parse(latest.started) ? r : latest
    }, undefined)
  const displayedId = selected || currentId
  const needsSetup = state?.options.managed === true && (!state.options.setupComplete || !state.options.onboardingComplete)
  const visibleScreen = needsSetup ? 'settings' : screen
  const compact = ((compactChoice ?? state?.compact ?? false) || (state?.compact === false && !state.reviews.length && canStart(state))) && visibleScreen === 'meeting' && !needsSetup
  async function chooseLayout(value: boolean) {
    const previous = compactChoice
    setCompactChoice(value); setMessage('')
    try { await post('/api/notes/layout', { compact: value }); await refresh() }
    catch (e) { setCompactChoice(previous); setMessage(errorText(e)) }
  }
  useLayoutEffect(() => {
    const list = historyList.current
    const position = historyPosition.current
    if (visibleScreen !== 'history' || utility || !list || !position) return
    const row = list.querySelector<HTMLButtonElement>(`[data-meeting-id="${CSS.escape(position.id)}"]`)
    const scroller = list.closest('.notes-scroll')
    if (scroller) scroller.scrollTop = position.top
    const target = row || list.querySelector<HTMLInputElement>('input[type=search]')
    target?.focus({preventScroll: true})
    historyPosition.current = null
  }, [visibleScreen, utility])
  const protocolVisible = visibleScreen === 'protocol' || (visibleScreen === 'meeting' && !compact && !!displayedId)
  const navigation = { refresh, openSettings: state && (visibleScreen !== 'settings' || utility) ? () => { setUtility(null); configure() } : null,
    overview: () => { window.dispatchEvent(new Event('notes:recorder-home')); setUtility(null); setScreen('meeting'); void chooseLayout(true) }, history: () => { setUtility(null); history() }, help: () => setUtility('help'), usage: () => setUtility('usage'),
    current: protocolVisible ? 'history' as const : visibleScreen, utility, hidden: !!utility }
  function openProtocol(id: string, page:'details'|'summary'='summary', action?:MeetingAction) {
    const scroller = historyList.current?.closest('.notes-scroll')
    if (scroller) historyPosition.current = {id, top: scroller.scrollTop}
    setEntry({id,page,action,fromRecorder: visibleScreen === 'meeting'})
    setUtility(null); setMessage(''); setSelected(id); setScreen('protocol')
  }
  const openTasks=(r:Review)=>r.draft?.tasks.filter(task=>task.included!==false&&!r.completedTaskIds?.includes(task.id)).length||0
  const historyReviews = state?.reviews.filter(r => (!openOnly||openTasks(r)>0) && (r.title + ' ' + (r.customer || '') + ' ' + new Date(r.started).toLocaleDateString(uiLocale())).toLocaleLowerCase().includes(search.toLocaleLowerCase())) || []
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

      {connectionError || message || state?.error ? <p className="notice" role="alert">{connectionError || message || state?.error}</p> : <p className="quiet">{state?.enabled && !missing && state.autoStart && !health && !state.autoStartSuppressed ? t('idle.hintReady') : state && canStart(state) ? t('idle.hintManual') : t('idle.hintNotReady')}</p>}
      {state && (!state.enabled || missing) ? <button className="primary" onClick={() => configure()}>{t('idle.setUpAccess')}</button>
        : state && <div className="notes-start-actions">
          {canStart(state) && <button className="primary" disabled={actionBusy} onClick={() => void action('/api/start')}>{actionBusy ? t('common.pleaseWait') : t('idle.startNow')}</button>}
          {!state.autoStart ? <button disabled={actionBusy} onClick={() => void action('/api/auto-start/on')}>{t('common.turnOnAutoStart')}</button>
            : health ? <button disabled={actionBusy} onClick={() => void action(managed ? '/api/notes/connect' : '/api/sign-in')}>{t('common.signInWithMicrosoft')}</button>
            : (state.autoStartSuppressed || state.error) ? <button onClick={() => configure()}>{t('common.openSettings')}</button> : null}
        </div>}
    </Popup>
  }
  if (needsSetup && state) return <Navigation.Provider value={navigation}>
    <ManagedSetup state={state} refresh={refresh} openRecorder={() => {
      setUtility(null); setCompactChoice(true); setScreen('meeting')
    }} />
  </Navigation.Provider>
  return <Navigation.Provider value={navigation}>
    {utility && <Popup storage={state?.storagePath || ''} saved="" onFolder={() => {}} footer={null}><div className="notes-utility"><UtilityPage kind={utility} close={() => setUtility(null)} usageAvailable={state?.usageEnabled === true} directEntra={state?.directEntra === true} connections={() => { setUtility(null); configure('connections') }} /></div></Popup>}
    <div className="notes-main-surface" hidden={!!utility}>
    {compact && state && <CompactRecorder visible={!utility} key={recorderReview?.id || 'empty'} state={state} review={recorderReview} error={connectionError || message} busy={actionBusy}
      action={action} openProtocol={openProtocol} configure={configure} refresh={refresh} />}
    {state?.reviews.map(review => <ReviewPanel key={review.id} review={review} state={state} entry={entry}
      visible={protocolVisible && !utility && review.id === displayedId} current={!selected} configure={configure} refresh={refresh} connectionError={connectionError}
      history={history} backToRecorder={entry?.fromRecorder && entry.id === review.id ? navigation.overview : undefined} />)}
    {!compact && visibleScreen === 'meeting' && !state?.reviews.some(r => r.id === displayedId) && idle()}
    {visibleScreen === 'settings' && state && <Settings edits={settingsEdits} setEdits={setSettingsEdits} visible={!utility} initialView={settingsStart} state={state} back={closeSettings} backTo={returnTo.screen} refresh={refresh} history={history} />}
    {(visibleScreen === 'history' || (visibleScreen === 'protocol' && !state?.reviews.some(r => r.id === displayedId))) && state && <Popup storage={state.storagePath} saved={t('history.savedNotes')} onFolder={() => void action('/api/notes/open-folder')} footer={null}>
      <section ref={historyList} className="meeting-history-page follow-history">
      <div className="follow-list-header"><h1>{t('workspace.meetings')}</h1><button className="action" onClick={()=>void action('/api/notes/open-folder')}>{t('common.openFolder')}</button></div>
      <input className="history-search" type="search" aria-label={t('history.search')} placeholder={t('history.searchPlaceholder')} value={search} onChange={e=>setSearch(e.target.value)}/>
      {!!state.reviews.length && <div className="follow-filters"><button aria-pressed={!openOnly} onClick={()=>setOpenOnly(false)}>{t('follow.all')}</button><button aria-pressed={openOnly} onClick={()=>setOpenOnly(true)}>{t('follow.withTasks')}</button></div>}
      {message && <p role="alert">{message}</p>}
      {!state.reviews.length && <section className="surface empty-state"><EmptyStateIcon/><h2>{t('emptyViews.meetings')}</h2><p>{t('emptyViews.meetingsHint')}</p></section>}
      {state.reviews.length >= 100 && <p>{t('history.last100')}</p>}
      {!!state.reviews.length && !historyReviews.length && <p>{t('history.noMatch')}</p>}
      {!!historyReviews.length && <div className="meeting-list follow-list">{historyReviews.map(r=><div className="history-row follow-row" key={r.id}>
        <button data-meeting-id={r.id} className="meeting-open follow-open" onClick={()=>openProtocol(r.id,'details')}><span><strong>{r.title}</strong><small>{[new Date(r.started).toLocaleDateString(uiLocale()),startTime(r.started),meetingDuration(r),r.customer].filter(Boolean).join(' · ')}</small><small className={r.storeError || r.error ? 'notes-error' : ''}>{[historyStatus(r), (r.error || r.phase === 'incomplete') && t('history.incomplete')].filter(Boolean).join(' · ')}</small></span><span className={'follow-pill'+(openTasks(r)?' warm':'')}>{openTasks(r)?t('follow.openCount',{count:openTasks(r)}):r.draft?.tasks.some(task=>task.included!==false)?t('follow.done'):t('follow.noTasks')}</span></button>
        <MeetingMenu label={t('follow.more')} meeting={r.title} more items={moreItems(!r.ended||r.busy||!!r.storeError)} choose={action=>openProtocol(r.id,'details',action)}/>
      </div>)}</div>}
      </section>
    </Popup>}
    </div>
  </Navigation.Provider>
}
