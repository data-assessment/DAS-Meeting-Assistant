import { Button, SettingsHeading } from './Controls'
import { AudioTest } from './AudioTest'
import { WorkspacePage } from './WorkspacePage'
import { ConnectionsPage, ConnectionRow, ConnectionStatus } from './ConnectionsPage'
import { PreferencesHeader, SaveFeedback } from './PreferencesHeader'
import { AtlasIcon } from './AtlasIcon'
import { type SettingsData, type AdvancedEdits } from './Settings'
import { AdvancedFields, AdvancedLink, FolderPath, SettingsResults, advancedOwner, advancedTitle, sectionOf, sections, type View, type Section } from './AdvancedSettings'
import { groupLabel } from './Settings'
import { RecordingAudio, type CaptureStatus } from './RecordingAudio'
import {
  cloneElement,
  isValidElement,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type ReactElement,
  type Dispatch,
  type SetStateAction,
} from 'react'
import { t } from './i18n'

type MeetingPreferences = {
  language: string; outputLanguage: string; template: string; mic: string; loopback: string;
  captureLoopback: string; automatic: boolean; duration: string
}
export type ContextDraft = {
  editing?: number; changed: boolean; terms: string[]; context: string; pending: string
}
export type SettingsEdits = Partial<MeetingPreferences>
// Only these preferences belong to the Managed setup transaction. Never pass
// unrelated drafts to finish-setup.
export function recordingPreferences(options: Props['options'], autoStart: boolean, edits: SettingsEdits = {}) {
  return {
    language: edits.language ?? String(options.language || 'auto'),
    outputLanguage: edits.outputLanguage ?? String(options.outputLanguage || ''),
    template: edits.template ?? String(options.template || 'general'),
    mic: edits.mic ?? String(options.mic || ''),
    loopback: edits.loopback ?? String(options.loopback || ''),
    captureLoopback: edits.captureLoopback ?? String(options.captureLoopback || 'true'),
    automatic: edits.automatic ?? autoStart,
  }
}
export function recordingDuration(value: string) {
  if (!value.trim() || !Number.isSafeInteger(Number(value)) || Number(value) < 0)
    throw new Error(t('protocol.integerDuration'))
  return String(Number(value))
}
type Props = {
  onSetup?: () => void
  edits: SettingsEdits
  setEdits: Dispatch<SetStateAction<SettingsEdits>>
  initialView?: 'home' | 'connections' | 'integrations'
  options: Record<string, string | boolean>
  active: boolean
  enabled: boolean
  autoStart: boolean
  alwaysOnTop: boolean
  onPinSaved: (value: boolean) => void
  refresh: () => Promise<void>
  back: () => void
  backLabel?: string
  context: (header:(save:()=>void,busy:boolean,disabled:boolean)=>ReactNode, locked:boolean,
    draft:ContextDraft|undefined, remember:(draft?:ContextDraft)=>void) => ReactNode
  openAzure: () => void
  storage?: string
  capture?: CaptureStatus | null
  captureError?: string
  destination?: string
  oneNote: (back: () => void, label: string) => ReactNode
}
async function api(url: string, value?: unknown) {
  const r = await fetch(
    url,
    value === undefined
      ? { cache: 'no-store' }
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(value),
        },
  )
  const data = await r.json()
  if (!r.ok || data.ok === false)
    throw new Error(data.error || t('errors.actionFailed'))
  return data
}
function ProtocolPreferences({ outputLanguage, template, onLanguage, onTemplate, disabled }: {
  outputLanguage: string; template: string; disabled?: boolean
  onLanguage: (value: string) => void; onTemplate: (value: string) => void
}) {
  return <>
    <label className="dense-row" data-key="outputLanguage">{t('denseSettings.notesLanguage')}
      <select aria-label={t('denseSettings.notesLanguage')} value={outputLanguage} disabled={disabled} onChange={e => onLanguage(e.target.value)}>
        <option value="">{t('navigation.appLanguage')}</option>
        <option value="de">Deutsch</option><option value="en">English</option>
      </select>
    </label>
    <label className="dense-row" data-key="template">{t('denseSettings.template')}
      <select aria-label={t('denseSettings.template')} value={template} disabled={disabled} onChange={e => onTemplate(e.target.value)}>
        {['general', 'project', 'customer', 'decisions'].map(value =>
          <option key={value} value={value}>{t(`insights.templates.${value}`)}</option>)}
      </select>
    </label>
  </>
}

const silence = 'AUDIO_SILENCE_PROMPT_SECONDS'
const scroller = () => document.querySelector<HTMLElement>('.notes-settings-page .page-scroll')
  ?? document.querySelector<HTMLElement>('.notes-settings-page .notes-scroll')
function startPath(start: Props['initialView']): View[] {
  return start === 'integrations' || start === 'connections' ? ['connections'] : ['home']
}

export function NotesSettingsHome(p: Props) {
  const [path, setPath] = useState(() => startPath(p.initialView))
  const view = path[path.length - 1]
  const [advancedDraft, setAdvancedDraft] = useState<AdvancedEdits>({})
  const [protocolFolder, setProtocolFolder] = useState('')
  const [moveProtocols, setMoveProtocols] = useState(false)
  const [folderNotice, setFolderNotice] = useState('')
  const [data,setData] = useState<SettingsData>({schema:[], values:{}})
  const [contextDraft, setContextDraft] = useState<ContextDraft>()
  const searchInput = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [searching,setSearching] = useState(false)
  const [searchOrigin,setSearchOrigin] = useState<View[]>()
  const integrationGroup = useRef<HTMLFieldSetElement>(null)
  const positions = useRef<{offset:number; view:View; field?:string}[]>([])
  const opener = useRef<(typeof positions.current)[number]>()
  const reveal = useRef<string>()
  function selectSection(next: Section) {
    positions.current = []
    opener.current = undefined
    reveal.current = undefined
    setQuery('')
    setSearching(false)
    setSearchOrigin(undefined)
    setPath([next])
    setError('')
    setSaved(false)
    scroller()?.scrollTo(0, 0)
  }
  function openDetail(next: View, field?: string) {
    if (busy) return
    if (p.onSetup && next === 'account') return p.onSetup()
    if (p.onSetup && next === 'onenote') return
    setError('')
    setSaved(false)
    const previous = path.indexOf(next)
    if (previous >= 0) {
      positions.current.length = previous
      setPath(path.slice(0, previous + 1))
    } else {
      positions.current.push({offset:scroller()?.scrollTop || 0, view:next, field})
      setPath([...path, next])
    }
    reveal.current = field
  }
  const [envSettings, setEnvSettings] = useState({duration: ''})
  const changes = p.edits
  const stored: MeetingPreferences = {...recordingPreferences(p.options, p.autoStart), ...envSettings}
  const form = {...stored, ...changes}
  const {automatic, duration} = form
  const inView = (_key: keyof MeetingPreferences) => view === 'home'
  const editedKeys = (Object.keys(changes) as (keyof MeetingPreferences)[]).filter(key => form[key] !== stored[key])
  const fieldOwners = new Map(data.schema.flatMap(g=>g.fields.map(field=>[field.key,advancedOwner(g.group,field.key)] as const)))
  const advancedKeys = Array.from(fieldOwners.keys()).filter(key=>fieldOwners.get(key)===view)
  const pendingFields = Object.keys(advancedDraft).filter(key=>advancedKeys.includes(key))
  const dirty = editedKeys.some(inView) || pendingFields.length > 0 || (view==='advanced' && !!protocolFolder)
  const recordingPage = view === 'home'
  const setupDraft = !!p.onSetup && recordingPage && editedKeys.some(inView)
  const saveLabel = setupDraft && !pendingFields.length ? t('setup.tab') : undefined
  function editField(key:string, value:AdvancedEdits[string]) {
    setAdvancedDraft(previous=>{
      const next = {...previous}
      if (JSON.stringify(value) === JSON.stringify(data.values[key])) delete next[key]
      else next[key] = value
      return next
    })
    setSaved(false)
  }
  function change<K extends keyof MeetingPreferences>(field: K, value: MeetingPreferences[K]) {
    p.setEdits(previous => {
      const next = {...previous}
      if (value === stored[field]) delete next[field]
      else next[field] = value
      return next
    })
    setSaved(false)
  }
  const knownLanguages = ['auto', 'de-DE', 'en-US', 'fr-FR', 'es-ES', 'it-IT']
  const [customLanguage, setCustomLanguage] = useState(
    !knownLanguages.includes(form.language),
  )
  const [devices, setDevices] = useState<{ name: string; loopback: boolean; default?: boolean }[]>(
    [],
  )
  const [connection, setConnection] = useState<'checking' | 'connected' | 'disconnected' | 'failed'>('checking')
  const [access,setAccess] = useState<{
    configured?:boolean; connected?:boolean; cloudConnected?:boolean; sharePointSitesConfigured?:boolean; sharePointConnected?:boolean
  }>({})
  const [deviceAttempt, reloadDevices] = useState(0)
  const [loadingDevices, setLoadingDevices] = useState(false)
  const [accountPending, setAccountPending] = useState(false)
  const [pinPending, setPinPending] = useState<boolean>()
  const [pinError, setPinError] = useState('')
  const [serviceChecking, setServiceChecking] = useState(false)
  const [serviceChecked, setServiceChecked] = useState(false)
  const [username, setUsername] = useState('')
  const connectionRequest = useRef(0)
  const [loaded, setLoaded] = useState(false),
    [loadError, setLoadError] = useState(''),
    [saving, setSaving] = useState(false),
    [error, setError] = useState(''),
    [saved, setSaved] = useState(false)
  const [restartKeys,setRestartKeys] = useState<string[]>([])
  const busy = saving || accountPending
  async function setAlwaysOnTop(alwaysOnTop: boolean) {
    if (pinPending !== undefined) return
    setPinPending(alwaysOnTop)
    setPinError('')
    try {
      const saved = await api('/api/notes/always-on-top', {alwaysOnTop})
      p.onPinSaved(saved.alwaysOnTop)
    } catch (e) {
      setPinError(e instanceof Error ? e.message : t('errors.actionFailed'))
    } finally {
      setPinPending(undefined)
    }
  }
  useEffect(() => {
    if (loaded && view === 'connections' && p.initialView === 'integrations' && !opener.current)
      integrationGroup.current?.focus({preventScroll:true})
  }, [loaded, p.initialView, view])
  async function load() {
    setLoadError('')
    try {
      const settings = await api('/api/settings')
      const v = settings.values || {}
      if (typeof v[silence] === 'string') v[silence] = v[silence].replace(/\.0+$/, '')
      setData({...settings, schema:settings.schema || [],values:v})
      setEnvSettings({
        duration: String(Number(v.MAX_RECORDING_MINUTES ?? 240)),
      })
      setLoaded(true)
      return true
    } catch (e) {
      setLoadError(String(e instanceof Error ? e.message : e))
      return false
    }
  }
  useEffect(() => {
    void load()
  }, [p.active])
  // The account row is shared. Switching sections must not reset its status.
  const beforeSignIn = !!p.onSetup && !p.options.setupComplete
  useEffect(() => {
    if (beforeSignIn) setConnection('disconnected')
    else void check()
  }, [beforeSignIn])
  useEffect(() => {
    let mounted = true
    setError('')
    setLoadingDevices(true)
    api('/api/notes/devices').then(result => {
      if (mounted) setDevices(result.devices || [])
    }).catch(e => { if (mounted) setError(e.message) })
      .finally(() => { if (mounted) setLoadingDevices(false) })
    return () => { mounted = false }
  }, [deviceAttempt])
  async function save() {
    setSaving(true)
    setError('')
    setSaved(false)
    try {
      const minutes = inView('duration') ? recordingDuration(duration) : undefined
      const values: AdvancedEdits = Object.fromEntries(pendingFields.map(key=>[key,advancedDraft[key]]))
      if (silence in values && (!String(values[silence]).trim() || !Number.isFinite(Number(values[silence])) || Number(values[silence]) < 0))
        throw new Error(t('advancedBrowser.silenceInvalid'))
      if (!p.onSetup && minutes !== undefined && duration !== stored.duration) values.MAX_RECORDING_MINUTES = minutes
      if (view === 'advanced' && protocolFolder) {
        const result = await api('/api/notes/protocol-folder', {path:protocolFolder, move:moveProtocols})
        setFolderNotice(result.kept ? t('workflow.originalsKept',{count:result.kept}) : '')
        setProtocolFolder('')
        setMoveProtocols(false)
        await p.refresh()
      }
      if (Object.keys(values).length) {
        const response = await api('/api/settings', {values})
        if (response.restartNeeded) setRestartKeys(response.restartKeys || [])
        setAdvancedDraft(previous => {
          const remaining = {...previous}
          for (const key of Object.keys(values)) delete remaining[key]
          return remaining
        })
      }
      if (!p.onSetup && recordingPage && editedKeys.some(inView)) {
        // A detail page saves its own fields only. Other pages can still have unconfirmed edits.
        const config = {...stored}
        for (const key of editedKeys.filter(inView)) Object.assign(config, {[key]:form[key]})
        const {language, outputLanguage, template, mic, loopback, captureLoopback} = config
        await api('/api/notes/configure', {enabled: p.enabled, language, outputLanguage, template, mic, loopback, captureLoopback})
        if (inView('automatic') && automatic !== p.autoStart) await api(`/api/auto-start/${automatic ? 'on' : 'off'}`, {})
      }
      if (setupDraft) return p.onSetup?.()
      await p.refresh()
      if (['account','files','defaults'].includes(view) && !beforeSignIn) void check()
      if (await load()) {
        p.setEdits(pending => {
          const remaining = {...pending}
          for (const key of Object.keys(changes) as (keyof MeetingPreferences)[]) {
            if (inView(key) && pending[key] === changes[key]) delete remaining[key]
          }
          return remaining
        })
        setSaved(true)
      }
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e))
    } finally {
      setSaving(false)
    }
  }
  function goBack() {
    if (searching) { setSearching(false); setQuery(''); return }
    if (searchOrigin && path.length===1) {
      setPath(searchOrigin)
      setSearchOrigin(undefined)
      setSearching(true)
      return
    }
    if (path.length === 1 && p.backLabel) return p.back()
    opener.current = positions.current.pop()
    setPath(path.length > 1 ? path.slice(0, -1) : ['home'])
    setSaved(false)
    setError('')
  }
  async function accountAction(action: 'sign-in' | 'switch' | 'sign-out' | 'sharepoint') {
    setAccountPending(true)
    setServiceChecked(false)
    setError('')
    try {
      const url = action === 'sign-in' ? '/api/sign-in' : action === 'sharepoint' ? '/api/graph/sharepoint-sign-in' : `/api/notes/account/${action}`
      await api(url, {})
      if (action === 'switch' || action === 'sign-out') {
        p.setEdits({})
        setAdvancedDraft({})
        setProtocolFolder('')
        setMoveProtocols(false)
        setFolderNotice('')
        setContextDraft(undefined)
        await load()
      }
      await check()
      p.refresh()
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e))
    } finally {
      setAccountPending(false)
    }
  }
  async function checkService() {
    const request = connectionRequest.current
    setServiceChecking(true)
    setError('')
    setServiceChecked(false)
    try {
      await api('/api/notes/check-access', {})
      if (request === connectionRequest.current) setServiceChecked(true)
      p.refresh()
    } catch (e) {
      if (request === connectionRequest.current) setError(e instanceof Error ? e.message : String(e))
    }
    finally { setServiceChecking(false) }
  }
  async function check() {
    const request = ++connectionRequest.current
    setServiceChecked(false)
    setConnection('checking')
    void api('/api/notes/account').then(account => {
      if (request === connectionRequest.current) setUsername(account.username || '')
    }).catch(() => { if (request === connectionRequest.current) setUsername('') })
    try {
      const current = await api('/api/graph/status')
      if (request !== connectionRequest.current) return
      setAccess(current)
      setConnection(current.connected === true && current.cloudConnected !== false ? 'connected' : 'disconnected')
    } catch {
      if (request === connectionRequest.current) setConnection('failed')
    }
  }
  const title = (key: string) => t(`denseSettings.${key}`)
  const accountState = accountPending ? 'checking' : connection
  function serviceStatus(ready?:boolean) {
    return <ConnectionStatus state={accountState==='checking'||accountState==='failed'
      ? accountState : ready ? 'connected' : 'disconnected'}/>
  }
  useLayoutEffect(() => {
    if (searching) {
      searchInput.current?.focus({preventScroll:true})
      return
    }
    const area = scroller()
    if (!area) return
    const origin = opener.current
    opener.current = undefined
    const field = reveal.current
    reveal.current = undefined
    if (origin) {
      area.scrollTop = origin.offset
      const buttons = area.closest('.notes-settings-page')!.querySelectorAll<HTMLElement>('[data-settings-detail]')
      Array.from(buttons).find(el=>el.dataset.settingsDetail===origin.view && el.dataset.field===origin.field)?.focus({preventScroll:true})
    } else {
      area.scrollTop = 0
      if (field) {
        const container = area.parentElement?.querySelector<HTMLElement>('[data-key="'+CSS.escape(field)+'"]')
        const control = container?.querySelector<HTMLElement>('input:not(:disabled),select:not(:disabled),textarea:not(:disabled),button:not(:disabled)')
        control?.focus({preventScroll:true})
        if (container) {
          if (area.contains(container)) area.scrollTop = container.getBoundingClientRect().top - area.getBoundingClientRect().top - 12
          container.animate?.([{backgroundColor:'#beece6'},{backgroundColor:'transparent'}],{duration:1400})
        }
      }
    }
  }, [view,searching])
  const row = (label: string, control: ReactNode, accessibleName = label, field?:string) => (
    <label className="dense-row" data-key={field ?? (accessibleName === title('duration') ? 'MAX_RECORDING_MINUTES' : undefined)}>
      {label}
      {isValidElement(control)
        ? cloneElement(control as ReactElement<{ 'aria-label': string; disabled?: boolean }>, {
            'aria-label': accessibleName, disabled:p.active,
          })
        : control}
    </label>
  )
  useEffect(() => {
    const home = (event: Event) => {
      const start = (event as CustomEvent).detail
      // Selecting the tab starts at the heading. Only a subpage's Back button
      // should restore focus (and scroll position) to the control that opened it.
      if (!start) return goBack()
      selectSection(start === 'integrations' || start === 'connections' ? 'connections' : 'home')
    }
    window.addEventListener('notes:settings-home', home)
    return () => window.removeEventListener('notes:settings-home', home)
  }, [path, p.backLabel, p.back, searching, searchOrigin])
  const parent = path[path.length-2]
  const status = <ConnectionStatus state={accountState}/>
  const section = sectionOf(view)
  const isSection = section === view
  const backLabel = searchOrigin && path.length===1 ? t('workflow.back') : parent ? advancedTitle(parent) : p.backLabel
  const advanced = {data, draft:advancedDraft, update:editField, disabled:busy || p.active || !loaded}
  const info = data.envInfo
  const canSave = loaded && !p.active && dirty
  const technical = view.startsWith('group:')
  const groups = data.schema.filter(g=>g.fields.some(field=>fieldOwners.get(field.key)==='group:'+g.group))
  const showSearch = () => {
    if (searching) return
    setSearching(true)
    setSearchOrigin(undefined)
    scroller()?.scrollTo(0,0)
  }
  function result(next:View, field?:string) {
    if (p.onSetup && next==='account') return p.onSetup()
    setSearchOrigin(path)
    setSearching(false)
    reveal.current = field
    opener.current = undefined
    setError('')
    setSaved(false)
    setPath([next])
  }
  function sectionHeader(onSave?:()=>void,pending=saving,disabled=!canSave) {
    const locked=busy || pending
    const windowSwitch = <label className="window-preference" data-key="pin" title={title('alwaysOnTop')}>
      <AtlasIcon name="pin" /><span>{title('alwaysOnTop')}</span>
      <input type="checkbox" aria-label={title('alwaysOnTop')} checked={pinPending ?? p.alwaysOnTop ?? true}
        disabled={locked} aria-busy={pinPending !== undefined} aria-disabled={pinPending !== undefined}
        onChange={event => void setAlwaysOnTop(event.target.checked)} />
    </label>
    const detail = !isSection && !searching
    const showBack = !searching && (detail || !!backLabel)
    return <PreferencesHeader title={detail ? advancedTitle(view) : t('navigation.settings')}
      back={showBack ? goBack : undefined} backLabel={backLabel}
      save={searching ? undefined : onSave} saveLabel={saveLabel} busy={pending} disabled={disabled || locked}
      titleAction={!detail && !showBack && windowSwitch}>
      <label className="pref-search header-search"><AtlasIcon name="search"/>
        <input type="search" ref={searchInput} className="advanced-search" spellCheck={false} autoComplete="off"
          placeholder={t('workflow.search')} aria-label={t('workflow.search')} disabled={locked}
          value={searching ? query : ''} onFocus={showSearch} onChange={event=>{showSearch(); setQuery(event.target.value)}}
          onKeyDown={event=>{
            if(event.key==='Escape'){ event.preventDefault(); event.stopPropagation(); event.currentTarget.blur(); goBack() }
            if(event.key==='Enter'){ event.preventDefault(); scroller()?.querySelector<HTMLButtonElement>('.advanced-link')?.click() }
          }}/>
        {searching && <button type="button" className="pref-icon" aria-label={t('common.close')} onClick={goBack}><AtlasIcon name="cross"/></button>}
      </label>
      <nav className="pref-tabs section-tabs" aria-label={title('sections')}>
        {sections.map(item=>{
          const unsaved = (item==='advanced' && !!protocolFolder) || (item==='home' && !!contextDraft) || editedKeys.some(key=>item==='home' && !!key) ||
            Object.keys(advancedDraft).some(key=>sectionOf(fieldOwners.get(key) || 'advanced')===item)
          return <button type="button" key={item} data-settings-detail={item}
            aria-pressed={!searching && item===section} aria-description={unsaved ? title('unsaved') : undefined}
            disabled={locked} onClick={()=>selectSection(item)}>
            {advancedTitle(item)}
            {unsaved && <span className="pending-dot" title={title('unsaved')} aria-hidden="true" />}
          </button>
        })}
      </nav>
    </PreferencesHeader>
  }
  if (!searching && view==='context') return p.context(sectionHeader,busy,contextDraft,setContextDraft)
  if (!searching && view==='onenote') return p.oneNote(goBack,backLabel || 'OneNote')
  if (!searching && view==='diagnostics' && p.active) return <RecordingAudio capture={p.capture}
    playbackEnabled={p.options.captureLoopback !== 'false'} back={goBack} backLabel={backLabel} error={p.captureError || ''}/>
  const noSave = view==='connections'||view==='diagnostics'||(view==='account' && !advancedKeys.length)
  return <WorkspacePage className={'reference-settings workflow preferences advanced-page'}
    header={sectionHeader(noSave ? undefined : save)}>
    {searching ? <SettingsResults data={data} draft={advancedDraft} query={query} open={result}/> : <>
      {saved && !dirty && <SaveFeedback>{title('saved')}</SaveFeedback>}
      {isSection && pinError && <p role="alert" className="notice">{pinError}</p>}
      {error && <p role="alert" className="notice">{error}</p>}
      {loadError && <p role="alert" className="notice">
        {loadError} <Button compact onClick={()=>void load()}>{t('common.retry')}</Button>
      </p>}
      {p.active && <p className="notice">{t('settings.changeAfterMeeting')}</p>}
      {restartKeys.length > 0 && <p role="status">{t('advancedBrowser.restartSaved',{keys:restartKeys.join(', ')})}</p>}
      {!loaded && !loadError && view!=='home' && <span className="notes-spinner" role="status"/>}
      {view==='home' && <>
        <fieldset className="dense-section" data-key="capture" disabled={!loaded || busy}>
          <SettingsHeading title={t('advancedBrowser.recordTitle')} icon={<AtlasIcon name="mic"/>}/>
          {row(
            title('recognition'),
            <select
              value={customLanguage ? 'other' : form.language}
              title={!customLanguage && form.language === 'auto' ? t('settings.autoLanguages') : undefined}
              onChange={(e) => {
                setCustomLanguage(e.target.value === 'other')
                if (e.target.value !== 'other')
                  change('language', e.target.value)
              }}
            >
              {[
                ['auto', t('settings.languages.auto')],
                ['de-DE', 'Deutsch'],
                ['en-US', 'English'],
                ['fr-FR', 'Français'], ['es-ES','Español'], ['it-IT','Italiano'],
              ].map(([value, label]) => (
                <option key={value} value={value} title={value === 'auto' ? t('settings.autoLanguages') : undefined}>
                  {label}
                </option>
              ))}
              {p.options.managed === true && customLanguage && <option value="other">{form.language}</option>}
              {p.options.managed !== true && (
                <option value="other">{t('settings.languages.other')}</option>
              )}
            </select>, title('recognition'), 'language',
          )}
          {customLanguage &&
            p.options.managed !== true &&
            row(
              t('settings.meetingLanguageCustom'),
              <input
                value={form.language}
                onChange={(e) => change('language', e.target.value)}
              />,
            )}
          {row(
            title('maxMinutes'),
            <input
              type="number"
              min="0"
              step="1"
              value={duration}
              onChange={(e) => change('duration', e.target.value)}
            />, title('duration'),
          )}
          {row(
            title('autoRecord'),
            <input
              type="checkbox"
              checked={automatic}
              onChange={(e) => change('automatic', e.target.checked)}
            />, title('auto'), 'automatic',
          )}
        </fieldset>
        <fieldset className="dense-section" data-key="audio" disabled={!loaded || busy}>
          <SettingsHeading title={t('workflow.audio')} icon={<AtlasIcon name="audio"/>}>
            <Button type="button" variant="text" className="pref-audio-check" data-settings-detail="diagnostics"
              onClick={() => openDetail('diagnostics')}>{t('recorder.audio')}</Button>
            <button className="pref-icon reload-devices" type="button" aria-busy={loadingDevices} disabled={p.active || loadingDevices} title={t('settings.reloadDevices')}
              aria-label={t('settings.reloadDevices')} onClick={() => reloadDevices(n => n + 1)}>
              {loadingDevices ? <span className="notes-spinner" aria-hidden="true" /> : <AtlasIcon name="refresh" />}
            </button>
          </SettingsHeading>
          {(['mic', 'loopback'] as const).map(source => {
            const value = form[source]
            const label = source === 'mic' ? title('microphone') : t('settings.teamsPlayback')
            const choices = devices.filter(d => d.loopback === (source === 'loopback'))
            return <label className="dense-row" key={source} data-key={source}>
              {source === 'mic' ? label : title('pcPlayback')}
              <select aria-label={label} value={value} disabled={p.active || (source === 'loopback' && form.captureLoopback === 'false')}
                onChange={event => change(source, event.target.value)}>
                <option value="">{title('default')}</option>
                {value && !choices.some(d => d.name === value) && <option value={value}>{value}{t('settings.currentlyUnavailable')}</option>}
                {choices.map(d => <option key={d.name} value={d.name}>{d.name}</option>)}
              </select>
            </label>
          })}
          {row(
            title('playback'),
            <input
              type="checkbox"
              checked={form.captureLoopback === 'true'}
              onChange={(e) =>
                change('captureLoopback', e.target.checked ? 'true' : 'false')
              }
            />, title('playback'), 'captureLoopback',
          )}
        </fieldset>
        <fieldset className="dense-section" data-key="protocol" disabled={!loaded || busy}>
          <SettingsHeading title={t('workflow.protocol')} icon={<AtlasIcon name="document"/>}>
            <Button variant="text" data-settings-detail="context" onClick={()=>openDetail('context')}>
              <AtlasIcon name="notebook"/>{title('company')}
            </Button>
          </SettingsHeading>
          <ProtocolPreferences outputLanguage={form.outputLanguage} template={form.template} disabled={p.active}
            onLanguage={value=>change('outputLanguage',value)} onTemplate={value=>change('template',value)}/>
        </fieldset>
        {p.options.managed !== true && <Button variant="text" onClick={p.openAzure}>{t('detail.azureRecording')}</Button>}
        {p.onSetup && <small className="fine">{t('setup.preferenceHint')}</small>}
      </>}
      {view==='diagnostics' && <AudioTest options={form} devices={devices} loading={loadingDevices} reload={()=>reloadDevices(n=>n+1)}/>}
      {view==='connections' && <fieldset className="settings-readonly pref-connections" disabled={!loaded || busy}
          aria-label={title('exportOptions')} ref={integrationGroup} tabIndex={-1}>
        <ConnectionsPage open={openDetail} username={username} status={status} destination={p.destination}/>
      </fieldset>}
      {view==='account' && <>
        <section className="connection-dense" aria-label={title('microsoft')}>
          <div className="account-heading">
            <span className="microsoft-mark" aria-hidden="true" />
            <h2>{title('microsoft')}</h2>
            {status}
            <button type="button" className="account-refresh" aria-label={title('checkAccount')} title={title('checkAccount')}
              disabled={busy || connection === 'checking'} onClick={() => void check()}>
              <AtlasIcon name="refresh" />
            </button>
          </div>
          {username || connection !== 'failed' ? <div className="account-address" title={username || undefined}>
            {username || (connection === 'connected' ? title('available') : connection === 'disconnected' ? title('signInHint') : '\u00a0')}
          </div> : null}
          <div className="account-actions">
            {connection !== 'connected' && connection !== 'checking' &&
              <Button variant="primary" compact disabled={busy || p.active} onClick={() => void accountAction('sign-in')}>
                {title(username ? 'signIn' : 'connectAccount')}
              </Button>}
            {p.options.managed === true && connection === 'connected' &&
              <Button compact className="account-service" aria-busy={serviceChecking} disabled={p.active || busy || serviceChecking} onClick={() => void checkService()}>
                {serviceChecking && <span className="notes-spinner" aria-hidden="true" />}
                {t('settings.checkDasConnection')}
              </Button>}
            {(username || connection === 'connected') && <>
              <Button compact disabled={busy || p.active || serviceChecking} onClick={() => void accountAction('switch')}>{title('switchAccount')}</Button>
              <Button compact disabled={busy || p.active || serviceChecking} onClick={() => void accountAction('sign-out')}>{title('signOut')}</Button>
            </>}
          </div>
          {serviceChecked && connection === 'connected' && <p className="fine" role="status">{t('setup.ready')}</p>}
        </section>
        <section className="dense-section" data-key="access">
          <SettingsHeading title={title('microsoftAccess')} icon={<AtlasIcon name="cable"/>}/>
          <AdvancedFields {...advanced} view="account"/>
          {!p.onSetup && <fieldset className="settings-readonly advanced-connection" disabled={p.active || busy || dirty}>
            <div className="service-auth">
              <div className="dense-row">Microsoft Graph{serviceStatus(access.connected)}</div>
              {p.options.managed && <div className="dense-row">DAS{serviceStatus(access.cloudConnected)}</div>}
              {access.sharePointSitesConfigured &&
                <div className="dense-row">SharePoint{serviceStatus(access.sharePointConnected)}</div>}
              <div className="service-actions">
                {connection==='connected' && <Button disabled={!access.configured} onClick={()=>void accountAction('sign-in')}>
                  {t('advancedText.signinagain')}
                </Button>}
                {access.sharePointSitesConfigured && !access.sharePointConnected &&
                  <Button disabled={!access.configured || accountState==='checking'} onClick={()=>void accountAction('sharepoint')}>
                    {t('advancedText.grantSharePointsites')}
                  </Button>}
              </div>
            </div>
          </fieldset>}
        </section>
      </>}
      {view==='defaults' && <>
        <section className="dense-section" data-key="destination">
          <SettingsHeading title={t('workflow.protocols')} icon={<AtlasIcon name="notebook"/>}/>
          <small>{t('workflow.pick')}</small>
          {!p.onSetup && <AdvancedLink link={{view:'onenote',label:t('workflow.choose')}} open={openDetail}/>}
        </section>
        <section className="dense-section">
          <SettingsHeading title={t('workflow.defaults')} icon={<AtlasIcon name="sliders"/>}/>
          <AdvancedFields {...advanced} view="defaults" omit={['ONENOTE_SITE_PATHS']}/>
          <small>{t('workflow.suggest')}</small>
        </section>
        <section className="dense-section">
          <AdvancedFields {...advanced} keys={['ONENOTE_SITE_PATHS']}/>
          <AdvancedLink link={{view:'account',label:t('advancedBrowser.access'),field:'access'}} open={openDetail}/>
        </section>
      </>}
      {view==='advanced' && loaded && <>
        <section className="dense-section">
          <ConnectionRow name={t('workflow.files')} detail="files" icon={<AtlasIcon name="file-audio"/>}
            status={p.enabled && <span className="pill">{t('workflow.inactive')}</span>} onClick={()=>openDetail('files')}>
            {t('workflow.fileDesc')}
          </ConnectionRow>
        </section>
        <section className="dense-section pref-config" data-key="storage">
          <SettingsHeading title={t('advancedBrowser.localFolders')} icon={<AtlasIcon name="drive"/>}/>
          {p.storage && <FolderPath label={t('workflow.protocols')} fieldKey="PROTOCOL_DIR"
            original={p.storage} value={protocolFolder || p.storage} disabled={advanced.disabled}
            onChange={path=>{
              setProtocolFolder(path===p.storage ? '' : path)
              setMoveProtocols(false)
              setSaved(false)
            }}/>}
          {protocolFolder && <div className="folder-move">
            <label className="dense-row">{t('workflow.moveProtocols')}
              <input type="checkbox" checked={moveProtocols} disabled={advanced.disabled}
                onChange={e=>setMoveProtocols(e.target.checked)}/>
            </label>
            <small>{t(moveProtocols ? 'workflow.moveHint' : 'workflow.futureHint')}</small>
            <small>{t('workflow.folderAccess')}</small>
          </div>}
          {folderNotice && <p role="alert" className="notice">{folderNotice}</p>}
          <AdvancedFields {...advanced} view="advanced"/>
          <small>{t('advancedBrowser.foldersHint')}</small>
        </section>
        <section className="dense-section pref-config" data-key="server">
          <SettingsHeading title={t('workflow.server')} icon={<AtlasIcon name="drive"/>}/>
          <div className="dense-row">DAS Meeting Assistant<strong>{info?.managedBuild?'Managed':'Community'} {info?.version}</strong></div>
          <div className="dense-row">{title('localServer')}<strong>{window.location.host}</strong></div>
          {info?.userEnvPath && <p className="config-path">{t('workflow.location')}<small>{info.userEnvPath}</small></p>}
          {info?.bundledEnvExists && <small>{t('detail.bundledDefaults')}</small>}
        </section>
        {info?.managedBuild && <div className="pref-info"><AtlasIcon name="info"/>{t('advancedBrowser.managed')}</div>}
        {groups.length>0 && <section className="dense-section">
          <SettingsHeading title={t('advancedBrowser.services')} icon={<AtlasIcon name="sliders"/>}/>
          {groups.map(g=><AdvancedLink key={g.group} link={{view:`group:${g.group}`,label:groupLabel(g.group)}} open={openDetail}/>)}
        </section>}
      </>}
      {view==='files' && <>
        <div className="pref-info"><AtlasIcon name="info"/>{t('workflow.filesHint')}</div>
        <section className="dense-section">
          <SettingsHeading title={t('workflow.audioFiles')} icon={<AtlasIcon name="file-audio"/>}/>
          <AdvancedFields {...advanced} keys={['STT_LANGUAGE','CLEAN_TRANSCRIPT']}/>
          <hr/>
          <AdvancedFields {...advanced} keys={['SUMMARIZE']}/>
          <AdvancedFields {...advanced} keys={['SUMMARY_LANGUAGE']}
            disabled={advanced.disabled || !(advancedDraft.SUMMARIZE ?? data.values.SUMMARIZE)}/>
        </section>
        <section className="dense-section">
          <SettingsHeading title="Microsoft Teams" icon={<AtlasIcon name="calendar"/>}/>
          <AdvancedFields {...advanced} keys={['FETCH_ATTENDEES','USE_TEAMS_TRANSCRIPT']}/>
          <small>{t('workflow.teamsHint')}</small>
        </section>
        <section className="dense-section">
          <SettingsHeading title={t('advancedBrowser.record')} icon={<AtlasIcon name="audio"/>}/>
          <AdvancedFields {...advanced} keys={[silence]}/>
          <small>{t('advancedBrowser.silenceHint')}</small>
        </section>
        <section className="dense-section" data-key="reprocess">
          <SettingsHeading title={t('retryPage.title')} icon={<AtlasIcon name="refresh"/>}/>
          <small>{t('workflow.reprocessHint')}</small>
        </section>
      </>}
      {technical && <section className="dense-section">
        <AdvancedFields {...advanced} view={view}/>
      </section>}
    </>}
  </WorkspacePage>
}
