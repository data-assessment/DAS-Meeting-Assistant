import { ConnectionsPage } from './ConnectionsPage'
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
  initialView?: 'home' | 'connections'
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
  diagnostics: ReactNode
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
    'home' | 'context' | 'connections' | 'advanced' | 'privacy' | 'audio' | 'onenote'
  >(p.initialView || 'home')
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
  const [retained, setRetained] = useState(false)
  const [connection, setConnection] = useState<'checking' | 'connected' | 'disconnected' | 'failed'>('checking')
  const connectionRequest = useRef(0)
  const [loaded, setLoaded] = useState(false),
    [loadError, setLoadError] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [saved, setSaved] = useState(false)
  const original = useRef({
    duration: '240',
    jira: false,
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
      setProject(String(v.JIRA_SERVICE_DESK_KEY || ''))
      setOutput(context.context?.outputLanguage || '')
      setTemplate(context.context?.template || 'general')
      setRetained(context.context?.retainTranscript === true)
      setLoaded(true)
      original.current = {
        duration: String(Number(v.MAX_RECORDING_MINUTES ?? 240)),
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
  const withBack = (element: ReactNode) => isValidElement(element) ? cloneElement(element as ReactElement<{back:()=>void}>, {back:()=>void returnHome()}) : element
  if (view !== 'home') return <>
    {view==='connections'?<ConnectionsPage advanced={()=>setView('advanced')}/>:view === 'context' ? withBack(p.context) : view === 'privacy' ? p.privacy : view === 'audio' ? withBack(p.diagnostics) : view==='advanced'?p.advanced:view==='onenote'?p.oneNote:<><button className="text-action" onClick={()=>void returnHome()}>{title('backSettings')}</button>{view === 'onenote' ? p.oneNote : p.advanced}</>}
  </>
  return (
    <div className="reference-settings">
      <div className="page-heading">
        <h1>{t('navigation.settings')}</h1>
      </div>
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
        <button className="text-action" onClick={() => setView('audio')}>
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
        <button className="text-action" onClick={() => setView('context')}>
          {title('company') + ' →'}
        </button>
      </fieldset>
      <fieldset
        className="dense-section"
        disabled={!loaded || busy || p.active}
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
        <div className="dense-row">
          <span>Dynamics 365</span>
          <button className="action" onClick={() => setView('connections')}>
            {title('manage')}
          </button>
        </div>
        <div className="dense-row">
          <span>{title('oneNote')}</span>
          <button className="action" onClick={() => setView('onenote')}>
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
        <button className="text-action" onClick={() => setView('privacy')}>
          {title('retention') + ' →'}
        </button>
      </fieldset>
      {saved && <p role="status">{title('saved')}</p>}
      <div className="bottom-actions">
        <button className="action" onClick={p.back}>
          {t('workspace.back')}
        </button>
        <button
          className="action primary"
          disabled={!loaded || busy || p.active}
          onClick={() => void save()}
        >
          {t('rename.save')}
        </button>
      </div>
    </div>
  )
}
