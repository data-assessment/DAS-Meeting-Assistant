import { AtlasIcon } from './AtlasIcon'
import { useEffect, useRef, useState } from 'react'
import { detailRequest, type MeetingContext } from './MeetingPreparation'
import { t } from './i18n'

export function PrivacySettings({ reviews, targetId = 'next' }: { targetId?:string; reviews:{id:string;title:string;ended:string;busy:boolean}[] }) {
  const [form,setForm]=useState<MeetingContext|null>(null),[policy,setPolicy]=useState({retentionAllowed:false,retentionDays:0})
  const [editable,setEditable]=useState(false)
  const [error,setError]=useState(''),[busy,setBusy]=useState(false),[saved,setSaved]=useState(false)
  const [selected,setSelected]=useState(''),[deleting,setDeleting]=useState(false)
  const dialog=useRef<HTMLDialogElement>(null)
  useEffect(()=>{let alive=true;detailRequest(`/api/notes/insights/${targetId}`).then(v=>{if(alive){setForm(v.context);setEditable(v.editable===true);setPolicy(v.privacyPolicy)}}).catch(e=>{if(alive)setError(e.message)});return()=>{alive=false}},[targetId])
  useEffect(()=>{if(deleting)dialog.current?.showModal();else dialog.current?.close()},[deleting])
  function change(patch:Partial<MeetingContext>){setForm(v=>v?{...v,...patch}:v);setSaved(false)}
  async function save(){setBusy(true);setError('');try{const current=await detailRequest(`/api/notes/insights/${targetId}`);await detailRequest(`/api/notes/insights/${targetId}`,{...current.context,retainEvidence:form?.retainEvidence,retainTranscript:form?.retainTranscript,includeTranscriptInOneNote:form?.retainTranscript && form?.includeTranscriptInOneNote});setSaved(true)}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
  async function erase(){if(!selected)return;setBusy(true);setError('');try{await detailRequest(`/api/notes/insights/${selected}/forget-transcript`,{});await detailRequest(`/api/notes/insights/${selected}/forget-evidence`,{});setDeleting(false)}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
  return <div className="mock-detail privacy-page">{form && !policy.retentionAllowed && <section className="notice warning" role="status"><AtlasIcon name="info" /><div><h3>{t('profileNotice.blocked')}</h3><div>{t('profileNotice.blockedHint')}</div></div></section>}<div className="page-heading compact-page-heading"><h1>{t('detail.privacyTitle')}</h1><button className="action primary" disabled={!editable||!form||busy} onClick={()=>void save()}>{t('detail.savePrivacy')}</button></div>
    {error && <p role="alert">{error}</p>}
    <section className="surface"><div className="section-title"><h2>{t(targetId==='next'?'detail.nextMeeting':'detail.thisMeeting')}</h2>{!form?.retainTranscript&&!form?.retainEvidence&&<span className="pill good">{t('detail.minimal')}</span>}</div>
      <div className="policy-row"><span><b>{t('detail.notesTasks')}</b><small>{t('detail.notesHint')}</small></span><span className="pill">{t('detail.default')}</span></div>
      <label className="toggle-row"><span><b>{t('detail.evidence')}</b><small>{t('detail.evidenceHint')}</small></span><input type="checkbox" disabled={!editable||!form||busy||!policy.retentionAllowed} checked={!!form?.retainEvidence} onChange={e=>change({retainEvidence:e.target.checked})}/></label>
      <label className="toggle-row"><span><b>{t('detail.transcript')}</b><small>{t('detail.transcriptHint')}</small></span><input type="checkbox" disabled={!editable||!form||busy||!policy.retentionAllowed} checked={!!form?.retainTranscript} onChange={e=>change({retainTranscript:e.target.checked,...(!e.target.checked?{includeTranscriptInOneNote:false}:{})})}/></label>
      <label className="check"><input type="checkbox" disabled={!editable||!form?.retainTranscript||busy||!policy.retentionAllowed} checked={!!form?.includeTranscriptInOneNote && !!form?.retainTranscript} onChange={e=>change({includeTranscriptInOneNote:e.target.checked})}/>{t('detail.shareTranscript')}</label>
    </section><section className="surface"><h2>{t('detail.policy')}</h2><p>{t(policy.retentionAllowed?'detail.policyText':'insights.retentionDisabled',{days:policy.retentionDays})}</p><p className="fine">{t('detail.exportCopies')}</p></section>
    {saved&&<p role="status">{t('insights.saved')}</p>}
    <div className="bottom-actions"><button className="action danger" disabled={busy||!reviews.some(r=>r.ended&&!r.busy)} onClick={()=>setDeleting(true)}>{t('detail.deleteSources')}</button></div>
    <dialog ref={dialog} onCancel={()=>setDeleting(false)} onClose={()=>setDeleting(false)}><h2>{t('detail.deleteSources')}</h2><label>{t('detail.chooseDelete')}<select value={selected} disabled={busy} onChange={e=>setSelected(e.target.value)}><option value="">{t('detail.chooseDelete')}</option>{reviews.filter(r=>r.ended&&!r.busy).map(r=><option key={r.id} value={r.id}>{r.title}</option>)}</select></label><p>{t('detail.deleteConfirm')}</p>{error&&<p role="alert">{error}</p>}<button disabled={busy} onClick={()=>setDeleting(false)}>{t('rename.cancel')}</button><button disabled={busy||!selected} onClick={()=>void erase()}>{t('detail.delete')}</button></dialog>
  </div>
}

type Diagnostics={recognitionLanguage:string;segmentCount:number;lastSpeechSeconds:number|null;warning:string;devices:{source:string;device:string;dbfs:number;receiving:boolean}[]}
export function AudioDiagnostics({ id, active, options, onSettings, onTranscript }: {
  id?: string; active: boolean; options?: Record<string, string | boolean>; onSettings?: () => void; onTranscript: () => void
}) {
  const [data, setData] = useState<Diagnostics | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let alive = true, pending = false
    setData(null); setError('')
    if (!id) return
    async function read() {
      if (pending) return
      pending = true
      try {
        const response = await detailRequest(`/api/notes/insights/${id}`)
        if (alive) { setData(response.diagnostics); setError('') }
      } catch (e) { if (alive) { setData(null); setError((e as Error).message) } }
      finally { pending = false }
    }
    void read()
    const timer = active ? window.setInterval(read, 2000) : undefined
    return () => { alive = false; window.clearInterval(timer) }
  }, [id, active, attempt])
  return <section className="audio-page compact-audio">
    <div className="audio-heading"><h1>{t('detail.audioTitle')}</h1>
      {onSettings && <button className="action" onClick={()=>onSettings()}>{t('navigation.settings')}</button>}
      {id && <button className="action" onClick={onTranscript}>{t('transcriptView.title')}</button>}
    </div>
    <p className="audio-caption">{t(active ? 'detail.liveLevels' : id ? 'detail.snapshot' : 'detail.idleLevels')}</p>
    {error && <p role="alert">{error} <button className="action" onClick={()=>setAttempt(n=>n+1)}>{t('common.retry')}</button></p>}
    <div className="audio-inputs">
      {['mic','loopback'].map(source => {
        const device = data?.devices.find(d => d.source === source)
        const disabled = source === 'loopback' && !id && String(options?.captureLoopback) === 'false'
        const level = device && (!active || device.receiving) ? device.dbfs : undefined
        return <section key={source}>
          <div className="audio-source"><h2>{t(`insights.${source}`)}</h2>
            <span>{disabled ? t('detail.audioOff') : active && device ? t(device.receiving ? 'detail.received' : 'detail.noFrames') : ''}</span></div>
          <div className="audio-device">{device?.device || String(options?.[source] || t('denseSettings.default'))}</div>
          {level !== undefined && <div className="level-row">
            <meter className="audio-level" aria-label={t(`insights.${source}`)} min={-100} max={0} value={level} />
            <span>{Math.round(level)} dBFS</span></div>}
        </section>
      })}
    </div>
    {id && !data && !error && <p role="status">{t('common.pleaseWait')}</p>}
    {data?.warning && <p role="alert">{data.warning}</p>}
    <dl className="audio-facts">
      <div><dt>{t('detail.language')}</dt><dd>{data?.recognitionLanguage || options?.language || '—'}</dd></div>
      {data && <><div><dt>{t('detail.segments')}</dt><dd>{data.segmentCount}</dd></div>
        <div><dt>{t('detail.lastSpeech')}</dt><dd>{data.lastSpeechSeconds == null ? '—' :
          `${Math.floor(data.lastSpeechSeconds / 60)}:${String(Math.floor(data.lastSpeechSeconds % 60)).padStart(2, '0')}`}</dd></div></>}
    </dl>
  </section>
}
