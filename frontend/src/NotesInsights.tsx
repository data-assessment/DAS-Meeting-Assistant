import { useEffect, useRef, useState } from 'react'
import { t } from './i18n'

type Context = { project: string; background: string; agenda: string; vocabulary: string; template: string; retainEvidence: boolean }
type Segment = { id: string; source: string; speaker: string; seconds: number; text: string }
type Evidence = { target: string; segmentId: string; quote: string; seconds: number; source: string; taskId?: string }
type Insights = { context: Context; editable: boolean; segments?: Segment[]; evidence?: Evidence[];
  diagnostics?: { recognitionLanguage: string; phase: string; segmentCount: number; lastSpeechSeconds: number | null; warning: string;
    devices: { source: string; device: string; dbfs: number; receiving: boolean }[] } }
const timestamp = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

export function NotesInsights({ id, visible = true, sourceRequest }: { id: string; visible?: boolean; sourceRequest?: { taskId: string; sequence: number } }) {
  const root = useRef<HTMLDetailsElement>(null)
  const sourcePanel = useRef<HTMLElement>(null)
  const [target, setTarget] = useState('')
  const [data, setData] = useState<Insights | null>(null)
  const [form, setForm] = useState<Context | null>(null)
  const [open, setOpen] = useState(false), [transcript, setTranscript] = useState(false)
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [dirty, setDirty] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [saved, setSaved] = useState(false)
  useEffect(() => {
    if (sourceRequest) { setOpen(true); setTarget(sourceRequest.taskId); root.current?.scrollIntoView({ block: 'start' }) }
  }, [sourceRequest])
  useEffect(() => {
    if (sourceRequest && open && data) sourcePanel.current?.focus()
  }, [sourceRequest, open, !!data])
  useEffect(() => {
    if (!visible || !open) return
    let active = true
    async function poll() {
      try {
        const response = await fetch(`/api/notes/insights/${id}?transcript=${transcript}`, { cache: 'no-store' })
        if (!response.ok) throw new Error(t('insights.loadFailed'))
        const value = await response.json()
        if (!value.ok || !value.context) throw new Error(t('insights.loadFailed'))
        if (active) { setData(value); setForm(old => old ?? value.context); setLoadError('') }
      } catch (e) { if (active) { setData(null); setLoadError(e instanceof Error ? e.message : t('insights.loadFailed')) } }
    }
    void poll()
    const timer = window.setInterval(poll, 2000)
    return () => { active = false; window.clearInterval(timer) }
  }, [id, open, transcript, visible])
  useEffect(() => { if (!visible) { setData(null); setTranscript(false); setOpen(false) } }, [visible])
  async function save() {
    setBusy(true); setError(''); setSaved(false)
    try {
      const response = await fetch(`/api/notes/insights/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) })
      const result = await response.json()
      if (!response.ok || !result.ok) throw new Error(result.error || t('insights.saveFailed'))
      setDirty(false); setSaved(true)
    } catch (e) { setError(e instanceof Error ? e.message : t('insights.saveFailed')) }
    finally { setBusy(false) }
  }
  function change(patch: Partial<Context>) { setForm(old => old ? { ...old, ...patch } : old); setDirty(true); setSaved(false) }
  async function forget() {
    setBusy(true)
    try {
      const response = await fetch(`/api/notes/insights/${id}/forget-evidence`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      if (!response.ok) throw new Error(t('insights.saveFailed'))
      setForm(old => old ? { ...old, retainEvidence: false } : old)
      setData(old => old ? { ...old, context: { ...old.context, retainEvidence: false }, evidence: [] } : old)
    } catch (e) { setError(e instanceof Error ? e.message : t('insights.saveFailed')) }
    finally { setBusy(false) }
  }
  const d = data?.diagnostics
  const evidence = data?.evidence?.filter(e => !target || e.taskId === target) || []
  return <details ref={root} className="notes-insights" open={open} onToggle={e => { setOpen(e.currentTarget.open); if (!e.currentTarget.open) { setData(null); setTranscript(false) } }}>
    <summary>{t(id === 'next' ? 'insights.next' : 'insights.title')}</summary>
    {open && <>
      {error && <p role="alert">{error}</p>}
      {loadError && <p role="alert">{loadError}</p>}
      {form && <fieldset disabled={busy || !data?.editable}>
        <legend>{t('insights.context')}</legend>
        <p>{t(id === 'next' ? 'insights.nextHint' : 'insights.contextHint')}</p>
        {(['project', 'background', 'agenda', 'vocabulary'] as const).map(key => <label key={key}>{t(`insights.${key}`)}
          <textarea value={form[key]} maxLength={{ project: 200, background: 4000, agenda: 2000, vocabulary: 2000 }[key]} onChange={e => change({ [key]: e.target.value })} />
        </label>)}
        <label>{t('insights.template')}<select aria-label={t('insights.template')} value={form.template} onChange={e => change({ template: e.target.value })}>
          {['general', 'project', 'customer', 'decisions'].map(value => <option key={value} value={value}>{t(`insights.templates.${value}`)}</option>)}
        </select></label>
        <label className="insights-check"><input type="checkbox" checked={form.retainEvidence} onChange={e => change({ retainEvidence: e.target.checked })} />{t('insights.retain')}</label>
        <p>{t('insights.privacy')}</p>
        <button disabled={!dirty} onClick={() => void save()}>{t('insights.save')}</button>
        {dirty && <span role="status">{t('insights.unsaved')}</span>}
        {saved && <span role="status">{t('insights.saved')}</span>}
      </fieldset>}
      {d && <section aria-label={t('insights.diagnostics')}>
        <h3>{t('insights.diagnostics')}</h3>
        <p>{t('insights.language')}: {d.recognitionLanguage || '—'}</p>
        {d.devices.map(device => <div key={device.source}>
          <strong>{t(`insights.${device.source}`)}</strong>: {device.device || '—'} · {t(device.receiving ? 'insights.receiving' : 'insights.noFrames')}
          <meter aria-label={t(`insights.${device.source}`)} min={-100} max={0} value={device.dbfs} /> {Math.round(device.dbfs)} dBFS
        </div>)}
        <p>{t('insights.recognized')}: {d.segmentCount} · {t('insights.lastSpeech')}: {d.lastSpeechSeconds === null ? '—' : timestamp(d.lastSpeechSeconds)}</p>
        <p>{t('insights.mixExplanation')}</p>
        {d.warning && <p role="alert">{d.warning}</p>}
        <label className="insights-check"><input type="checkbox" checked={transcript} onChange={e => { setTranscript(e.target.checked); setData(old => old ? { ...old, segments: [] } : old) }} />{t('insights.showTranscript')}</label>
        {transcript && <div className="insights-transcript" aria-label={t('insights.showTranscript')}>
          <p>{t('insights.transient')}</p>
          {!data?.segments?.length && <p>{t('insights.noTranscript')}</p>}
          {data?.segments?.map(s => <p key={s.id}><strong>{timestamp(s.seconds)} · {s.speaker} · {t(`insights.${s.source}`)}</strong><br /><span>{s.text}</span></p>)}
        </div>}
      </section>}
      {id !== 'next' && <section ref={sourcePanel} tabIndex={-1}><h3>{t('insights.evidence')}</h3><p>{t('insights.evidenceHint')}</p>
        {data?.context.retainEvidence && <button disabled={busy} onClick={() => void forget()}>{t('insights.forget')}</button>}
        {target && <button onClick={() => setTarget('')}>{t('insights.allSources')}</button>}
        {!evidence.length && <p>{t('insights.noEvidence')}</p>}
        {evidence.map((e, i) => <blockquote key={i}><strong>{e.target === 'decisions' ? t('insights.templates.decisions') : e.target}</strong>
          <p>{e.quote}</p><small>{e.segmentId} · {timestamp(e.seconds)} · {t(`insights.${e.source}`)}</small></blockquote>)}
      </section>}
    </>}
  </details>
}
