import { ConnectionsPage } from './ConnectionsPage'
import { DetailBack } from './DetailBack'
import {
  cloneElement,
  isValidElement,
  useEffect,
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
export type SettingsEdits = Partial<MeetingPreferences>
type Props = {
  edits: SettingsEdits
  setEdits: Dispatch<SetStateAction<SettingsEdits>>
  initialView?: 'home' | 'connections' | 'integrations'
  options: Record<string, string | boolean>
  active: boolean
  enabled: boolean
  autoStart: boolean
  refresh: () => Promise<void>
  back: () => void
  context: ReactNode
  openAzure: () => void
  advanced: ReactNode
  oneNote: ReactNode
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
export function ProtocolPreferences({ outputLanguage, template, onLanguage, onTemplate, disabled }: {
  outputLanguage: string; template: string; disabled?: boolean
  onLanguage: (value: string) => void; onTemplate: (value: string) => void
}) {
  return <>
    <label className="dense-row">{t('denseSettings.notesLanguage')}
      <select aria-label={t('denseSettings.notesLanguage')} value={outputLanguage} disabled={disabled} onChange={e => onLanguage(e.target.value)}>
        <option value="">{t('navigation.appLanguage')}</option>
        <option value="de">Deutsch</option><option value="en">English</option>
      </select>
    </label>
    <label className="dense-row">{t('denseSettings.template')}
      <select aria-label={t('denseSettings.template')} value={template} disabled={disabled} onChange={e => onTemplate(e.target.value)}>
        {['general', 'project', 'customer', 'decisions'].map(value =>
          <option key={value} value={value}>{t(`insights.templates.${value}`)}</option>)}
      </select>
    </label>
  </>
}

export function NotesSettingsHome(p: Props) {
  const [view, setView] = useState<
    'home' | 'context' | 'connections' | 'advanced' | 'onenote'
  >(p.initialView === 'connections' ? 'connections' : 'home')
  const integrationGroup = useRef<HTMLFieldSetElement>(null)
  const opener = useRef<string | null>(null)
  function openDetail(next: typeof view) {
    if (view === 'home') opener.current = next
    setView(next)
  }
  const [storedDuration, setStoredDuration] = useState('')
  const changes = p.edits
  const stored: MeetingPreferences = {
    language: String(p.options.language || 'auto'),
    outputLanguage: String(p.options.outputLanguage || ''),
    template: String(p.options.template || 'general'),
    mic: String(p.options.mic || ''),
    loopback: String(p.options.loopback || ''),
    captureLoopback: String(p.options.captureLoopback || 'true'),
    automatic: p.autoStart,
    duration: storedDuration,
  }
  const form = {...stored, ...changes}
  const {automatic, duration} = form
  const dirty = Object.keys(changes).some(key => {
    const field = key as keyof MeetingPreferences
    return form[field] !== stored[field]
  })
  function change<K extends keyof MeetingPreferences>(field: K, value: MeetingPreferences[K]) {
    p.setEdits(previous => {
      const next = {...previous}
      if (value === stored[field]) delete next[field]
      else next[field] = value
      return next
    })
    setSaved(false)
  }
  const knownLanguages = ['auto', 'de-DE', 'en-US', 'fr-FR']
  const [customLanguage, setCustomLanguage] = useState(
    !knownLanguages.includes(form.language),
  )
  const [devices, setDevices] = useState<{ name: string; loopback: boolean }[]>(
    [],
  )
  const [connection, setConnection] = useState<'checking' | 'connected' | 'disconnected' | 'failed'>('checking')
  const [deviceAttempt, reloadDevices] = useState(0)
  const [serviceChecked, setServiceChecked] = useState(false)
  const [username, setUsername] = useState('')
  const connectionRequest = useRef(0)
  const [loaded, setLoaded] = useState(false),
    [loadError, setLoadError] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [saved, setSaved] = useState(false)
  useEffect(() => {
    if (loaded && p.initialView === 'integrations') integrationGroup.current?.focus()
  }, [loaded, p.initialView])
  async function load() {
    setLoadError('')
    try {
      const settings = await api('/api/settings')
      const v = settings.values || {}
      setStoredDuration(String(Number(v.MAX_RECORDING_MINUTES ?? 240)))
      setLoaded(true)
      return true
    } catch (e) {
      setLoadError(String(e instanceof Error ? e.message : e))
      return false
    }
  }
  useEffect(() => {
    void load()
    void check()
  }, [])
  useEffect(() => {
    let mounted = true
    api('/api/notes/devices').then(result => {
      if (mounted) setDevices(result.devices || [])
    }).catch(e => { if (mounted) setError(e.message) })
    return () => { mounted = false }
  }, [deviceAttempt])
  async function save() {
    setBusy(true)
    setError('')
    setSaved(false)
    try {
      if (!duration.trim() || !Number.isSafeInteger(Number(duration)) || Number(duration) < 0) throw new Error(t('protocol.integerDuration'))
      if (duration !== storedDuration)
        await api('/api/settings', {values: {MAX_RECORDING_MINUTES: String(Number(duration))}})
      const {duration: _duration, automatic: _automatic, ...preferences} = form
      await api('/api/notes/configure', {enabled: p.enabled, ...preferences})
      if (automatic !== p.autoStart) await api(`/api/auto-start/${automatic ? 'on' : 'off'}`, {})
      await p.refresh()
      if (await load()) {
        p.setEdits(pending => {
          const remaining = {...pending}
          for (const key of Object.keys(changes) as (keyof MeetingPreferences)[]) {
            if (pending[key] === changes[key]) delete remaining[key]
          }
          return remaining
        })
        setSaved(true)
      }
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e))
    } finally {
      setBusy(false)
    }
  }
  async function returnHome() {
    if (view === 'home') return
    setView('home')
    if (view !== 'advanced') return
    try {
      const settings = await api('/api/settings')
      setStoredDuration(String(Number(settings.values?.MAX_RECORDING_MINUTES ?? 240)))
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e))
    }
  }
  async function accountAction(action: 'sign-in' | 'switch' | 'sign-out') {
    setBusy(true)
    setError('')
    try {
      await api(action === 'sign-in' ? '/api/sign-in' : `/api/notes/account/${action}`, {})
      await check()
      p.refresh()
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e))
    } finally {
      setBusy(false)
    }
  }
  async function checkService() {
    setBusy(true); setError(''); setServiceChecked(false)
    try {
      await api('/api/notes/check-access', {})
      setServiceChecked(true)
      p.refresh()
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  async function check() {
    const request = ++connectionRequest.current
    setConnection('checking')
    void api('/api/notes/account').then(account => {
      if (request === connectionRequest.current) setUsername(account.username || '')
    }).catch(() => { if (request === connectionRequest.current) setUsername('') })
    try {
      const { connected } = await api('/api/graph/status')
      if (request === connectionRequest.current) setConnection(connected === true ? 'connected' : 'disconnected')
    } catch {
      if (request === connectionRequest.current) setConnection('failed')
    }
  }
  const title = (key: string) => t(`denseSettings.${key}`)
  useEffect(() => {
    if (view === 'home' && opener.current) {
      const key = opener.current
      if (key) document.querySelector<HTMLElement>(`.reference-settings [data-settings-detail="${key}"]`)?.focus()
      opener.current = null
    }
  }, [view])
  const row = (label: string, control: ReactNode) => (
    <label className="dense-row">
      {label}
      {isValidElement(control)
        ? cloneElement(control as ReactElement<{ 'aria-label': string; disabled?: boolean }>, {
            'aria-label': label, disabled:p.active,
          })
        : control}
    </label>
  )
  useEffect(() => {
    const home = (event: Event) => {
      if ((event as CustomEvent).detail === 'connections') setView('connections')
      else void returnHome()
    }
    window.addEventListener('notes:settings-home', home)
    return () => window.removeEventListener('notes:settings-home', home)
  }, [view])
  const detail = { context:p.context, connections:<ConnectionsPage advanced={()=>setView('advanced')}/>,
    advanced:p.advanced, onenote:p.oneNote }
  if (view !== 'home') return <>
    <DetailBack key={view} label={title('backSettings')}
      onBack={() => void returnHome()} />
    {p.active && (view === 'advanced' || view === 'connections') ? <>
      <p className="notice">{t('settings.changeAfterMeeting')}</p>
      <fieldset disabled className="settings-readonly">{detail[view]}</fieldset>
    </> : detail[view]}
  </>
  return (
    <div className="reference-settings">
      <div className="page-heading compact-page-heading">
        <h1>{t('navigation.settings')}</h1>
        <div className="heading-actions">
          <button className="action" onClick={p.back}>{t('workspace.back')}</button>
          <button className="action primary" disabled={!loaded || busy || p.active || !dirty} onClick={() => void save()}>{t('rename.save')}</button>
        </div>
      </div>
      <nav className="settings-shortcuts" aria-label={t('navigation.settings')}>
        <button className="action" data-settings-detail="connections" onClick={() => openDetail('connections')}>{t('connections.title')}</button>
        <button className="action" data-settings-detail="advanced" onClick={() => openDetail('advanced')}>{t('detail.advancedTitle')}</button>
      </nav>
      {p.options.managed !== true && <button className="text-action" onClick={p.openAzure}>{t('detail.azureRecording')}</button>}
      {saved && !dirty && <p role="status">{title('saved')}</p>}
      {error && (
        <p role="alert" className="notice">
          {error}
        </p>
      )}
      {loadError && <p role="alert" className="notice">
        {loadError} <button className="action" onClick={() => void load()}>{t('common.retry')}</button>
      </p>}
      {p.active && <p className="notice">{t('settings.changeAfterMeeting')}</p>}
      <fieldset className="dense-section">
        <legend>{title('microsoft')}</legend>
        <div className="connection-dense">
          <span role="status">{connection === 'checking'
            ? <><span className="notes-spinner" aria-hidden="true" /><span className="sr-only">{t('advancedText.checkingMicrosoftGraphsignin')}</span></>
            : connection === 'failed' ? title('checkFailed') : '● ' + title(connection)}</span>
          <button
            className="action"
            disabled={busy || connection === 'checking'}
            onClick={() => void check()}
          >
            {title('check')}
          </button>
          {(username || connection === 'connected') ? <>
            <button className="action" disabled={busy || p.active} onClick={() => void accountAction('switch')}>{title('switchAccount')}</button>
            <button className="action" disabled={busy || p.active} onClick={() => void accountAction('sign-out')}>{title('signOut')}</button>
          </> : <button className="action" disabled={busy || p.active || connection === 'checking'} onClick={() => void accountAction('sign-in')}>{title('connectAccount')}</button>}
        </div>
        {p.options.managed === true && <button className="text-action" disabled={p.active || busy} onClick={() => void checkService()}>{t('settings.checkDasConnection')}</button>}
        {serviceChecked && <p role="status">{t('setup.ready')}</p>}
        <p className="fine">{username || (connection === 'connected' ? title('available') : connection === 'disconnected' ? title('signInHint') : '\u00a0')}</p>
      </fieldset>
      <fieldset
        className="dense-section"
        disabled={!loaded || busy}
      >
        <legend>{title('meetingAudio')}</legend>
        {row(
          title('duration'),
          <input
            type="number"
            min="0"
            step="1"
            value={duration}
            onChange={(e) => change('duration', e.target.value)}
          />,
        )}
        {row(
          title('recognition'),
          <select
            title={!customLanguage && form.language === 'auto' ? t('settings.autoLanguages') : undefined}
            value={customLanguage ? 'other' : form.language}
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
              ['fr-FR', 'Français'],
            ].map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
            {p.options.managed === true && customLanguage && <option value="other">{form.language}</option>}
            {p.options.managed !== true && (
              <option value="other">{t('settings.languages.other')}</option>
            )}
          </select>,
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
        {(['mic', 'loopback'] as const).map(source => {
          const value = form[source]
          const label = source === 'mic' ? title('microphone') : t('settings.teamsPlayback')
          const choices = devices.filter(d => d.loopback === (source === 'loopback'))
          return <label className="dense-row" key={source}>
            {label}
            <select aria-label={label} value={value} disabled={p.active || (source === 'loopback' && form.captureLoopback === 'false')}
              onChange={event => change(source, event.target.value)}>
              <option value="">{title('default')}</option>
              {value && !choices.some(d => d.name === value) && <option value={value}>{value}{t('settings.currentlyUnavailable')}</option>}
              {choices.map(d => <option key={d.name} value={d.name}>{d.name}</option>)}
            </select>
          </label>
        })}
        <button className="text-action" disabled={p.active} onClick={() => reloadDevices(n => n + 1)}>{t('settings.reloadDevices')}</button>
        {row(
          title('playback'),
          <input
            type="checkbox"
            checked={form.captureLoopback === 'true'}
            onChange={(e) =>
              change('captureLoopback', e.target.checked ? 'true' : 'false')
            }
          />,
        )}
        {row(
          title('auto'),
          <input
            type="checkbox"
            checked={automatic}
            onChange={(e) => change('automatic', e.target.checked)}
          />,
        )}
      </fieldset>
      <fieldset className="dense-section" disabled={!loaded || busy}>
        <legend>{title('termsSummary')}</legend>
        <ProtocolPreferences outputLanguage={form.outputLanguage} template={form.template} disabled={p.active}
          onLanguage={outputLanguage => change('outputLanguage', outputLanguage)}
          onTemplate={template => change('template', template)} />
        <button className="text-action" data-settings-detail="context" onClick={() => openDetail('context')}>
          {title('company') + ' →'}
        </button>
      </fieldset>
      <fieldset
        className="dense-section"
        disabled={!loaded || busy}
        ref={integrationGroup} tabIndex={-1}
      >
        <legend>{title('connections')}</legend>
        <div className="dense-row">
          <span>{title('oneNote')}</span>
          <button className="action" data-settings-detail="onenote" onClick={() => openDetail('onenote')}>
            {title('select')}
          </button>
        </div>
      </fieldset>
      <fieldset className="dense-section">
        <legend>{title('privacy')}</legend>
        <div className="dense-row">
          <span>{title('stored')}</span>
          <strong>{title('minutesTasks')}</strong>
        </div>
      </fieldset>


    </div>
  )
}
