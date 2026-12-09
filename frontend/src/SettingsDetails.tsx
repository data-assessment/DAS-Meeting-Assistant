import { AtlasIcon } from './AtlasIcon'
import { useEffect, useRef, useState } from 'react'
import { detailRequest, type MeetingContext } from './MeetingPreparation'
import { NotesInsights } from './NotesInsights'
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
  return <div className="mock-detail privacy-page">{form && !policy.retentionAllowed && <section className="notice warning" role="status"><AtlasIcon name="info" /><div><h3>{t('profileNotice.blocked')}</h3><div>{t('profileNotice.blockedHint')}</div></div></section>}<div className="page-heading"><h1>{t('detail.privacyTitle')}</h1></div>
    {error && <p role="alert">{error}</p>}
    <section className="surface"><div className="section-title"><h2>{t(targetId==='next'?'detail.nextMeeting':'detail.thisMeeting')}</h2>{!form?.retainTranscript&&!form?.retainEvidence&&<span className="pill good">{t('detail.minimal')}</span>}</div>
      <div className="policy-row"><span><b>{t('detail.notesTasks')}</b><small>{t('detail.notesHint')}</small></span><span className="pill">{t('detail.default')}</span></div>
      <label className="toggle-row"><span><b>{t('detail.evidence')}</b><small>{t('detail.evidenceHint')}</small></span><input type="checkbox" disabled={!editable||!form||busy||!policy.retentionAllowed} checked={!!form?.retainEvidence} onChange={e=>change({retainEvidence:e.target.checked})}/></label>
      <label className="toggle-row"><span><b>{t('detail.transcript')}</b><small>{t('detail.transcriptHint')}</small></span><input type="checkbox" disabled={!editable||!form||busy||!policy.retentionAllowed} checked={!!form?.retainTranscript} onChange={e=>change({retainTranscript:e.target.checked,...(!e.target.checked?{includeTranscriptInOneNote:false}:{})})}/></label>
      <label className="check"><input type="checkbox" disabled={!editable||!form?.retainTranscript||busy||!policy.retentionAllowed} checked={!!form?.includeTranscriptInOneNote && !!form?.retainTranscript} onChange={e=>change({includeTranscriptInOneNote:e.target.checked})}/>{t('detail.shareTranscript')}</label>
    </section><section className="surface"><h2>{t('detail.policy')}</h2><p>{t(policy.retentionAllowed?'detail.policyText':'insights.retentionDisabled',{days:policy.retentionDays})}</p><p className="fine">{t('detail.exportCopies')}</p></section>
    {saved&&<p role="status">{t('insights.saved')}</p>}
    <div className="bottom-actions"><button className="action danger" disabled={busy||!reviews.some(r=>r.ended&&!r.busy)} onClick={()=>setDeleting(true)}>{t('detail.deleteSources')}</button><button className="action primary" disabled={!editable||!form||busy} onClick={()=>void save()}>{t('detail.savePrivacy')}</button></div>
    <dialog ref={dialog} onCancel={()=>setDeleting(false)} onClose={()=>setDeleting(false)}><h2>{t('detail.deleteSources')}</h2><label>{t('detail.chooseDelete')}<select value={selected} disabled={busy} onChange={e=>setSelected(e.target.value)}><option value="">{t('detail.chooseDelete')}</option>{reviews.filter(r=>r.ended&&!r.busy).map(r=><option key={r.id} value={r.id}>{r.title}</option>)}</select></label><p>{t('detail.deleteConfirm')}</p>{error&&<p role="alert">{error}</p>}<button disabled={busy} onClick={()=>setDeleting(false)}>{t('rename.cancel')}</button><button disabled={busy||!selected} onClick={()=>void erase()}>{t('detail.delete')}</button></dialog>
  </div>
}

type Diagnostics={recognitionLanguage:string;segmentCount:number;lastSpeechSeconds:number|null;warning:string;devices:{source:string;device:string;dbfs:number;receiving:boolean}[]}
export function AudioDiagnostics({ id, active, connected, back, options }: { id?:string;active:boolean;connected:boolean;back:()=>void; options?:Record<string,string|boolean> }) {
  const [data,setData]=useState<Diagnostics|null>(null),[error,setError]=useState(''),[text,setText]=useState(false)
  useEffect(()=>{if(!id)return;let alive=true,pending=false;async function load(){if(pending)return;pending=true;try{const v=await detailRequest(`/api/notes/insights/${id}`);if(alive){setData(v.diagnostics);setError('')}}catch(e){if(alive){setData(null);setError((e as Error).message)}}finally{pending=false}}void load();const timer=setInterval(load,2000);return()=>{alive=false;clearInterval(timer)}},[id])
  const idle: Diagnostics = {recognitionLanguage:String(options?.language || ''),segmentCount:0,lastSpeechSeconds:null,warning:'',devices:[]}
  const diagnostics = id ? data : idle
  return <div className="mock-detail audio-page"><div className="page-heading"><h1>{t('detail.audioTitle')}</h1></div>{error&&<p role="alert">{error}</p>}
    {!diagnostics?(!error&&<p role="status">{t('common.pleaseWait')}</p>):<><div className="split">{['mic','loopback'].map(source=>{const device=diagnostics.devices.find(d=>d.source===source);return <section className="surface" key={source}><div className="section-title"><h2>{t(`insights.${source}`)}</h2><span className={'pill'+(device?.receiving&&active?' good':'')}>{t(device?.receiving&&active?'detail.received':'detail.noAudio')}</span></div><p>{device?.device || String(options?.[source] || t('denseSettings.default'))}</p><div className={'audio-bars'+(source==='loopback'?' softer':'')} role="meter" aria-label={t(`insights.${source}`)} aria-valuemin={-100} aria-valuemax={0} aria-valuenow={device?.dbfs??-100}>{Array.from({length:12},(_,i)=><span key={i} style={{opacity:active&&device?.receiving&&device.dbfs>-80?undefined:.15}}/>)}</div><p className="fine">{device?`${device.dbfs<0?'−':''}${Math.abs(Math.round(device.dbfs))} dBFS`:'—'}{!active && device?' · '+t('detail.snapshot'):''}</p></section>})}</div>
      <section className="surface"><h2>{t('detail.recognition')}</h2><div className="policy-row"><span>{t('detail.language')}</span><b>{diagnostics.recognitionLanguage||'—'}</b></div><div className="policy-row"><span>{t('detail.segments')}</span><b>{id ? diagnostics.segmentCount : '—'}</b></div><div className="policy-row"><span>{t('detail.lastSpeech')}</span><b>{diagnostics.lastSpeechSeconds===null?'—':`${Math.floor(diagnostics.lastSpeechSeconds/60)}:${String(Math.floor(diagnostics.lastSpeechSeconds%60)).padStart(2,'0')}`}</b></div><div className="policy-row"><span>{t('detail.connection')}</span><span className={'pill'+(connected && id?' good':'')}>{id ? t(connected?'detail.connected':'denseSettings.disconnected') : '—'}</span></div></section>{diagnostics.warning&&<p role="alert">{diagnostics.warning}</p>}
    </>}
    <p className="fine">{t('detail.audioHint')}</p><div className="actions"><button className="action" onClick={back}>{t('detail.changeAudio')}</button><button className="action" disabled={!id} onClick={()=>setText(!text)}>{t('detail.checkText')}</button></div>
    {text&&id&&<NotesInsights id={id} initiallyOpen view="transcript"/>}
  </div>
}
