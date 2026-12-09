import { AtlasIcon } from './AtlasIcon'
import { EmptyStateIcon } from './EmptyStateIcon'
import { useEffect, useRef, useState } from 'react'
import { t } from './i18n'

type Context = { project: string; background: string; agenda: string; vocabulary: string; template: string; retainEvidence: boolean; retainTranscript?: boolean; outputLanguage?: string; includeTranscriptInOneNote?: boolean }
type Segment = { id: string; source: string; speaker: string; seconds: number; text: string }
type Evidence = { target: string; segmentId: string; quote: string; seconds: number; source: string; taskId?: string }
type Insights = { privacyPolicy?: {retentionAllowed: boolean; retentionDays: number}; privacyEpoch?: number; retentionDeadline?: number; context: Context; editable: boolean; segments?: Segment[]; evidence?: Evidence[];
  diagnostics?: { recognitionLanguage: string; phase: string; segmentCount: number; lastSpeechSeconds: number | null; warning: string;
    devices: { source: string; device: string; dbfs: number; receiving: boolean }[] } }
const timestamp = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

export function NotesInsights({ id, visible = true, sourceRequest, initiallyOpen = false, view = 'full', onPrivacy, onProtocol }: { id: string; view?: 'full' | 'transcript'; onPrivacy?:()=>void; onProtocol?:()=>void; visible?: boolean; initiallyOpen?: boolean; sourceRequest?: { taskId: string; sequence: number } }) {
  const root = useRef<HTMLDetailsElement>(null)
  const sourcePanel = useRef<HTMLElement>(null)
  const generation = useRef(0)
  const epoch = useRef<number | undefined>(undefined)
  function clearCopies() { generation.current++; setTransformed(''); setCorrected('') }
  const [target, setTarget] = useState('')
  const [search, setSearch] = useState('')
  const [transformed, setTransformed] = useState('')
  const [corrected, setCorrected] = useState('')
  const [data, setData] = useState<Insights | null>(null)
  const [form, setForm] = useState<Context | null>(null)
  const [open, setOpen] = useState(initiallyOpen || view === 'transcript'), [transcript, setTranscript] = useState(view === 'transcript')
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
    let active = true, polling = false
    async function poll() {
      if (polling) return
      polling = true
      try {
        const response = await fetch(`/api/notes/insights/${id}?transcript=${transcript}`, { cache: 'no-store' })
        if (!response.ok) throw new Error(t('insights.loadFailed'))
        const value = await response.json()
        if (!value.ok || !value.context) throw new Error(t('insights.loadFailed'))
        if (active) {
          if (epoch.current !== value.privacyEpoch || (transcript && !value.segments?.length)) clearCopies()
          epoch.current = value.privacyEpoch
          setData(value); setForm(old => old ?? value.context); setLoadError('') }
      } catch (e) { if (active) { clearCopies(); setData(null); setLoadError(e instanceof Error ? e.message : t('insights.loadFailed')) } }
      finally { polling = false }
    }
    void poll()
    const timer = window.setInterval(poll, 2000)
    return () => { active = false; window.clearInterval(timer) }
  }, [id, open, transcript, visible])
  useEffect(() => { if (!visible) { clearCopies(); setData(null); setTranscript(false); setOpen(false) } }, [visible])
  useEffect(() => () => { generation.current++ }, [id])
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
  async function transform(operation: string, language = 'en') {
    clearCopies(); const requestGeneration = generation.current
    setBusy(true); setError('')
    try {
      const response = await fetch(`/api/notes/insights/${id}/transform`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operation, language }) })
      const value = await response.json()
      if (!response.ok || !value.ok) throw new Error(value.error || t('insights.saveFailed'))
      if (requestGeneration !== generation.current) return
      setCorrected(value.correctedText || '')
      setTransformed(value.text || value.corrections.map((c: {segmentId: string; from: string; to: string}) => `${c.segmentId}: ${c.from} → ${c.to}`).join('\n') || t('insights.noCorrections'))
    } catch (e) { setError(e instanceof Error ? e.message : t('insights.saveFailed')) }
    finally { setBusy(false) }
  }
  async function deleteTranscript() {
    setBusy(true)
    try {
      const response = await fetch(`/api/notes/insights/${id}/forget-transcript`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'})
      if (!response.ok || !(await response.json()).ok) throw new Error(t('insights.saveFailed'))
      setData(old => old ? {...old, segments: [], context: {...old.context, retainTranscript: false}} : old)
      clearCopies()
      setForm(old => old ? {...old, retainTranscript: false, includeTranscriptInOneNote: false} : old)
    } catch (e) {setError(e instanceof Error ? e.message : t('insights.saveFailed'))}
    finally {setBusy(false)}
  }
  if (view === 'transcript') return <div className="mock-detail transcript-page">
    <div className="page-heading"><h1>{t('transcriptView.title')}</h1></div>
    {error && <p role="alert">{error}</p>}{loadError && <p role="alert">{loadError}</p>}
    {!data ? <p role="status">{loadError || t('common.pleaseWait')}</p> : !data.segments?.length ? <section className="surface empty-state"><EmptyStateIcon /><h2>{t('transcriptView.empty')}</h2><p>{t('transcriptView.emptyHint')}</p>{onProtocol&&<button className="action primary" onClick={onProtocol}>{t('transcriptView.toProtocol')}</button>}</section> : <>
      <div className="notice"><AtlasIcon name="shield" /><span>{t(data.context.retainTranscript?'insights.retained':'transcriptView.transient')}</span></div>
      <section className="surface"><div className="search-row"><label className="grow">{t('transcriptView.search')}<input placeholder={t('transcriptView.searchHint')} value={search} onChange={e=>setSearch(e.target.value)}/></label><button className="action" onClick={()=>void navigator.clipboard.writeText((data.segments||[]).map(s=>`${timestamp(s.seconds)} ${s.speaker}: ${s.text}`).join('\n')).catch(()=>setError(t('insights.copyFailed')))}>{t('toolUI.copy')}</button></div>
        <div className="transcript-lines">{data.segments.filter(s=>`${s.speaker} ${s.text}`.toLocaleLowerCase().includes(search.toLocaleLowerCase())).map(s=><article key={s.id}><span className="timestamp">{timestamp(s.seconds)}</span><div><h3>{s.speaker+' '}<span>{'· '+t(`insights.${s.source}`)}</span></h3><p>{s.text}</p></div></article>)}</div>
      </section><div className="actions"><button className="action" disabled={busy} onClick={()=>void transform('translate','en')}>{t('transcriptView.translate')}</button><button className="action" disabled={busy} onClick={()=>void transform('correct')}>{t('transcriptView.correct')}</button>{onPrivacy&&<button className="text-action" onClick={onPrivacy}>{t('transcriptView.privacy')}</button>}</div>
      {transformed&&<section className="surface"><p>{t('insights.transformedHint')}</p><pre>{transformed}</pre><button className="action" onClick={()=>void navigator.clipboard.writeText(transformed).catch(()=>setError(t('insights.copyFailed')))}>{t('insights.copyResult')}</button></section>}
      {corrected&&<section className="surface"><h2>{t('insights.correctedPreview')}</h2><pre>{corrected}</pre></section>}
    </>}
  </div>
  const d = data?.diagnostics
  const evidence = data?.evidence?.filter(e => !target || e.taskId === target) || []
  return <details ref={root} className="notes-insights" open={open} onToggle={e => { setOpen(e.currentTarget.open); if (!e.currentTarget.open) { clearCopies(); setData(null); setTranscript(false) } }}>
    <summary>{t(id === 'next' ? 'insights.next' : 'insights.title')}</summary>
    {open && <>
      {error && <p role="alert">{error}</p>}
      {loadError && <p role="alert">{loadError}</p>}
      {form && <fieldset disabled={busy || !data?.editable}>
        <legend>{t('insights.context')}</legend>
        <p>{t(id === 'next' ? 'insights.nextHint' : 'insights.contextHint')}</p>
        <div className="insights-context-grid">{(['project', 'background', 'agenda', 'vocabulary'] as const).map(key => <label key={key}>{t(`insights.${key}`)}
          <textarea value={form[key]} maxLength={{ project: 200, background: 4000, agenda: 2000, vocabulary: 2000 }[key]} onChange={e => change({ [key]: e.target.value })} />
        </label>)}
        </div><label>{t('insights.template')}<select aria-label={t('insights.template')} value={form.template} onChange={e => change({ template: e.target.value })}>
          {['general', 'project', 'customer', 'decisions'].map(value => <option key={value} value={value}>{t(`insights.templates.${value}`)}</option>)}
        </select></label>
        <label>{t('insights.outputLanguage')}<select value={form.outputLanguage || ''} onChange={e => change({outputLanguage: e.target.value})}><option value="">{t('insights.appLanguage')}</option><option value="de">Deutsch</option><option value="en">English</option></select></label>
        <div className="insights-privacy"><h3>{t('workspace.privacy')}</h3>
        <label className="insights-check"><input type="checkbox" disabled={!data?.privacyPolicy?.retentionAllowed} checked={form.retainEvidence} onChange={e => change({ retainEvidence: e.target.checked })} />{t('insights.retain')}</label>
        <label className="insights-check"><input type="checkbox" disabled={!data?.privacyPolicy?.retentionAllowed} checked={!!form.retainTranscript} onChange={e => change({retainTranscript: e.target.checked})} />{t('insights.retainTranscript')}</label>
        <label className="insights-check"><input type="checkbox" disabled={!form.retainTranscript} checked={!!form.includeTranscriptInOneNote} onChange={e => change({includeTranscriptInOneNote: e.target.checked})} />{t('insights.oneNoteTranscript')}</label>
        <p>{t('insights.privacy')}</p>
        <p>{t(data?.privacyPolicy?.retentionAllowed ? 'insights.retentionLimit' : 'insights.retentionDisabled')} {data?.privacyPolicy?.retentionAllowed && data.privacyPolicy.retentionDays}</p>
        </div><button disabled={!dirty} onClick={() => void save()}>{t('insights.save')}</button>
        {dirty && <span role="status">{t('insights.unsaved')}</span>}
        {saved && <span role="status">{t('insights.saved')}</span>}
      </fieldset>}
      {d && <section className="insights-diagnostics" aria-label={t('insights.diagnostics')}>
        <h3>{t('insights.diagnostics')}</h3>
        <p>{t('insights.language')}: {d.recognitionLanguage || '—'}</p>
        {d.devices.map(device => <div key={device.source}>
          <strong>{t(`insights.${device.source}`)}</strong>: {device.device || '—'} · {t(device.receiving ? 'insights.receiving' : 'insights.noFrames')}
          <meter aria-label={t(`insights.${device.source}`)} min={-100} max={0} value={device.dbfs} /> {Math.round(device.dbfs)} dBFS
        </div>)}
        <p>{t('insights.recognized')}: {d.segmentCount} · {t('insights.lastSpeech')}: {d.lastSpeechSeconds === null ? '—' : timestamp(d.lastSpeechSeconds)}</p>
        <p>{t('insights.mixExplanation')}</p>
        {d.warning && <p role="alert">{d.warning}</p>}
        <label className="insights-check"><input type="checkbox" checked={transcript} onChange={e => { clearCopies(); setTranscript(e.target.checked); setData(old => old ? { ...old, segments: [] } : old) }} />{t('insights.showTranscript')}</label>
        {transcript && <div className="insights-transcript" aria-label={t('insights.showTranscript')}>
          <p>{t(data?.context.retainTranscript ? 'insights.retained' : 'insights.transient')}</p>
          <input aria-label={t('insights.search')} placeholder={t('insights.search')} value={search} onChange={e => setSearch(e.target.value)} />
          <button onClick={() => void navigator.clipboard.writeText((data?.segments || []).map(s => `${timestamp(s.seconds)} ${s.speaker}: ${s.text}`).join('\n')).catch(() => setError(t('insights.copyFailed')))}>{t('insights.copy')}</button>
          <button disabled={busy} onClick={() => void transform('translate', 'en')}>English</button>
          <button disabled={busy} onClick={() => void transform('translate', 'de')}>Deutsch</button>
          <button disabled={busy} onClick={() => void transform('correct')}>{t('insights.correct')}</button>
          {data?.context.retainTranscript && <button disabled={busy || data.editable} onClick={() => void deleteTranscript()}>{t('insights.deleteTranscript')}</button>}
          {transformed && <section><p>{t('insights.transformedHint')}</p><pre style={{whiteSpace: 'pre-wrap'}}>{transformed}</pre><button onClick={() => void navigator.clipboard.writeText(transformed).catch(() => setError(t('insights.copyFailed')))}>{t('insights.copyResult')}</button></section>}
          {corrected && <details><summary>{t('insights.correctedPreview')}</summary><pre style={{whiteSpace: 'pre-wrap'}}>{corrected}</pre><button onClick={() => void navigator.clipboard.writeText(corrected).catch(() => setError(t('insights.copyFailed')))}>{t('insights.copyResult')}</button></details>}
          {!data?.segments?.length && <p>{t('insights.noTranscript')}</p>}
          {data?.segments?.filter(s => `${s.speaker} ${s.text}`.toLocaleLowerCase().includes(search.toLocaleLowerCase())).map(s => <p key={s.id}><strong>{timestamp(s.seconds)} · {s.speaker} · {t(`insights.${s.source}`)}</strong><br /><span>{s.text}</span></p>)}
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
