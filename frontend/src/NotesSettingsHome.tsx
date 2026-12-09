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
} from 'react'
import { t } from './i18n'

type Props = {
  initialView?: 'home' | 'connections' | 'integrations'
  options: Record<string, string | boolean>
  active: boolean
  enabled: boolean
  autoStart: boolean
  refresh: () => void
  back: () => void
  context: ReactNode
  advanced: ReactNode
  privacy: ReactNode
  oneNote: ReactNode
  diagnostics: (onTranscript: () => void) => ReactNode
  transcript: ReactNode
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
export function NotesSettingsHome(p: Props) {
  const [view, setView] = useState<
    'home' | 'context' | 'connections' | 'advanced' | 'privacy' | 'audio' | 'audioText' | 'onenote'
  >(p.initialView === 'connections' ? 'connections' : 'home')
  const integrationGroup = useRef<HTMLFieldSetElement>(null)
  const opener = useRef<string | null>(null)
  function openDetail(next: typeof view) {
    if (view === 'home') opener.current = next
    setView(next)
  }
  const [form, setForm] = useState({
    language: String(p.options.language || 'de-DE'),
    mic: String(p.options.mic || ''),
    loopback: String(p.options.loopback || ''),
    captureLoopback: String(p.options.captureLoopback || 'true'),
  })
  const knownLanguages = ['de-DE,en-US', 'de-DE', 'en-US', 'fr-FR']
  const [customLanguage, setCustomLanguage] = useState(
    !knownLanguages.includes(form.language),
  )
  const [devices, setDevices] = useState<{ name: string; loopback: boolean }[]>(
    [],
  )
  const [automatic, setAutomatic] = useState(p.autoStart),
    [duration, setDuration] = useState('')
  const [terms, setTerms] = useState<string[]>([]),
    [term, setTerm] = useState('')
  const [output, setOutput] = useState(''),
    [template, setTemplate] = useState('general')
  const [jira, setJira] = useState(false),
    [project, setProject] = useState('')
  const [crm, setCrm] = useState(false)
  const [retained, setRetained] = useState(false)
  const [connection, setConnection] = useState<'checking' | 'connected' | 'disconnected' | 'failed'>('checking')
  const connectionRequest = useRef(0)
  const [loaded, setLoaded] = useState(false),
    [loadError, setLoadError] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [saved, setSaved] = useState(false)
  useEffect(() => {
    if (loaded && p.initialView === 'integrations') integrationGroup.current?.focus()
  }, [loaded, p.initialView])
  const original = useRef({
    duration: '240',
    jira: false,
    crm: false,
    project: '',
    output: '',
    template: 'general',
  })
  async function load() {
    setLoadError('')
    try {
      const [settings, context] = await Promise.all([
        api('/api/settings'),
        api('/api/notes/insights/next'),
      ])
      const v = settings.values || {}
      setDuration(String(v.MAX_RECORDING_MINUTES ?? 240))
      setTerms(Array.isArray(v.STT_DICTIONARY) ? v.STT_DICTIONARY : [])
      setJira(v.JIRA_ENABLED === true || v.JIRA_ENABLED === 'true')
      setCrm(v.CRM_ENABLED === true || v.CRM_ENABLED === 'true')
      setProject(String(v.JIRA_SERVICE_DESK_KEY || ''))
      setOutput(context.context?.outputLanguage || '')
      setTemplate(context.context?.template || 'general')
      setRetained(context.context?.retainTranscript === true)
      setLoaded(true)
      original.current = {
        duration: String(Number(v.MAX_RECORDING_MINUTES ?? 240)),
        crm: v.CRM_ENABLED === true || v.CRM_ENABLED === 'true',
        jira: v.JIRA_ENABLED === true || v.JIRA_ENABLED === 'true',
        project: String(v.JIRA_SERVICE_DESK_KEY || ''),
        output: context.context?.outputLanguage || '',
        template: context.context?.template || 'general',
      }
      return true
    } catch (e) {
      setLoadError(String(e instanceof Error ? e.message : e))
      return false
    }
  }
  useEffect(() => {
    void load()
    void check()
    let mounted = true
    api('/api/notes/devices').then(result => {
      if (mounted) setDevices(result.devices || [])
    }).catch(e => { if (mounted) setError(e.message) })
    return () => { mounted = false }
  }, [])
  async function save() {
    setBusy(true)
    setError('')
    setSaved(false)
    try {
      if (!duration.trim() || !Number.isSafeInteger(Number(duration)) || Number(duration) < 0) throw new Error(t('protocol.integerDuration'))
      const values: Record<string, unknown> = {}
      if (duration !== original.current.duration)
        values.MAX_RECORDING_MINUTES = String(Number(duration))
      if (crm !== original.current.crm) values.CRM_ENABLED = crm
      if (jira !== original.current.jira) values.JIRA_ENABLED = jira
      if (project !== original.current.project)
        values.JIRA_SERVICE_DESK_KEY = project
      if (term.trim()) {
        const latest = await api('/api/settings')
        values.STT_DICTIONARY = [
          ...(latest.values.STT_DICTIONARY || []),
          term.trim(),
        ]
      }
      if (Object.keys(values).length) await api('/api/settings', { values })
      await api('/api/notes/configure', { enabled: p.enabled, ...form })
      if (automatic !== p.autoStart)
        await api(`/api/auto-start/${automatic ? 'on' : 'off'}`, {})
      // Re-read before changing presentation preferences; never overwrite privacy choices with stale form state.
      if (
        output !== original.current.output ||
        template !== original.current.template
      ) {
        const current = await api('/api/notes/insights/next')
        await api('/api/notes/insights/next', {
          ...current.context,
          outputLanguage: output,
          template,
        })
      }
      setTerm('')
      const refreshed = await load()
      p.refresh()
      setSaved(refreshed)
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e))
    } finally {
      setBusy(false)
    }
  }
  async function returnHome() {
    if (view === 'home') return
    setView('home')
    if (!['context', 'privacy', 'advanced'].includes(view)) return
    try {
      const [settings, context] = await Promise.all([
        api('/api/settings'),
        api('/api/notes/insights/next'),
      ])
      if (view === 'advanced') {
        // Refresh overlapping fields without discarding edits already made on the home screen.
        const previous = original.current
        const v = settings.values || {}
        const next = {
          duration: String(Number(v.MAX_RECORDING_MINUTES ?? 240)),
          crm: v.CRM_ENABLED === true || v.CRM_ENABLED === 'true',
          jira: v.JIRA_ENABLED === true || v.JIRA_ENABLED === 'true',
          project: String(v.JIRA_SERVICE_DESK_KEY || ''),
        }
        setDuration(current => current === previous.duration ? next.duration : current)
        setCrm(current => current === previous.crm ? next.crm : current)
        setJira(current => current === previous.jira ? next.jira : current)
        setProject(current => current === previous.project ? next.project : current)
        original.current = {...previous,...next}
      }
      setTerms(
        Array.isArray(settings.values?.STT_DICTIONARY)
          ? settings.values.STT_DICTIONARY
          : [],
      )
      setRetained(context.context?.retainTranscript === true)
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e))
    }
  }
  async function connect() {
    setBusy(true)
    try {
      await api('/api/sign-in', {})
      await check()
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e))
    } finally {
      setBusy(false)
    }
  }
  async function check() {
    const request = ++connectionRequest.current
    setConnection('checking')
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
    privacy:p.privacy, audio:p.diagnostics(() => setView('audioText')), audioText:p.transcript, advanced:p.advanced, onenote:p.oneNote }
  if (view !== 'home') return <>
    <DetailBack key={view} label={view === 'audioText' ? t('detail.backAudio') : title('backSettings')}
      onBack={view === 'audioText' ? () => setView('audio') : () => void returnHome()} />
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
          <button className="action primary" disabled={!loaded || busy || p.active} onClick={() => void save()}>{t('rename.save')}</button>
        </div>
      </div>
      <nav className="settings-shortcuts" aria-label={t('navigation.settings')}>
        <button className="action" data-settings-detail="connections" onClick={() => openDetail('connections')}>{t('connections.title')}</button>
        <button className="action" data-settings-detail="advanced" onClick={() => openDetail('advanced')}>{t('detail.advancedTitle')}</button>
      </nav>
      {saved && <p role="status">{title('saved')}</p>}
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
          <button
            className="action"
            disabled={busy}
            onClick={() => void connect()}
          >
            {title('signIn')}
          </button>
        </div>
        <p className="fine">{connection === 'connected' ? title('available') : connection === 'disconnected' ? title('signInHint') : '\u00a0'}</p>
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
            onChange={(e) => setDuration(e.target.value)}
          />,
        )}
        {row(
          title('recognition'),
          <select
            value={customLanguage ? 'other' : form.language}
            onChange={(e) => {
              setCustomLanguage(e.target.value === 'other')
              if (e.target.value !== 'other')
                setForm({ ...form, language: e.target.value })
            }}
          >
            {[
              ['de-DE,en-US', 'Deutsch + English'],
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
              onChange={(e) => setForm({ ...form, language: e.target.value })}
            />,
          )}
        {row(
          title('microphone'),
          <select
            value={form.mic}
            onChange={(e) => setForm({ ...form, mic: e.target.value })}
          >
            <option value="">{title('default')}</option>
            {form.mic && !devices.some(d => !d.loopback && d.name === form.mic) && <option value={form.mic}>{form.mic}</option>}
            {devices
              .filter((d) => !d.loopback)
              .map((d) => (
                <option key={d.name}>{d.name}</option>
              ))}
          </select>,
        )}
        {row(
          title('playback'),
          <input
            type="checkbox"
            checked={form.captureLoopback === 'true'}
            onChange={(e) =>
              setForm({
                ...form,
                captureLoopback: e.target.checked ? 'true' : 'false',
              })
            }
          />,
        )}
        {row(
          title('auto'),
          <input
            type="checkbox"
            checked={automatic}
            onChange={(e) => setAutomatic(e.target.checked)}
          />,
        )}
        <button className="text-action" data-settings-detail="audio" onClick={() => openDetail('audio')}>
          {title('audio') + ' →'}
        </button>
      </fieldset>
      <fieldset className="dense-section" disabled={!loaded || busy}>
        <legend>{title('termsSummary')}</legend>
        <div className="chip-terms">
          {terms.map((v, i) => (
            <span key={i}>{v}</span>
          ))}
        </div>
        {row(
          title('addTerm'),
          <input
            value={term}
            placeholder={title('termHint')}
            onChange={(e) => setTerm(e.target.value)}
          />,
        )}
        {row(
          title('notesLanguage'),
          <select value={loaded ? output : 'pending'} onChange={(e) => setOutput(e.target.value)}>
            {!loaded && <option value="pending" hidden />}
            <option value="">{t('insights.appLanguage')}</option>
            <option value="de">Deutsch</option>
            <option value="en">English</option>
          </select>,
        )}
        {row(
          title('template'),
          <select
            value={loaded ? template : ''}
            onChange={(e) => setTemplate(e.target.value)}
          >
            {!loaded && <option value="" hidden />}
            {['project', 'general', 'customer', 'decisions'].map((v) => (
              <option key={v} value={v}>
                {t(`insights.templates.${v}`)}
              </option>
            ))}
          </select>,
        )}
        <button className="text-action" data-settings-detail="context" onClick={() => openDetail('context')}>
          {title('company') + ' →'}
        </button>
      </fieldset>
      <fieldset
        className="dense-section"
        disabled={!loaded || busy || p.active}
        ref={integrationGroup} tabIndex={-1}
      >
        <legend>{title('connections')}</legend>
        {row(
          title('jira'),
          <input
            type="checkbox"
            checked={jira}
            ref={input => { if (input) input.indeterminate = !loaded }}
            onChange={(e) => setJira(e.target.checked)}
          />,
        )}
        {row(
          title('projectKey'),
          <input
            value={project}
            onChange={(e) => setProject(e.target.value)}
          />,
        )}
        {row(title('offerCRM'), <input type="checkbox" checked={crm}
          ref={input => { if (input) input.indeterminate = !loaded }} onChange={e => setCrm(e.target.checked)} />)}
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
        <div className="dense-row">
          <span>{title('fullTranscript')}</span>
          <strong>{loaded && title(retained ? 'retentionOn' : 'retentionOff')}</strong>
        </div>
        <button className="text-action" data-settings-detail="privacy" onClick={() => openDetail('privacy')}>
          {title('retention') + ' →'}
        </button>
      </fieldset>


    </div>
  )
}
