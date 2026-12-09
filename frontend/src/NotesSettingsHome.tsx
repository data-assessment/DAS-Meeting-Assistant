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
    'home' | 'context' | 'advanced' | 'privacy' | 'audio' | 'onenote'
  >('home')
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
    [duration, setDuration] = useState('240')
  const [terms, setTerms] = useState<string[]>([]),
    [term, setTerm] = useState('')
  const [output, setOutput] = useState(''),
    [template, setTemplate] = useState('general')
  const [jira, setJira] = useState(false),
    [project, setProject] = useState('')
  const [retained, setRetained] = useState(false),
    [connected, setConnected] = useState(false)
  const [loaded, setLoaded] = useState(false),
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
    try {
      const [settings, context, audio, graph] = await Promise.all([
        api('/api/settings'),
        api('/api/notes/insights/next'),
        api('/api/notes/devices'),
        api('/api/graph/status'),
      ])
      const v = settings.values || {}
      setDuration(String(v.MAX_RECORDING_MINUTES ?? 240))
      setTerms(Array.isArray(v.STT_DICTIONARY) ? v.STT_DICTIONARY : [])
      setJira(v.JIRA_ENABLED === true || v.JIRA_ENABLED === 'true')
      setProject(String(v.JIRA_SERVICE_DESK_KEY || ''))
      setOutput(context.context?.outputLanguage || '')
      setTemplate(context.context?.template || 'general')
      setRetained(context.context?.retainTranscript === true)
      setDevices(audio.devices || [])
      setConnected(graph.connected === true)
      setLoaded(true)
      original.current = {
        duration: String(v.MAX_RECORDING_MINUTES ?? 240),
        jira: v.JIRA_ENABLED === true || v.JIRA_ENABLED === 'true',
        project: String(v.JIRA_SERVICE_DESK_KEY || ''),
        output: context.context?.outputLanguage || '',
        template: context.context?.template || 'general',
      }
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e))
    }
  }
  useEffect(() => {
    void load()
  }, [])
  async function save() {
    setBusy(true)
    setError('')
    setSaved(false)
    try {
      const values: Record<string, unknown> = {}
      if (duration !== original.current.duration)
        values.MAX_RECORDING_MINUTES = duration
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
      await load()
      p.refresh()
      setSaved(true)
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e))
    } finally {
      setBusy(false)
    }
  }
  async function returnHome() {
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
    setView('home')
  }
  async function reloadDevices() {
    try {
      setDevices((await api('/api/notes/devices')).devices || [])
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e))
    }
  }
  async function connect() {
    setBusy(true)
    try {
      await api('/api/sign-in', {})
      await load()
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e))
    } finally {
      setBusy(false)
    }
  }
  async function check() {
    try {
      setConnected((await api('/api/graph/status')).connected === true)
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e))
    }
  }
  const title = (key: string) => t(`denseSettings.${key}`)
  const row = (label: string, control: ReactNode) => (
    <label className="dense-row">
      {label}
      {isValidElement(control)
        ? cloneElement(control as ReactElement<{ 'aria-label': string }>, {
            'aria-label': label,
          })
        : control}
    </label>
  )
  if (view !== 'home')
    return (
      <div className="reference-settings">
        <button className="text-action" onClick={() => void returnHome()}>
          {title('backSettings')}
        </button>
        {view === 'context' ? (
          p.context
        ) : view === 'privacy' ? (
          p.privacy
        ) : view === 'onenote' ? (
          p.oneNote
        ) : view === 'audio' ? (
          <>
            <h1>{title('audio')}</h1>
            <p>{title('audioHint')}</p>
            {p.diagnostics}
            {row(
              title('microphone'),
              <select
                value={form.mic}
                onChange={(e) => setForm({ ...form, mic: e.target.value })}
              >
                <option value="">{title('default')}</option>
                {devices
                  .filter((d) => !d.loopback)
                  .map((d) => (
                    <option key={d.name}>{d.name}</option>
                  ))}
              </select>,
            )}
            {row(
              title('playbackDevice'),
              <select
                value={form.loopback}
                onChange={(e) => setForm({ ...form, loopback: e.target.value })}
              >
                <option value="">{title('default')}</option>
                {devices
                  .filter((d) => d.loopback)
                  .map((d) => (
                    <option key={d.name}>{d.name}</option>
                  ))}
              </select>,
            )}
            <button onClick={() => void reloadDevices()}>
              {t('settings.reloadDevices')}
            </button>
            <button onClick={() => void save()} disabled={busy || p.active}>
              {t('rename.save')}
            </button>
          </>
        ) : (
          p.advanced
        )}
      </div>
    )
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
      {p.active && <p className="notice">{t('settings.changeAfterMeeting')}</p>}
      <fieldset className="dense-section">
        <legend>{title('microsoft')}</legend>
        <div className="connection-dense">
          <span>● {title(connected ? 'connected' : 'disconnected')}</span>
          <button
            className="action"
            disabled={busy}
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
        <p className="fine">{title(connected ? 'available' : 'signInHint')}</p>
      </fieldset>
      <fieldset
        className="dense-section"
        disabled={!loaded || busy || p.active}
      >
        <legend>{title('meetingAudio')}</legend>
        {row(
          title('duration'),
          <input
            type="number"
            min="0"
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
          <select value={output} onChange={(e) => setOutput(e.target.value)}>
            <option value="">{t('insights.appLanguage')}</option>
            <option value="de">Deutsch</option>
            <option value="en">English</option>
          </select>,
        )}
        {row(
          title('template'),
          <select
            value={template}
            onChange={(e) => setTemplate(e.target.value)}
          >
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
          <button className="action" onClick={() => setView('advanced')}>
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
          <strong>{title(retained ? 'retentionOn' : 'retentionOff')}</strong>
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
          {busy ? t('common.pleaseWait') : t('rename.save')}
        </button>
      </div>
    </div>
  )
}
