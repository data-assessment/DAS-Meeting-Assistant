import { DetailBack } from './DetailBack'
import { AtlasIcon } from './AtlasIcon'
import { EmptyStateIcon } from './EmptyStateIcon'
import { useEffect, useState } from 'react'
import { t, uiLocale } from './i18n'

export async function detailRequest(url: string, body?: unknown) {
  const response = await fetch(url, body === undefined ? { cache: 'no-store' } : { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body) })
  const value = await response.json()
  if (!response.ok || !value.ok) throw new Error(value.error || t('errors.actionFailed'))
  return value
}
export type MeetingContext = { project:string; background:string; agenda:string; vocabulary:string; template:string; outputLanguage:string; retainEvidence:boolean; retainTranscript:boolean; includeTranscriptInOneNote:boolean }
export function MeetingPreparation({ back }: { back: () => void }) {
  const [form,setForm] = useState<MeetingContext | null>(null)
  const [busy,setBusy] = useState(false), [error,setError] = useState(''), [saved,setSaved] = useState(false)
  const [selectedCalendar,setSelectedCalendar]=useState<string|null>(null)
  const [calendarChoice,setCalendarChoice]=useState('')
  const [candidates,setCandidates] = useState<{id:string;title:string;start:string;end:string;organizer:string;people:{name:string}[]}[] | null>(null)
  useEffect(() => { let alive=true; detailRequest('/api/notes/insights/next').then(value => {if(alive)setForm(value.context)}).catch(e=>{if(alive)setError(e.message)}); return()=>{alive=false} },[])
  function change(patch:Partial<MeetingContext>) { setForm(value=>value?{...value,...patch}:value);setSaved(false) }
  async function save() {
    setBusy(true);setError('');setSaved(false)
    try { const latest=await detailRequest('/api/notes/insights/next'); await detailRequest('/api/notes/insights/next',{...latest.context,...form,retainTranscript:latest.context.retainTranscript,retainEvidence:latest.context.retainEvidence,includeTranscriptInOneNote:latest.context.includeTranscriptInOneNote});if(selectedCalendar!==null)await detailRequest('/api/notes/preparation/calendar',{id:selectedCalendar});setSaved(true) }
    catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  async function calendar(id?:string) {
    setBusy(true);setError('')
    try { if(id){const selected=candidates?.find(value=>value.id===id);if(!selected)return;setSelectedCalendar(id);change({project:selected.title});setCandidates(null)} else {const values=(await detailRequest('/api/notes/preparation/calendar')).candidates;setCandidates(values);setCalendarChoice(selectedCalendar||values[0]?.id||'')} }
    catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  const clock=(value:string)=>new Date(value).toLocaleTimeString(uiLocale(),{hour:'2-digit',minute:'2-digit'})
  if(candidates) return <div className="mock-detail calendar-page"><DetailBack label={t('preparation.backPrepare')} onBack={()=>setCandidates(null)} /><div className="page-heading"><h1>{t('preparation.calendarTitle')}</h1></div>{!candidates.length?<section className="surface empty-state"><EmptyStateIcon /><h2>{t('preparation.calendarEmpty')}</h2><p>{t('preparation.calendarEmptyHint')}</p><button className="action primary" onClick={()=>{setSelectedCalendar('');setCandidates(null)}}>{t('preparation.noAppointment')}</button></section>:<><section className="surface">{candidates.map((c,index)=><label className="selectable" key={c.id}><input type="radio" name="preparation-calendar" checked={calendarChoice===c.id} onChange={()=>setCalendarChoice(c.id)}/><div><h2>{c.title}</h2><p>{clock(c.start)+(c.end?'–'+clock(c.end):'')+(c.organizer?' · '+t('calendar.organizedBy').replace(/:$/,'')+' '+c.organizer:'')}</p>{index===0?<div className="avatar-stack">{c.people.slice(0,3).map((person,i)=><span key={i}>{person.name.split(/\s+/).map(v=>v[0]).slice(0,2).join('')}</span>)}<small>{t('preparation.invited',{count:c.people.length})}</small></div>:<small>{t('preparation.invited',{count:c.people.length})}</small>}</div></label>)}<label className="selectable"><input type="radio" name="preparation-calendar" checked={!calendarChoice} onChange={()=>setCalendarChoice('')}/><div><h3>{t('preparation.none')}</h3><p>{t('preparation.spontaneous')}</p></div></label></section><div className="notice"><AtlasIcon name="users" /><span>{t('preparation.invitationNotice')}</span></div><div className="bottom-actions"><button className="action primary" onClick={()=>{setSelectedCalendar(calendarChoice);const c=candidates.find(v=>v.id===calendarChoice);if(c)change({project:c.title});setCandidates(null)}}>{t('preparation.takeAppointment')}</button></div></>}</div>
  return <div className="mock-detail preparation-page"><DetailBack label={t('transcriptView.backRecorder')} onBack={back} />
    <div className="page-heading compact-page-heading"><h1>{t('preparation.title')}</h1><button className="action primary" disabled={!form||busy} onClick={()=>void save()}>{t('preparation.save')}</button></div>
    {error && <p role="alert">{error}</p>}
    {!form ? <p role="status">{t('common.pleaseWait')}</p> : <section className="surface">
      <div className="section-title"><h2>{form.project.split(' · ')[0] || t('compactActions.nextMeeting')}</h2><button className="text-action" disabled={busy} onClick={()=>void calendar()}>{t('preparation.calendar')}</button></div>
      <fieldset className="form-grid" disabled={busy}>
        <label>{t('preparation.project')}<input maxLength={200} value={form.project} onChange={e=>change({project:e.target.value})}/></label>
        <label>{t('preparation.template')}<select value={form.template} onChange={e=>change({template:e.target.value})}>{['general','project','customer','decisions'].map(value=><option key={value} value={value}>{t(`insights.templates.${value}`)}</option>)}</select></label>
        <label className="full">{t('insights.agenda')}<textarea rows={3} maxLength={2000} value={form.agenda} onChange={e=>change({agenda:e.target.value})}/></label>
        <label className="full">{t('detail.background')}<textarea rows={2} maxLength={4000} value={form.background} onChange={e=>change({background:e.target.value})}/></label>
        <label>{t('settings.context.dictionary')}<input maxLength={2000} value={form.vocabulary} onChange={e=>change({vocabulary:e.target.value})}/></label>
        <label>{t('insights.outputLanguage')}<select value={form.outputLanguage} onChange={e=>change({outputLanguage:e.target.value})}><option value="">{t('insights.appLanguage')}</option><option value="de">Deutsch</option><option value="en">English</option></select></label>
      </fieldset>
    </section>}
    {saved && <p role="status">{t('insights.saved')}</p>}

  </div>
}
