import { Button, Card, EmptyState, PageHeading, SettingsHeading } from './Controls'
import { WorkspacePage, SectionHeader, HeaderSearch } from './WorkspacePage'
import { MeetingHeader } from './MeetingHeader'
import { BriefingEditor, EditorList } from './BriefingEditor'
import { MeetingMenu, SavedPreparation, moreItems, type MeetingAction } from './MeetingFollowUp'
import { RecordingAudio, type CaptureStatus } from './RecordingAudio'
import { DasLogo } from './DasLogo'
import { DetailBack } from './DetailBack'
import { AtlasIcon } from './AtlasIcon'
import { detailRequest, MeetingPreparation, PlannerCalendar, planTime, type PlannedMeeting } from './MeetingPreparation'
import { ProtocolTasks } from './ProtocolTasks'
import { BriefSummary, ProtocolShortcut } from './ProtocolText'
import { RecorderIcon } from './RecorderIcon'
import { PreferencesHeader } from './PreferencesHeader'
import { NotesSettingsHome, recordingPreferences, recordingDuration, type ContextDraft, type SettingsEdits } from './NotesSettingsHome'
import { createContext, useContext, useEffect, useId, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from 'react'
import { LanguageSwitch } from './LanguageSwitch'
import { DocsDialog } from './DocsDialog'
import { UsageDialog } from './UsageDialog'
import { SettingsPanel } from './Settings'
import { NotesOneNote, type OneNoteState } from './NotesOneNote'
import { NotesCalendar, type CalendarContext, type CalendarCandidate } from './NotesCalendar'
import { meetingDuration } from './MeetingTimes'

import { type Draft, type Person, type Task } from './NotesTasks'
import { setAppLanguage, subscribeAppLanguage, t, uiLocale } from './i18n'
type Review = { completedTaskIds?: string[]; calendarEventId?:string; preparationMatch?:string; customer?: string; displayTitle?: string; language?: string; onenote?: OneNoteState; calendarContext?: CalendarContext | null; calendarSelected?: boolean; calendarAccessNeeded?: boolean; calendarNote?: string; calendarCandidates?: CalendarCandidate[]; peopleAccessNeeded?: boolean; people: Person[]; peopleNote: string; id: string; title: string; started: string; ended: string; status: string; error: string; warning: string;
  draft: Draft | null; tasksEditable?: boolean; busy: boolean; canSummarize: boolean; sourceCharacters: number; savedPath: string;
  documentName?: string; savedAt: string; storeError: string; documentNotice?: string; revision: number; phase: string; editable: boolean; autoRetry: boolean }
type Screen = 'meeting' | 'settings' | 'history' | 'protocol'
type SettingsStart = 'home' | 'connections' | 'integrations'
type SettingsOrigin = { screen: 'protocol'; id: string } | { screen: 'meeting' | 'audio' | 'usage' }
type NotesState = { plans?:PlannedMeeting[]; choosePreparation?:boolean; choiceCanCancel?:boolean; plannerError?:boolean; plannerDamaged?:boolean; starting?:boolean;
  preparedMeeting?: {title:string; start?:string} | null; capture?: CaptureStatus | null; compact?: boolean; usageEnabled?: boolean; directEntra?: boolean; health: string; autoStartSuppressed: boolean; storagePath: string; enabled: boolean;
  active: boolean; currentId: string | null; autoStart: boolean; alwaysOnTop: boolean; error: string; uiView: Screen; uiRequest: number;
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
        <button ref={pencil} className="title-pencil" aria-label={t('rename.action')} title={t('rename.action')}
          onClick={() => { setValue(review.title); setOriginal(review.title); setError(''); restoreFocus.current = true; setEditing(true) }}>
          <AtlasIcon name="pencil"/>
        </button>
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

function protocolFields(draft?: Draft | null) {
  return {keyPoints:draft?.keyPoints ?? '', summary:draft?.summary ?? '', decisions:draft?.decisions ?? '', openQuestions:draft?.openQuestions ?? ''}
}
type Edit = { operationId: string; addTask?: string; tasks?: Record<string, Partial<Task>>; people?: Person[]; text?: ReturnType<typeof protocolFields> }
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
  function addTask(title: string) {
    if (!latest.current || queue.current.length || latest.current.tasks.length >= 40) return
    queue.current.push({operationId:crypto.randomUUID(), addTask:title})
    void flush()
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
    const text = protocolFields(value)
    if (!same(protocolFields(previous), text)) patch.text = text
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
  return { draft, change, addTask, saving, error, savedAt, blocked: blocked.current, retry: () => { blocked.current = false; void flush() } }
}

// Provided by MeetingNotes to the always-visible navigation controls in every Popup.
const Navigation = createContext<{ refresh: () => Promise<void>; openSettings: (() => void) | null; overview?: () => void; history?: () => void; help?: () => void; usage?: () => void; current?: Screen; utility?: 'help' | 'usage' | null; hidden?: boolean }>({
  refresh: async () => {}, openSettings: null,
})

function SettingsButton() {
  const { openSettings, current, utility } = useContext(Navigation)
  if (!openSettings) return null
  if (current === 'settings' && !utility) return <button aria-current="page" onClick={openSettings}>{t('navigation.settings')}</button>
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
  const folder = storage.split(/[\\/]/).filter(Boolean).pop() || 'protocols'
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
      <div className="onenote-actions">{oneNote?.mode === 'onenote' ? oneNote.status === 'saved' && <Button onClick={onOneNote}>{t('common.openOneNote')}</Button> : <Button onClick={onFolder}>{t('common.openFolder')}</Button>}
        {onClose && <Button variant="primary" disabled={closeDisabled} onClick={onClose}>{t('common.closeMeetingWindow')}</Button>}</div>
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
function oneNoteMeeting(review: Review) {
  const date = new Date(review.started).toLocaleDateString(uiLocale(), {day:'2-digit',month:'2-digit',year:'numeric'})
  return {
    title: review.title,
    label: [date, startTime(review.started), meetingDuration(review)].filter(Boolean).join(' · '),
    tasks: review.draft?.tasks.filter(task=>task.included!==false).length || 0,
  }
}

function Spinner() { return <span className="notes-spinner" aria-hidden="true" /> }
// Copy progress markers; translated at render time, so a language switch mid-copy stays consistent.
const copying = '\u0000copying', copied = '\u0000copied'
function ReviewPanel({ review, visible, current, state, history, configure, refresh, connectionError, entry, backToRecorder }: {
  backToRecorder?: () => void
  entry?: {id:string; page:'details'|'summary'; action?:MeetingAction}; review: Review; visible: boolean; current: boolean; state: NotesState; history: () => void;
  configure: (start?: SettingsStart) => void; refresh: () => void; connectionError: string
}) {
  // Remains mounted across navigation. Stable task IDs preserve active editors.
  const edit = useDraft(review)
  const [tab, setTab] = useState<'details' | 'summary' | 'tasks'>('details')
  const [editing, setEditing] = useState(false), [confirmDelete,setConfirmDelete] = useState(false), [showOneNote, setShowOneNote] = useState(false)
  const [editPreparation,setEditPreparation] = useState(false)
  const [reviewingInvitation,setReviewingInvitation] = useState(false)
  const preparing=editPreparation || reviewingInvitation
  const preparationEvent=review.ended && review.calendarContext?.start && review.calendarContext.end
    ? review.calendarEventId : undefined
  useEffect(()=>{setEditPreparation(false);setReviewingInvitation(false)},[visible,review.id,preparationEvent])
  const [outlookOpen,setOutlookOpen] = useState(false)
  const page = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (visible) page.current?.scrollTo(0,0)
  }, [tab, visible, editing, confirmDelete])
  const [copyState, setCopyState] = useState(''), [copyError, setCopyError] = useState(false)
  const [message, setMessage] = useState(''), [actionBusy, setActionBusy] = useState(false)
  const [editTitle,setEditTitle]=useState(''), [expectedTitle,setExpectedTitle]=useState('')
  const [editText,setEditText]=useState(()=>protocolFields())
  const originalText=useRef(editText)
  function jumpToField(button: HTMLButtonElement, key: 'keyPoints'|'decisions'|'openQuestions') {
    const section = button.form?.querySelector<HTMLElement>('[data-editor-section="'+key+'"]')
    section?.scrollIntoView({block:'start'})
    section?.querySelector('textarea')?.focus({preventScroll:true})
  }
  function beginEdit() {
    setExpectedTitle(review.title);setEditTitle(review.title)
    originalText.current=protocolFields(edit.draft)
    setEditText(originalText.current)
    setEditing(true);setConfirmDelete(false);setMessage('')
  }
  useEffect(()=>{
    if(entry?.id!==review.id)return
    if (editing) {
      return
    }
    setEditPreparation(false);setReviewingInvitation(false);setOutlookOpen(false)
    setTab(entry.action==='edit'?'summary':entry.page);setConfirmDelete(entry.action==='delete');setShowOneNote(false);setMessage('')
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
  const count = d?.tasks.filter(task=>task.included!==false&&!review.completedTaskIds?.includes(task.id)).length || 0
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
    if(action==='preparation'){setTab('details');setEditPreparation(true)}
    if(action==='outlook'){setTab('details');setOutlookOpen(true)}
    if(action==='delete'){setConfirmDelete(true);setEditing(false)}
    if(action==='copy')void copyNotes()
    if(action==='onenote'){if(published)void openPublished();else setShowOneNote(true)}
  }
  async function openPublished(){await action('/api/notes/'+review.id+'/onenote/open')}
  const waiting=actionBusy||edit.saving||edit.blocked||!!saveError||!!connectionError
  const exportDisabled = (!live && !d) || review.busy || waiting
  const recording = {started:review.started, ended:review.ended, live, duration:meetingDuration(review)}
  const exportItems = [
    {action:'copy' as const,label:t('follow.copy'),unavailable:!d||waiting||copyState===copying?t('follow.unavailable'):undefined},
    {action:'onenote' as const,label:t(published ? 'common.openOneNote' : live ? 'oneNote.destination.titleChoose' : 'protocol.oneNote'),unavailable:exportDisabled?t('follow.unavailable'):undefined}
  ]
  const compactWarning = !complete && !live && !finalizing && !connectionError &&
    !review.autoRetry && !review.canSummarize && !message && (review.error || review.warning)
  const notices = <>
    {connectionError && <div className="notice" role="alert">{t('meeting.notices.connectionUnconfirmed')}</div>}
    {!!saveError && <div className="notice" role="alert"><strong>{t('common.notesNotSaved')}</strong><p>{saveError}</p>{edit.blocked && <Button onClick={edit.retry}>{t('common.retry')}</Button>}</div>}
    {review.preparationMatch && <div className="notice" role="status"><p>{t(live ? 'planning.matchLive' : 'planning.matchEnded')}</p>
      <Button disabled={actionBusy || review.busy} onClick={()=>void action('/api/notes/'+review.id+'/use-preparation')}>{t('planning.useMatch')}</Button></div>}
    {!saveError && review.documentNotice && <div className="notice" role="status"><p>{review.documentNotice}</p></div>}
    {(!compactWarning || message) && (review.error || review.warning || message) && <div className="notice" role="alert"><p>{message || review.error || review.warning}</p>
      {review.autoRetry ? <p>{t('meeting.notices.autoRetry')}</p> : review.canSummarize && <Button disabled={review.busy} onClick={() => void action(`/api/notes/${review.id}/summarize`)}>{t('common.retry')}</Button>}</div>}
    {current && state.error && <div className="notice" role="alert"><p>{state.error}</p><Button onClick={()=>configure()}>{t('common.openSettings')}</Button></div>}
    {current && state.health !== 'ok' && !connectionError && <div className="notice" role="alert"><p>{t('meeting.notices.teamsUnreachable')}</p>{state.health === 'auth' && <Button onClick={() => void action('/api/sign-in')}>{t('common.signInWithMicrosoft')}</Button>}</div>}
  </>
  if(showOneNote) return <Popup saved="" storage={state.storagePath} onFolder={()=>{}} footer={null}><NotesOneNote id={review.id} value={oneNote} complete={complete} ended={!!review.ended} savedLocally={!!review.savedPath&&!saveError} revision={review.revision} disabled={exportDisabled} refresh={refresh} storage={state.storagePath} onFolder={()=>void action('/api/notes/open-folder')} openOnMount presentation={{...oneNoteMeeting(review),change:history,backLabel:t('detail.backProtocol'),back:()=>setShowOneNote(false)}} /></Popup>
  return <Popup saved="" storage={state.storagePath} onFolder={() => void action('/api/notes/open-folder')} footer={null}>
    <WorkspacePage className="protocol-page briefing" scrollRef={page} header={!editing &&
      <MeetingHeader title={review.title} time={recording} customer={review.customer}
        backLabel={t(backToRecorder ? (live ? 'recorder.backRecording' : 'transcriptView.backRecorder') : 'settings.backToMeetings')}
        back={backToRecorder || history} disabled={preparing} actions={!confirmDelete && <>
            <MeetingMenu disabled={preparing} label={t('follow.export')} meeting={review.title} items={exportItems} choose={choose}/>
            <MeetingMenu disabled={preparing} label={t('follow.more')} meeting={review.title} more
              items={moreItems(!!live||!review.ended||review.busy||waiting,{hasEvent:!!review.calendarContext,busy:review.busy})} choose={choose}/>
        </>}>
        {!confirmDelete && <div className="local-tabs section-tabs" role="tablist" aria-label={t('protocol.title')}>
          <button role="tab" disabled={preparing} id={'details-tab-'+review.id} aria-controls={'details-'+review.id} aria-selected={tab==='details'} className={tab==='details'?'selected':''} onClick={()=>setTab('details')}>{t('follow.context')}</button>
          <button role="tab" disabled={preparing} id={`summary-tab-${review.id}`} aria-controls={`summary-${review.id}`} aria-selected={tab === 'summary'} className={tab === 'summary' ? 'selected' : ''} onClick={() => setTab('summary')}>{t('summary.title')}</button>
          <button role="tab" disabled={preparing} id={`tasks-tab-${review.id}`} aria-controls={`tasks-${review.id}`} aria-selected={tab === 'tasks'} className={tab === 'tasks' ? 'selected' : ''} onClick={() => setTab('tasks')}>{t('protocol.tasks') + ' '}<span className="count">{count}</span></button>
        </div>}
      </MeetingHeader>}>
      {compactWarning && <details className="protocol-warning"><summary>{title}</summary><p>{compactWarning}</p></details>}
      {!compactWarning && (live || finalizing || !complete) && <div className="notes-status"><span className={'status-label' + (statusError ? ' notes-error' : '')}><span className="status-dot" />{title}</span>
        {live && <><span className="notes-time">{elapsed(review.started)}</span><Button disabled={actionBusy} onClick={() => void action('/api/stop')}>{t('meeting.stop')}</Button></>}
      </div>}
      {notices}
      {(showOneNote || oneNote.error || oneNote.taskSync?.error || ['preparing','sending','uncertain'].includes(oneNote.status)) && <NotesOneNote id={review.id} value={oneNote} complete={complete} ended={!!review.ended} savedLocally={!!review.savedPath && !saveError} revision={review.revision} disabled={edit.saving || edit.blocked || !!saveError || !!connectionError} refresh={refresh}
        storage={state.storagePath} documentName={review.documentName} onFolder={() => void action('/api/notes/open-folder')} openOnMount={showOneNote && oneNote.mode === 'local'} />}
      {confirmDelete ? <Card role="group" aria-label={t('follow.delete')}><h2>{t('follow.delete')}?</h2><p>{t('follow.deleteHint')}</p>
        <div className="actions"><Button disabled={actionBusy} onClick={()=>setConfirmDelete(false)}>{t('common.cancel')}</Button><Button variant="danger" disabled={waiting} onClick={()=>void deleteMeeting()}>{t('follow.delete')}</Button></div>
      </Card> : editing ? <BriefingEditor className="follow-edit" icon="edit-document" inline
        title={t('follow.editMeeting')} error={message||saveError}
        shortcuts={d && <div className="editor-jumps">
          {(['keyPoints','decisions','openQuestions'] as const).map(key =>
            <button type="button" key={key} disabled={actionBusy} onClick={event=>jumpToField(event.currentTarget,key)}>
              {key==='keyPoints' ? t('briefing.keyPoints') : key==='decisions' ? t('follow.decisions') : t('editor.questions')}
            </button>)}
        </div>}
        cancel={()=>{setEditing(false);setMessage('')}} save={saveMeeting} busy={actionBusy}
        disabled={!editTitle.trim() || waiting || editText.decisions.length>8000 || editText.openQuestions.length>8000}>
        <label className="editor-field"><span className="editor-label">{t('rename.title')}</span>
          <textarea className="editor-title" data-initial rows={1} required maxLength={200} value={editTitle}
            onChange={e=>setEditTitle(e.target.value.replace(/[\r\n]+/g,' '))}/>
        </label>
        {d && <>
          <label className="editor-field" data-editor-section="keyPoints"><span className="editor-label">{t('briefing.keyPoints')}</span>
            <textarea disabled={!review.editable} rows={1} maxLength={2000} placeholder={t('editor.keyPoints')} value={editText.keyPoints}
              onChange={e=>setEditText({...editText,keyPoints:e.target.value})}/>
          </label>
          {(editText.decisions.trim() || editText.openQuestions.trim()) && <div className="editor-links">
            {editText.decisions.trim() && <ProtocolShortcut icon="check" label={t('follow.decisions')}
              onClick={event=>jumpToField(event.currentTarget,'decisions')} />}
            {editText.openQuestions.trim() && <ProtocolShortcut icon="question" label={t('editor.questions')}
              onClick={event=>jumpToField(event.currentTarget,'openQuestions')} />}
          </div>}
          <label className="editor-field"><span className="editor-label">{t('editor.discussion')}</span>
            <textarea disabled={!review.editable} rows={1} maxLength={64000} placeholder={t('editor.summary')} value={editText.summary}
              onChange={e=>setEditText({...editText,summary:e.target.value})}/>
          </label>
          {(['decisions','openQuestions'] as const).map(key=><EditorList key={key} kind={key} value={editText[key]}
            disabled={!review.editable} change={value=>setEditText({...editText,[key]:value})}/>)}
        </>}
      </BriefingEditor> : <>
      <section hidden={tab!=='details'} role="tabpanel" aria-labelledby={'details-tab-'+review.id} id={'details-'+review.id} className="protocol-details">

        {!preparing && <NotesCalendar compact meetingTitle={review.title} eventId={review.calendarEventId} key={review.id} id={review.id} selected={review.calendarSelected} context={review.calendarContext}
          recording={recording} detailsOpen={outlookOpen} setDetailsOpen={setOutlookOpen}
          candidates={review.calendarCandidates} accessNeeded={review.calendarAccessNeeded} note={review.calendarNote}
          locked={['preparing', 'sending', 'uncertain', 'saved'].includes(oneNote.status)} refresh={refresh} />}
        {tab==='details' && <SavedPreparation key={review.id+':'+preparationEvent} id={review.id}
          calendarId={preparationEvent} locked={review.busy} editing={editPreparation}
          setEditing={setEditPreparation} reviewing={setReviewingInvitation}/>}
      </section>
      <section className="protocol-summary" role="tabpanel" aria-labelledby={'summary-tab-'+review.id} id={'summary-'+review.id} hidden={tab !== 'summary'}>
        {d ? <BriefSummary draft={d} language={review.language}/> :
          <p className="quiet">{live ? t('summary.appearsAutomatically') : finalizing ? t('summary.noInterim') : t('summary.tasksKept')}</p>}
      </section>
      <section className="protocol-tasks" role="tabpanel" aria-labelledby={'tasks-tab-'+review.id} id={'tasks-'+review.id} hidden={tab !== 'tasks'}>
        {!d?.tasks.length && <p className="quiet">{live || finalizing ? t('meeting.tasks.noneYet') : t('meeting.tasks.noFollowUp')}</p>}
        {d && <ProtocolTasks meeting={{...recording,title:review.title}} addTask={edit.addTask} addingDisabled={waiting} peopleNote={review.peopleNote}
          refreshPeople={published ? undefined : () => void action('/api/notes/'+review.id+'/people-refresh')}
          connectPeople={review.peopleAccessNeeded && !published ? () => void action('/api/notes/'+review.id+'/people-connect') : undefined}
          completed={review.completedTaskIds||[]} onComplete={async (id,completed)=>{setActionBusy(true);setMessage('');try{await post('/api/notes/'+review.id+'/task-status',{id,completed});await refresh()}catch(e){setMessage(errorText(e))}finally{setActionBusy(false)}}} completionLocked={!review.ended||review.busy||waiting} draft={d} people={review.people || []} editable={review.tasksEditable ?? true} change={edit.change}/>}

      </section>
      </>}
      {(edit.saving||saveError)&&<p role="status">{saveLabel}</p>}
      {copyState && <p className={copyError ? 'notes-error' : 'copy-success'} role={copyError ? 'alert' : 'status'}>{copyState === copying ? t('meeting.copy.copying') : copyState === copied ? t('meeting.copy.copied') : copyState}</p>}
    </WorkspacePage>
  </Popup>
}

type SettingsProps = { setupNavigation?: ReactNode; edits: SettingsEdits; setEdits: React.Dispatch<React.SetStateAction<SettingsEdits>>; visible?: boolean; initialView?: SettingsStart; state: NotesState; back: () => void; backTo?: Screen | 'audio' | 'usage'; refresh: () => Promise<void>; history: () => void; onPinSaved: (value: boolean) => void }

// Always a list of the common languages. Community also offers "Other …" with a text field for
// any locale such as de-CH or it-IT; Managed keeps the fixed list.
function MeetingLanguageSelect({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const label = t('settings.meetingLanguage'), customLabel = t('settings.meetingLanguageCustom')
  const known = [['auto', t('settings.languages.auto')], ['de-DE', t('settings.languages.german')], ['en-US', t('settings.languages.english')], ['fr-FR', t('settings.languages.french')], ['es-ES','Español'], ['it-IT','Italiano']]
  const listed = known.some(([code]) => code === value)
  const [other, setOther] = useState(!listed)
  const custom = other || !listed
  return <>
    <label>{label}<select aria-label={label} value={custom ? 'other' : value}
      title={!custom && value === 'auto' ? t('settings.autoLanguages') : undefined}
      onChange={e => { if (e.target.value === 'other') setOther(true); else { setOther(false); onChange(e.target.value) } }}>
      {known.map(([code, name]) => <option key={code} value={code} title={code === 'auto' ? t('settings.autoLanguages') : undefined}>{name}</option>)}
      <option value="other">{t('settings.languages.other')}</option>
    </select><span className="quiet">{t('settings.meetingLanguageHint')}</span></label>
    {custom && <label>{customLabel}<input aria-label={customLabel} autoComplete="off" maxLength={100} value={value} onChange={e => onChange(e.target.value)} /></label>}
  </>
}

function historyStatus(review: Review) {
  if (review.storeError) return t('common.notSaved')
  if (review.onenote?.status === 'saved') return t('history.savedToOneNote')
  if (review.onenote?.mode === 'onenote') return t(review.onenote.error || review.onenote.status === 'uncertain' ? 'common.savedLocallyOneNoteUnconfirmed' : 'history.oneNotePending')
  return t(review.ended && review.phase === 'complete' ? 'history.savedOnPc' : 'history.preliminary')
}

function openTasks(review: Review) {
  return review.draft?.tasks.filter(task =>
    task.included !== false && !review.completedTaskIds?.includes(task.id)
  ).length || 0
}

function PlannedCard({plan,open,refresh}: {plan:PlannedMeeting;open:(edit:boolean)=>void;refresh:()=>Promise<void>}) {
  const [confirm,setConfirm]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const row=useRef<HTMLDivElement>(null)
  function cancel(){
    if (busy) return
    setConfirm(false);setError('')
    requestAnimationFrame(()=>row.current?.querySelector<HTMLButtonElement>('.dots')?.focus())
  }
  async function remove(){
    if (busy) return
    setBusy(true);setError('')
    try {
      await detailRequest('/api/notes/plans/'+plan.id+'/delete',{revision:plan.revision})
      await refresh()
    } catch(e){setError(errorText(e))}
    finally{setBusy(false)}
  }
  const start=new Date(plan.start)
  if(confirm)return <div ref={row} role="group" aria-label={t('planning.remove')} className="planned-delete plan-confirm"
    onKeyDown={e=>{if(e.key==='Escape')cancel()}}>
    <strong>{plan.title}</strong>
    <span>{planTime(plan)}</span>
    <span>{t(plan.local?'planning.removeLocal':'planning.confirmRemove')}</span>
    {error && <span role="alert" className="notes-error">{error}</span>}
    <Button compact autoFocus disabled={busy} onClick={cancel}>{t('common.cancel')}</Button>
    <Button compact variant="danger" disabled={busy} onClick={()=>void remove()}>{t('planning.remove')}</Button>
  </div>
  return <div ref={row} className="history-row follow-row planned-row">
    <button className="follow-open" type="button" data-meeting-id={plan.id} onClick={()=>open(false)}>
      <span className="follow-date" aria-hidden="true">{plan.start ? <>
        <b>{String(start.getDate()).padStart(2,'0')}</b>
        {start.toLocaleDateString(uiLocale(),{month:'short'}).replace(/\.$/,'')}</> : <AtlasIcon name="preparation"/>}</span>
      <span className="follow-copy">
        <strong>{plan.title}</strong>
        <span className="follow-meta">{plan.start ? <time dateTime={plan.start}>{planTime(plan,start.getFullYear()!==new Date().getFullYear())}</time> : t('planning.unscheduled')}
          <span className={'follow-pill'+(plan.change?' notes-error':'')}>{t(plan.change ? `planning.${plan.change}` : plan.past ? 'planning.past' : 'planning.prepared')}</span></span>
        <span>{plan.project || plan.organizer || (plan.local?t('planning.local'):'Outlook')}</span>
      </span>
    </button>
    <MeetingMenu label={t('follow.more')} meeting={plan.title} more
      items={[{action:'preparation',label:t('follow.editPreparation')},{action:'delete',label:t('planning.remove')}]}
      choose={action=>action==='delete'?setConfirm(true):open(true)}/>
  </div>
}

function MeetingCard({ review, open }: { review: Review; open: (action?: MeetingAction) => void }) {
  const started = new Date(review.started)
  const dated = Number.isFinite(started.getTime())
  const year = dated && started.getFullYear() !== new Date().getFullYear() ? started.getFullYear() : null
  const count = openTasks(review)
  const hasTasks = review.draft?.tasks.some(task => task.included !== false)
  const incomplete = !!review.error || review.phase === 'incomplete'
  const warning = incomplete || review.storeError || review.onenote?.status === 'uncertain' || review.onenote?.error
  return <div className="history-row follow-row">
    <button type="button" data-meeting-id={review.id} className="follow-open" onClick={() => open()}>
      <span className="follow-date" aria-hidden="true">
        <b>{dated ? String(started.getDate()).padStart(2, '0') : '—'}</b>
        {dated && started.toLocaleDateString(uiLocale(), {month:'short'}).replace(/\.$/, '')}
      </span>
      <span className="follow-copy">
        <strong>{review.title}</strong>
        <span className="follow-meta">
          {dated && <time dateTime={review.started}>
            <span className="sr-only">{started.toLocaleDateString(uiLocale())} </span>
            {year && <span aria-hidden="true">{year} · </span>}
            {[startTime(review.started), meetingDuration(review)].filter(Boolean).join(' · ')}
          </time>}
          {count > 0 ? <span className="follow-pill">{t('follow.openCount', {count})}</span>
            : <span className="follow-clear">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 4 4 10-10"/></svg>
              {t(hasTasks ? 'follow.done' : 'follow.noTasks')}
            </span>}
        </span>
        {review.customer && <span>{review.customer}</span>}
        <span className={'follow-storage' + (warning ? ' notes-error' : '')}>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {warning ? <><circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 4h.01"/></> :
              review.onenote?.status === 'saved' ? <><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 3v18m4-13h4m-4 4h4"/></> :
              <><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 17v4M8 21h8"/></>}
          </svg>
          {[historyStatus(review), incomplete && t('history.incomplete')].filter(Boolean).join(' · ')}
        </span>
      </span>
    </button>
    <MeetingMenu label={t('follow.more')} meeting={review.title} more
      items={moreItems(!review.ended || review.busy || !!review.storeError)} choose={open} />
  </div>
}

function backLabel(screen: NonNullable<SettingsProps['backTo']>) {
  return t(({ audio: 'detail.backAudio', usage: 'detail.backUsage', history: 'settings.backToMeetings', protocol: 'detail.backProtocol',
    settings: 'denseSettings.backSettings', meeting: 'transcriptView.backRecorder' })[screen])
}

function Settings(props: SettingsProps) {
  const [azure, setAzure] = useState(false)
  useEffect(() => {
    const home = () => setAzure(false)
    window.addEventListener('notes:settings-home', home)
    return () => window.removeEventListener('notes:settings-home', home)
  }, [])
  if (azure && !props.state.options.managed) return <CommunitySettings {...props} backTo="settings" back={() => setAzure(false)} />
  const reviews = props.setupNavigation ? [] : props.state.reviews
  const recent = reviews.find(r=>r.id===props.state.currentId) || reviews[0]
  if (props.setupNavigation || props.state.options.onboardingComplete === true || (props.state.options.managed !== true && props.state.options.hasSpeechKey && props.state.options.hasChatKey)) return <Popup settings setupNavigation={props.setupNavigation} storage={props.state.storagePath} saved="" onFolder={()=>{}} footer={null}>
    <NotesSettingsHome onSetup={props.setupNavigation ? props.back : undefined} edits={props.edits} setEdits={props.setEdits} openAzure={() => setAzure(true)} initialView={props.initialView} options={props.state.options} enabled={props.state.enabled} active={props.state.active} autoStart={props.state.autoStart}
      alwaysOnTop={props.state.alwaysOnTop} onPinSaved={props.onPinSaved}
      refresh={props.refresh} back={props.back} backLabel={props.backTo && backLabel(props.backTo)}
      context={(header, locked, draft, remember) => <CompanyContext header={header} locked={locked} draft={draft} remember={remember} />}
      storage={props.state.storagePath} capture={props.state.capture} captureError={props.state.error}
      destination={recent?.onenote?.mode === 'onenote' ? recent.onenote.target?.sectionName : undefined}
      oneNote={(back, label) => recent ? <NotesOneNote key={recent.id} presentation={{...oneNoteMeeting(recent), change:props.history, back, backLabel:label}}
        id={recent.id} value={recent.onenote || {mode:'local',status:'ready'}} complete={recent.phase==='complete'} ended={!!recent.ended}
        savedLocally={!!recent.savedPath&&!recent.storeError} revision={recent.revision} disabled={recent.busy||!!recent.storeError||(!recent.draft && !!recent.ended)}
        refresh={props.refresh} storage={props.state.storagePath} onFolder={()=>void post('/api/notes/open-folder')} openOnMount={!recent.ended || !!recent.draft} />
        : <WorkspacePage className="preferences onenote-page" header={<PreferencesHeader title={t('exportUI.oneNoteTitle')} back={back} backLabel={label}/>}>
          <EmptyState title={t('emptyViews.meetings')} description={t('emptyViews.meetingsHint')}>
            <Button variant="primary" onClick={props.history}>{t('emptyViews.chooseMeeting')}</Button>
          </EmptyState>
        </WorkspacePage>} />
  </Popup>
  return <CommunitySettings {...props} />
}

// Business dictionary (speech recognition and spelling) and company background for the notes.
// Saved on its own with the user settings; also editable during a meeting (applies to the next
// meeting for recognition, to the next summary for the notes).
function CompanyContext({header, locked, draft, remember}: {
  header?: (save:()=>void,busy:boolean,disabled:boolean)=>ReactNode; locked?:boolean
  draft?:ContextDraft; remember?:(draft?:ContextDraft)=>void
}) {
  const [editing,setEditing] = useState(draft?.editing)
  const [changed,setChanged] = useState(draft?.changed ?? false)
  const [terms, setTerms] = useState<string[]>(draft?.terms ?? []), [context, setContext] = useState(draft?.context ?? '')
  const [pending, setPending] = useState(draft?.pending ?? '')
  const input = useRef<HTMLTextAreaElement>(null)
  const [loaded, setLoaded] = useState(!!draft), [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(''), [failed, setFailed] = useState(false)
  const disabled = !loaded || busy || !!locked
  const newTerms = pending.split(/\r?\n/).map(term => term.trim().replace(/\s+/g, ' ')).filter(Boolean)
  const combined = editing == null ? [...terms, ...newTerms]
    : [...terms.slice(0,editing), ...newTerms, ...terms.slice(editing+1)]
  function cancelEdit() {
    setEditing(undefined)
    setPending('')
    report()
  }
  function move(delta:number) {
    if (editing == null) return
    const next = [...terms]
    next.splice(editing+delta,0,...next.splice(editing,1))
    setTerms(next)
    setChanged(true)
    setEditing(editing+delta)
  }
  const count = new Set(combined.map(term => term.toLowerCase())).size
  function report(error?: unknown) {
    setFailed(!!error)
    setMessage(error ? errorText(error) : '')
  }
  async function load() {
    const data = await request('/api/settings')
    const dictionary = data.values?.STT_DICTIONARY
    setEditing(undefined)
    setChanged(false)
    setTerms(Array.isArray(dictionary) ? dictionary : [])
    setPending('')
    setContext(String(data.values?.COMPANY_CONTEXT ?? ''))
    setLoaded(true)
  }
  useEffect(() => { if (!draft) void load().catch(report) }, [])
  useEffect(() => {
    if (loaded) remember?.(changed || pending.length || editing != null
      ? {terms, context, pending, editing, changed} : undefined)
  }, [loaded, terms, context, pending, editing, changed, remember])
  function valid() {
    if (editing != null && !newTerms.length) {
      report(new Error(t('workflow.termRequired')))
      return false
    }
    const invalid = newTerms.find(term => Array.from(term).length > 80 || /[,=<>]/.test(term))
    if (invalid || count > 100) {
      report(new Error(invalid ? t('detail.invalidTerm', {term:invalid}) : t('detail.tooManyTerms')))
      input.current?.focus()
      return false
    }
    return true
  }
  function add() {
    if (!valid()) return
    report()
    const seen = new Set<string>()
    setTerms(combined.filter(term => {
      const key = term.toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    }))
    cancelEdit()
    setChanged(true)
    input.current?.focus()
  }
  async function save() {
    if (!valid()) return
    setBusy(true)
    report()
    try {
      await post('/api/settings', {values:{STT_DICTIONARY: combined, COMPANY_CONTEXT: context}})
      await load()
      setMessage(t('settings.context.saved'))
    } catch (e) { report(e) }
    finally { setBusy(false) }
  }
  const title = t('detail.contextTitle')
  return <WorkspacePage className="preferences pref-context workflow" header={header
    ? header(save,busy,disabled || (!changed && !pending.trim()))
    : <SettingsHeading title={title}>
        <Button variant="primary" disabled={disabled} onClick={save}>{t('settings.context.save')}</Button>
      </SettingsHeading>}>
    {message && <div className={failed ? 'notes-error' : 'copy-success'} role={failed ? 'alert' : 'status'}>
      {message}
      {!loaded && failed && <Button onClick={() => { report(); void load().catch(report) }}>{t('common.retry')}</Button>}
    </div>}
    <section className="pref-box" data-key="STT_DICTIONARY">
      <SettingsHeading title={t('settings.context.dictionary')} icon={<AtlasIcon name="tags" />}>
        <small aria-live="polite">{count} / 100</small>
      </SettingsHeading>
      {terms.length > 0 && <ul className="pref-tags">
        {terms.map((term, index) => <li key={term}>
          <button type="button" disabled={disabled || (editing == null ? !!pending.trim() : pending !== terms[editing])} aria-pressed={editing===index}
            aria-label={t('workflow.edit',{term})} onClick={()=>{
              setEditing(index); setPending(term); report(); input.current?.focus()
            }}><span>{term}</span></button>
          <button type="button" disabled={disabled || editing != null} aria-label={t('editor.remove', {item:term})}
            onClick={() => {
              setChanged(true)
              setTerms(terms.filter((_, i) => i !== index))
              report()
              input.current?.focus()
            }}><AtlasIcon name="cross" /></button>
        </li>)}
      </ul>}
      <div className="pref-add">
        <textarea value={pending} ref={input} rows={Math.min(4, pending.split('\n').length)}
          disabled={disabled} placeholder={t('detail.termPlaceholder')} aria-label={t('denseSettings.addTerm')}
          aria-describedby="pref-term-tip" title={t('detail.termPerLine')}
          onKeyDown={e => {
            if (e.key === 'Escape' && editing != null) { e.stopPropagation(); cancelEdit() }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              add()
            }
          }}
          onChange={e => { setPending(e.target.value); report() }} />
        <Button disabled={disabled || !pending.trim()} onClick={add}>
          {editing == null ? <><AtlasIcon name="add"/>{t('advancedText.add')}</> : t('workflow.update')}
        </Button>
      </div>
      {editing != null && <div className="service-actions">
        <Button disabled={disabled || editing===0} onClick={()=>move(-1)}>{t('workflow.left')}</Button>
        <Button disabled={disabled || editing===terms.length-1} onClick={()=>move(1)}>{t('workflow.right')}</Button>
        <Button disabled={disabled} onClick={cancelEdit}>{t('common.cancel')}</Button>
      </div>}
      <small id="pref-term-tip">{t('detail.termLimits')}</small>
    </section>
    <section className="pref-box pref-background" data-key="COMPANY_CONTEXT">
      <label className="pref-section-title" htmlFor="pref-company"><AtlasIcon name="notebook"/>{t('detail.companyBackground')}
        <small>{context.length.toLocaleString(uiLocale())} / {(4000).toLocaleString(uiLocale())}</small>
      </label>
      <textarea id="pref-company" rows={3} maxLength={4000} value={context} disabled={disabled}
        aria-describedby="pref-company-hint" onChange={e => { setChanged(true); setContext(e.target.value); report() }} />
      <small id="pref-company-hint">{t('detail.contextLimit')}</small>
    </section>
    <div className="pref-info"><AtlasIcon name="info" /><span>{t('detail.contextTiming')}</span></div>
  </WorkspacePage>
}

type SetupPage = 'setup' | 'settings' | 'help'

function ManagedSetup({ state, refresh, openRecorder, onPinSaved }: Pick<SettingsProps,'state'|'refresh'|'onPinSaved'> & { openRecorder: () => void }) {
  const [page, setPage] = useState<SetupPage>('setup')
  const [helpTopic, setHelpTopic] = useState('')
  const helpButton = useRef<HTMLButtonElement>(null)
  const signedIn = state.options.setupComplete === true
  const [edits, setEdits] = useState<SettingsEdits>({})
  const {automatic, ...recording} = recordingPreferences(state.options, state.autoStart, edits)
  const [error, setError] = useState('')
  const [pending, setPending] = useState<'signin' | 'save' | null>(null)
  const busy = pending !== null || state.options.setupBusy === true
  async function signIn() {
    setPending('signin'); setError('')
    try { await post('/api/notes/connect'); await refresh() }
    catch (e) { setError(errorText(e)); refresh() }
    finally { setPending(null) }
  }
  async function finish() {
    setPending('save'); setError('')
    try {
      if (!state.active && edits.duration !== undefined)
        await post('/api/settings', {values:{MAX_RECORDING_MINUTES:recordingDuration(edits.duration)}})
      await post(state.active ? '/api/notes/close' : '/api/notes/finish-setup',
        state.active ? {} : { enabled: state.enabled, autoStart: automatic, ...recording })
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
      disabled={busy} onClick={() => {
        if (value === 'settings' && page === 'settings')
          window.dispatchEvent(new CustomEvent('notes:settings-home', {detail:'home'}))
        setPage(value)
      }}>{name}</button>)
  const toSetup = () => setPage('setup')
  if (page === 'settings') return <Settings state={state} setupNavigation={navigation} edits={edits} setEdits={setEdits}
    back={toSetup} history={toSetup} refresh={refresh} onPinSaved={onPinSaved} />
  return <Popup settings setupNavigation={navigation} storage={state.storagePath} saved="" onFolder={() => {}} footer={null}>
    {page === 'help' && <DocsDialog initialTopic={helpTopic} />}
    {page === 'setup' && <div className="managed-setup">
      <section className="setup-card" aria-labelledby="setup-title">
        <div className="setup-brand"><DasLogo /><span>DAS Meeting Assistant</span></div>
        <div className="setup-card-body">
          {signedIn && <span className="setup-account"><span aria-hidden="true">✓</span> {t('setup.accountConnected')}</span>}
          <h1 id="setup-title">{t(signedIn ? 'setup.readyTitle' : 'detail.signinTitle')}</h1>
          <p>{signedIn ? t(state.active ? 'setup.meetingInProgress' : automatic ? 'setup.autoSummary' : 'setup.manualSummary') : t('setup.signInHelp')}</p>
          {error && <p className="setup-feedback" role="alert">{error}</p>}
          <Button variant="primary" className="setup-primary" disabled={busy} onClick={() => void (signedIn ? finish() : signIn())}>
            {busy && <Spinner />}{t(busy ? 'common.pleaseWait' : signedIn ? (state.active ? 'common.close' : 'common.done') : 'detail.signinAction')}
          </Button>
          {busy && !signedIn && <p className="setup-note" role="status">{t('setup.checking')}</p>}
          {signedIn && !state.active && <p className="setup-note">{t('setup.recorderHint')}</p>}
        </div>
      </section>
      {!signedIn && <Button variant="text" className="setup-alternative" onClick={() => {
        setHelpTopic('own-azure'); setPage('help'); helpButton.current?.focus()
      }}>{t('detail.ownAzure')}</Button>}
    </div>}
  </Popup>
}

function IntegrationSettings() {
  const [open, setOpen] = useState(false)
  return open ? <div className="integration-settings"><SettingsPanel onClose={() => setOpen(false)} /></div> : <button className="integration-launch" onClick={() => setOpen(true)}><span><strong>{t('settingsDesign.integrations')}</strong><small>{t('settingsDesign.integrationsHint')}</small></span><span aria-hidden="true">↗</span></button>
}

function CommunitySettings({ state, back, backTo, refresh }: SettingsProps) {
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
    {backTo && <DetailBack label={backLabel(backTo)} onBack={back} disabled={busy} />}
    <div className="workspace-detail community-setup">
      <PageHeading title={t('azureSetup.title')} />
    {(message || state.options.credentialError) && <p className="notice" role="alert">{message || state.options.credentialError}</p>}
    {state.active && <p className="notice">{t('settings.changeAfterMeeting')}</p>}
      <Card>
        <div className="form-grid">
      {(['region', 'speechKey', 'endpoint', 'model', 'chatKey'] as const).map(key => <label key={key} className={key === 'endpoint' ? 'full' : undefined}>{{region:t('settings.speechRegion'),speechKey:t('settings.speechKey'),endpoint:t('settings.textModelEndpoint'),model:t('settings.deployment'),chatKey:t('settings.textModelKey')}[key]}
        <input disabled={state.active || busy} type={key.endsWith('Key') ? 'password' : 'text'} autoComplete="off" value={form[key]} maxLength={2048}
          placeholder={key.endsWith('Key') && state.options[key === 'speechKey' ? 'hasSpeechKey' : 'hasChatKey'] ? state.options[key + 'Saved'] ? t('settings.keySavedEncrypted') : t('settings.keyLoadedForSession') : key === 'endpoint' ? 'https://example.openai.azure.com' : t(`azureSetup.placeholder.${key}`)}
          onChange={e => setForm({ ...form, [key]: e.target.value })} />
      </label>)}
        </div>
        <p className="fine">{t('azureSetup.keyHint')}</p>
        <Button variant="primary" disabled={busy || state.active} onClick={()=>configure()}>{t('rename.save')}</Button>
      </Card>
      <details className="surface"><summary>{t('navigation.settings')}</summary>
    <Button disabled={busy} onClick={() => post(`/api/auto-start/${state.autoStart ? 'off' : 'on'}`).then(refresh).catch(e => setMessage(errorText(e)))}>{state.autoStart ? t('settings.turnOffAutoStart') : t('common.turnOnAutoStart')}</Button>
    <fieldset disabled={state.active || busy}>
      <label className="checkbox"><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />{t('settings.notesInsteadOfRecording')}</label>
      {(['mic', 'loopback'] as const).map(source => <label key={source}>{source === 'mic' ? t('settings.microphone') : t('settings.teamsPlayback')}
        <select value={form[source]} onChange={e => setForm({ ...form, [source]: e.target.value })}><option value="">{t('settings.windowsDefaultDevice')}</option>
          {devices.filter(d => d.loopback === (source === 'loopback')).map((d, i) => <option value={d.name} key={i}>{d.name}</option>)}
        </select></label>)}
      <Button onClick={load}>{t('settings.reloadDevices')}</Button>
      <MeetingLanguageSelect value={form.language} onChange={language => setForm({ ...form, language })} />
      {<div className="notes-more">{(['speechKey', 'chatKey'] as const).map(key => state.options[key === 'speechKey' ? 'hasSpeechKey' : 'hasChatKey'] && <Button key={key} onClick={async () => {
        setBusy(true)
        try { await post('/api/notes/credentials/remove', { key }); setForm(f => ({ ...f, [key]: '' })); refresh(); setMessage(t('settings.keyRemoved')) }
        catch (e) { setMessage(errorText(e)) } finally { setBusy(false) }
      }}>{key === 'speechKey' ? t('settings.removeSpeechKey') : t('settings.removeTextModelKey')}</Button>)}</div>}
    </fieldset>
    <CompanyContext />
    <IntegrationSettings />
      </details>
    </div>
  </Popup>
}

function UtilityPage({ kind, close, usageAvailable, directEntra, connections }: { kind: 'help' | 'usage'; close: () => void; usageAvailable: boolean; directEntra: boolean; connections: () => void }) {
  return kind === 'help' ? <DocsDialog /> : <div className="notes-utility"><UsageDialog onClose={close} available={usageAvailable} directEntra={directEntra} onConnections={connections} embedded /></div>
}

function CaptureReminder({ playback }: { playback: boolean }) {
  const hint = useId()
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    if (!visible) return
    const dismiss = (event: KeyboardEvent) => { if (event.key === 'Escape') setVisible(false) }
    document.addEventListener('keydown', dismiss)
    return () => document.removeEventListener('keydown', dismiss)
  }, [visible])
  return <div className="mini-privacy" onMouseLeave={() => setVisible(false)}>
    {t('workspace.beforeStart')}
    <button type="button" aria-label={t('workspace.audioInfo')} aria-describedby={hint}
      onMouseEnter={() => setVisible(true)}
      onFocus={() => setVisible(true)} onBlur={() => setVisible(false)}
      onClick={() => setVisible(true)}>
      <AtlasIcon name="info" />
    </button>
    <span role="tooltip" id={hint} hidden={!visible}>
      {t(playback ? 'workspace.audioStartHint' : 'workspace.microphoneStartHint')}
    </span>
  </div>
}

function CompactRecorder({ state, review, error, busy, action, openProtocol, openAudio, configure, refresh, added, startPlan }: {
  added:(keys:string[])=>void; startPlan:(plan:PlannedMeeting)=>Promise<void>
  openAudio: () => void
  state: NotesState; review?: Review; error: string; busy: boolean;
  action: (url: string, body?: unknown) => Promise<void>; openProtocol: (id: string) => void; configure: (start?: SettingsStart) => void; refresh: () => Promise<void>
}) {
  const [integration, setIntegration] = useState<'onenote' | null>(null)
  const [prepare, setPrepare] = useState(false)
  useEffect(()=>{const home=()=>{setPrepare(false);setIntegration(null)};const prep=()=>setPrepare(true);window.addEventListener('notes:recorder-home',home);window.addEventListener('notes:prepare',prep);return()=>{window.removeEventListener('notes:recorder-home',home);window.removeEventListener('notes:prepare',prep)}},[])
  const live = state.active, activeReview = state.reviews.find(r => r.id === state.currentId), processing = !live && !!activeReview?.busy
  useEffect(()=>{if (live || state.choosePreparation) {setPrepare(false);setIntegration(null)}},[live,state.choosePreparation])
  const exportReady = !!review?.ended && !!review.draft && !review.busy && !review.storeError && !error
  const oneNote = review?.onenote || {mode: 'local', status: 'ready'} as OneNoteState
  const closeIntegration = () => setIntegration(null)
  if (integration && review) return <Popup saved="" storage={state.storagePath} onFolder={()=>{}} footer={null}>
    <NotesOneNote presentation={{...oneNoteMeeting(review),backLabel:t('transcriptView.backRecorder'),back:closeIntegration}} key={review.id} id={review.id} value={oneNote} complete={review.phase === 'complete' && !review.busy} ended={!!review.ended} savedLocally={!!review.savedPath && !review.storeError} revision={review.revision} disabled={!exportReady} refresh={refresh} storage={state.storagePath} onFolder={() => void action('/api/notes/open-folder')} openOnMount={oneNote.mode === 'local' && exportReady} />
  </Popup>
  if (prepare) return <Popup saved="" storage={state.storagePath} onFolder={() => {}} footer={null}><MeetingPreparation id="new" backLabel={t('transcriptView.backRecorder')} added={added} refresh={refresh} back={() => setPrepare(false)} /></Popup>
  const issue = error || state.error || review?.storeError || ((live || processing) && (activeReview?.error || activeReview?.warning))
  const nearby = state.plans?.filter(plan=>plan.nearby) || []
  const choices = [...nearby, ...(state.plans?.filter(plan=>plan.next) || [])]
  if (!live && !processing && state.choosePreparation) return <Popup compact storage={state.storagePath} saved="" onFolder={()=>{}} footer={null}>
    <section className="plan-picker">
      <h1>{t('planning.choose')}</h1>
      <p>{t(state.plannerError?'planning.unavailable':state.plannerDamaged?'planning.damagedStart':'planning.waiting')}</p>
      {choices.map(plan=><Button key={plan.id} disabled={busy || state.starting} onClick={()=>void startPlan(plan)}>
        <AtlasIcon name="mic"/><span>{plan.title}<small>{plan.start ? planTime(plan) : t('planning.nextSaved')}</small></span></Button>)}
      <Button disabled={busy || state.starting} onClick={()=>void action('/api/start', {unscheduled:true})}><span>{t('planning.spontaneous')}</span></Button>
      {state.choiceCanCancel && <Button variant="text" disabled={busy || state.starting}
        onClick={()=>void action('/api/notes/cancel-start')}>{t('common.cancel')}</Button>}
      {issue && <p className="notice" role="alert">{issue}</p>}
    </section>
  </Popup>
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
        : <Button variant="primary" onClick={()=>configure()}>{t('common.openSettings')}</Button>}
    </section>
    {!live && !processing && <><button className="recorder-prepare" aria-expanded={prepare} onClick={() => setPrepare(!prepare)}>{t('workspaceLabels.prepare')}</button></>}
    {!live && !processing && nearby.map(p=><button key={p.id} className="recorder-prepare"
      onClick={()=>added([p.id])}><AtlasIcon name="calendar"/> {planTime(p,false)} · {p.title}</button>)}
    {live && <div className="recorder-quick-actions"><Button onClick={openAudio}>{t('recorder.audio')}</Button><Button disabled={!activeReview} onClick={()=>activeReview && openProtocol(activeReview.id)}>{t('recorder.interim')}</Button></div>}
    {issue && <p className="notice" role="alert">{issue}</p>}
    {!live && review?.ended && <section className="compact-meeting-actions" aria-label={t('compactActions.label')}>
      <div className="compact-meeting-title"><MeetingTitle key={review.id} review={review} refresh={refresh} /></div>
      <span className="compact-meeting-date"><time dateTime={review.started}>{new Date(review.started).toLocaleDateString(uiLocale(), {day:'2-digit',month:'2-digit',year:'numeric'})} · {startTime(review.started)}</time> · {meetingDuration(review)}</span>
      <div className="compact-action-row">
        <Button compact onClick={()=>openProtocol(review.id)}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/></svg>{t('compactActions.minutes')}</Button>
        <Button compact disabled={!exportReady} onClick={() => oneNote.status === 'saved' ? void action(`/api/notes/${review.id}/onenote/open`) : setIntegration('onenote')}>{t(oneNote.status === 'saved' ? 'compactActions.openOneNote' : 'compactActions.oneNote')}</Button>
      </div>
    </section>}
    {!live && <CaptureReminder playback={state.options.captureLoopback !== 'false'} />}

  </Popup>
}

export function MeetingNotes() {
  const [state, setState] = useState<NotesState | null>(null)
  const [screen, setScreen] = useState<Screen>('meeting')
  // Keep diagnostics across a Settings visit only for the same live recording.
  const [audioFor, setAudioFor] = useState<string | null>()
  const audioOpen = audioFor !== undefined && state?.active && audioFor === state.currentId
  const [settingsEdits, setSettingsEdits] = useState<SettingsEdits>({})
  const [planEditor,setPlanEditor]=useState<{id:string; edit?:boolean}|null>(null)
  const [listKind,setListKind]=useState<'all'|'prepared'|'recorded'>('all')
  const historyList = useRef<HTMLDivElement>(null)
  const historyPosition = useRef<{id: string; top: number} | null>(null)
  const [search, setSearch] = useState('')
  useLayoutEffect(() => { historyList.current?.scrollTo(0,0) }, [search, listKind])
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
  // A poll started before the pin was saved may still carry the previous value.
  const pinRevision = useRef(0)
  function onPinSaved(alwaysOnTop: boolean) {
    pinRevision.current++
    setState(current => current && {...current, alwaysOnTop})
  }
  const actionPending = useRef(false)
  const [actionBusy, setActionBusy] = useState(false)
  function refresh(): Promise<void> {
    if (fetching.current) return fetching.current.then(refresh)
    fetching.current = loadState().finally(() => { fetching.current = null })
    return fetching.current
  }
  async function loadState() {
    try {
      const revision = pinRevision.current
      const data: NotesState = await request('/api/notes')
      if (!mounted.current) return
      const stalePin = revision !== pinRevision.current
      setState(current => stalePin && current ? {...data, alwaysOnTop:current.alwaysOnTop} : data)
      setConnectionError('')
      if ((data.uiRequest ?? 0) !== sequence.current) {
        setAudioFor(undefined)
        setPlanEditor(null)
        if (data.choosePreparation) {setCompactChoice(true);setUtility(null)}
        setSettingsStart('home')
        sequence.current = data.uiRequest ?? 0
        setScreen(data.uiView || 'meeting'); setSelected(null); setEntry(undefined); setReturnTo(null)
        if (data.uiView === 'settings') {
          setUtility(null)
          window.dispatchEvent(new CustomEvent('notes:settings-home', {detail:'home'}))
        }
      } else {
        setAudioFor(id => data.active && id === data.currentId ? id : undefined)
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
  // Only an in-page shortcut supplies a return destination. The tab always opens Settings at its root.
  const [returnTo, setReturnTo] = useState<SettingsOrigin | null>(null)
  const [settingsStart, setSettingsStart] = useState<SettingsStart>('home')
  const history = () => { setAudioFor(undefined); setPlanEditor(null); setMessage(''); setScreen('history') }
  function openSettings(start: SettingsStart, origin: SettingsOrigin | null) {
    setUtility(null)
    setMessage('')
    if (origin?.screen !== 'audio') setAudioFor(undefined)
    setSettingsStart(start)
    setReturnTo(origin)
    if (screen === 'settings') window.dispatchEvent(new CustomEvent('notes:settings-home', {detail:start}))
    setScreen('settings')
  }
  let settingsBack: SettingsProps['backTo'] = returnTo?.screen
  if (returnTo?.screen === 'protocol' && !state?.reviews.some(r => r.id === returnTo.id)) settingsBack = 'history'
  if (returnTo?.screen === 'audio' && !audioOpen) settingsBack = undefined
  function closeSettings() {
    setMessage('')
    setReturnTo(null)
    if (settingsBack === 'usage') {
      setUtility('usage')
      return
    }
    setScreen(settingsBack === 'audio' ? 'meeting' : settingsBack || 'meeting')
    setSelected(settingsBack === 'protocol' && returnTo?.screen === 'protocol' ? returnTo.id : null)
  }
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
    list.scrollTop = position.top
    const target = row || list.parentElement?.querySelector<HTMLInputElement>('input[type=search]')
    target?.focus({preventScroll: true})
    historyPosition.current = null
  }, [visibleScreen, utility, planEditor])
  const protocolVisible = visibleScreen === 'protocol' || (visibleScreen === 'meeting' && !compact && !!displayedId)
  const navigation = { refresh, openSettings: state ? () => openSettings('home', null) : null,
    overview: () => { setAudioFor(undefined); window.dispatchEvent(new Event('notes:recorder-home')); setUtility(null); setScreen('meeting'); void chooseLayout(true) }, history: () => { setUtility(null); history() }, help: () => setUtility('help'), usage: () => setUtility('usage'),
    current: protocolVisible ? 'history' as const : visibleScreen, utility, hidden: !!utility }
  // Moved or cancelled appointments: compare when the list opens, without asking for a sign-in.
  const listOpen = visibleScreen === 'history' && !utility && !planEditor
  useEffect(() => {
    if (listOpen) void post('/api/notes/plans/refresh').then(result => { if (result.changed) return refresh() }).catch(() => {})
  }, [listOpen])
  function openProtocol(id: string, page:'details'|'summary'='summary', action?:MeetingAction) {
    const scroller = historyList.current
    if (scroller) historyPosition.current = {id, top: scroller.scrollTop}
    setEntry({id,page,action,fromRecorder: visibleScreen === 'meeting'})
    setUtility(null); setMessage(''); setSelected(id); setScreen('protocol')
  }
  const filteredPlans=(state?.plans || []).filter(p=>listKind!=='recorded' &&
    [p.title,p.project,p.organizer,planTime(p),p.start && new Date(p.start).toLocaleDateString(uiLocale())]
      .join(' ').toLocaleLowerCase().includes(search.toLocaleLowerCase()))
  const historyReviews = listKind==='prepared' ? [] : state?.reviews.filter(r => (r.title + ' ' + (r.customer || '') + ' ' + new Date(r.started).toLocaleDateString(uiLocale())).toLocaleLowerCase().includes(search.toLocaleLowerCase())) || []
  const preparationChoices=[
    {action:'preparation',label:t('planning.new'),icon:'add'},
    {action:'outlook',label:t('planning.outlook'),icon:'calendar-days'},
  ] as const
  function choosePreparation(action:MeetingAction) {
    setPlanEditor({id:action==='outlook'?'calendar':'new'})
  }
  function added(keys:string[]) {
    history(); setSearch(''); setListKind('prepared')
    setPlanEditor(keys.length===1 ? {id:keys[0]} : null)
    void refresh()
  }
  async function startPlan(p:{id:string;revision:string}) {
    if (actionPending.current) return
    actionPending.current = true; setActionBusy(true)
    try {
      await detailRequest('/api/notes/plans/'+p.id+'/start',{revision:p.revision})
      setMessage(''); setPlanEditor(null); setCompactChoice(true); setScreen('meeting')
      await refresh()
    } finally { actionPending.current=false;setActionBusy(false) }
  }
  async function action(url: string, body?: unknown) {
    if (actionPending.current) return
    actionPending.current = true; setActionBusy(true)
    try { await post(url, body); setMessage(''); await refresh() }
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
      {state && (!state.enabled || missing) ? <Button variant="primary" onClick={() => openSettings('home', {screen:'meeting'})}>{t('idle.setUpAccess')}</Button>
        : state && <div className="notes-start-actions">
          {canStart(state) && <Button variant="primary" disabled={actionBusy} onClick={() => void action('/api/start')}>{actionBusy ? t('common.pleaseWait') : t('idle.startNow')}</Button>}
          {!state.autoStart ? <Button disabled={actionBusy} onClick={() => void action('/api/auto-start/on')}>{t('common.turnOnAutoStart')}</Button>
            : health ? <Button disabled={actionBusy} onClick={() => void action(managed ? '/api/notes/connect' : '/api/sign-in')}>{t('common.signInWithMicrosoft')}</Button>
            : (state.autoStartSuppressed || state.error) ? <Button onClick={() => openSettings('home', {screen:'meeting'})}>{t('common.openSettings')}</Button> : null}
        </div>}
    </Popup>
  }
  if (needsSetup && state) return <Navigation.Provider value={navigation}>
    <ManagedSetup onPinSaved={onPinSaved} state={state} refresh={refresh} openRecorder={() => {
      setUtility(null); setCompactChoice(true); setScreen('meeting')
    }} />
  </Navigation.Provider>
  return <Navigation.Provider value={navigation}>
    {utility && <Popup storage={state?.storagePath || ''} saved="" onFolder={() => {}} footer={null}><UtilityPage kind={utility} close={() => setUtility(null)} usageAvailable={state?.usageEnabled === true} directEntra={state?.directEntra === true} connections={() => openSettings('connections', {screen:'usage'})} /></Popup>}
    <div className="notes-main-surface" hidden={!!utility}>
    {compact && state && (audioOpen
      ? <Popup compact saved="" storage={state.storagePath} onFolder={() => {}} footer={null}>
          <RecordingAudio playbackEnabled={state.options.captureLoopback !== 'false'} capture={state.capture}
            back={() => setAudioFor(undefined)} settings={() => openSettings('home', {screen:'audio'})} error={connectionError || message || state.error} />
        </Popup>
      : <CompactRecorder key={recorderReview?.id || 'empty'} state={state} review={recorderReview} error={connectionError || message} busy={actionBusy}
          added={added} startPlan={p=>startPlan(p).catch(e=>{setMessage(errorText(e))})}
          action={action} openProtocol={openProtocol} openAudio={() => setAudioFor(state.currentId)} configure={start => openSettings(start || 'home', {screen:'meeting'})} refresh={refresh} />)}
    {state?.reviews.map(review => <ReviewPanel key={review.id} review={review} state={state} entry={entry}
      visible={protocolVisible && !utility && review.id === displayedId} current={!selected} configure={start => openSettings(start || 'home', {screen:'protocol', id:review.id})} refresh={refresh} connectionError={connectionError}
      history={history} backToRecorder={entry?.fromRecorder && entry.id === review.id ? navigation.overview : undefined} />)}
    {!compact && visibleScreen === 'meeting' && !state?.reviews.some(r => r.id === displayedId) && idle()}
    {visibleScreen === 'settings' && state && <Settings edits={settingsEdits} setEdits={setSettingsEdits} visible={!utility} initialView={settingsStart} state={state} back={closeSettings} backTo={settingsBack} refresh={refresh} history={history} onPinSaved={onPinSaved} />}
    {(visibleScreen === 'history' || (visibleScreen === 'protocol' && !state?.reviews.some(r => r.id === displayedId))) && state && <Popup storage={state.storagePath} saved={t('history.savedNotes')} onFolder={() => void action('/api/notes/open-folder')} footer={null}>
      {planEditor?.id==='calendar' ? <PlannerCalendar back={()=>setPlanEditor(null)} added={added}/>
        : planEditor ? <MeetingPreparation key={planEditor.id} id={planEditor.id} edit={planEditor.edit} back={()=>setPlanEditor(null)} refresh={refresh}
          initial={state.plans?.find(plan=>plan.id===planEditor.id)}
          added={()=>{history();setSearch('');setListKind('prepared');void refresh()}}
          start={canStart(state) && !actionBusy && !state.starting && !state.active ? startPlan : undefined}/> :
      <WorkspacePage className="meeting-history-page follow-history" scrollRef={historyList} header={
        <SectionHeader className="history-head">
          <div className="follow-list-header">
            <h1>{t('workspace.meetings')}</h1>
            <div className="plan-actions">
              <MeetingMenu prepare label={t('preparation.title')} items={[...preparationChoices]} choose={choosePreparation}/>
              <Button aria-label={t('common.openFolder')} title={t('common.openFolder')} onClick={()=>void action('/api/notes/open-folder')}><AtlasIcon name="folder"/></Button>
            </div>
          </div>
          <HeaderSearch className="history-search" label={t('history.search')} placeholder={t('history.searchPlaceholder')}
            value={search} onChange={setSearch} />
          <div className="follow-filters section-tabs">
            {(['all','prepared','recorded'] as const).map(kind=><button key={kind} aria-pressed={listKind===kind}
              onClick={()=>setListKind(kind)}>
              {t(kind==='all'?'follow.all':kind==='prepared'?'planning.prepared':'planning.recorded')}
            </button>)}
          </div>
        </SectionHeader>}>
        {message && <p role="alert">{message}</p>}
        {state.plannerError && <p role="alert">{t('planning.unavailable')}</p>}
        {!state.plannerError && state.plannerDamaged && <div role="alert" className="notice"><p>{t('planning.damaged')}</p>
          <Button compact disabled={actionBusy} onClick={()=>void action('/api/notes/planner/acknowledge')}>{t('planning.understood')}</Button></div>}
        {!filteredPlans.length && !historyReviews.length && (search
          ? <p>{t('history.noMatch')}</p>
          : listKind==='prepared' ? <EmptyState title={t('planning.none')}>
            <div className="ui-actions empty-preparation-actions">
              {preparationChoices.map(choice=><Button compact key={choice.action}
                variant={choice.action==='preparation'?'primary':'secondary'} onClick={()=>choosePreparation(choice.action)}>
                <AtlasIcon name={choice.icon}/>{choice.label}
              </Button>)}
            </div>
          </EmptyState>
          : <EmptyState title={t('emptyViews.meetings')} description={t('emptyViews.meetingsHint')}/>)}
        {!!filteredPlans.length && <div className="meeting-list follow-list">
          {filteredPlans.map(plan=><PlannedCard key={plan.id+':'+plan.revision} plan={plan} refresh={refresh}
            open={edit=>{
              historyPosition.current={id:plan.id,top:historyList.current?.scrollTop || 0}
              setPlanEditor({id:plan.id,edit})
            }}/>)}
        </div>}
        {listKind!=='prepared' && state.reviews.length >= 100 && <p>{t('history.last100')}</p>}
        {!!historyReviews.length && <div className="meeting-list follow-list">
          {historyReviews.map(review => <MeetingCard key={review.id} review={review}
            open={action => openProtocol(review.id, 'details', action)} />)}
        </div>}
      </WorkspacePage>}
    </Popup>}
    </div>
  </Navigation.Provider>
}
