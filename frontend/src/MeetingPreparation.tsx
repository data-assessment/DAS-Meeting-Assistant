import { Button } from './Controls'
import { WorkspacePage, SectionHeader, HeaderSearch } from './WorkspacePage'
import { type Preparation } from './BriefingEditor'
import './planner.css'
import { DetailBack } from './DetailBack'
import { AtlasIcon } from './AtlasIcon'
import { useEffect, useState } from 'react'
import { t, uiLocale } from './i18n'
import { detailRequest } from './detailRequest'
import { MeetingHeader } from './MeetingHeader'
import { MeetingMenu } from './MeetingFollowUp'
import { PreparationCard } from './PreparationCard'
import { OutlookCard, type CalendarContext } from './NotesCalendar'
import { meetingDuration } from './MeetingTimes'

export { detailRequest } from './detailRequest'

type CalendarEvent = {id:string; title:string; start:string; end:string; organizer:string; local?:boolean}
export type PlannedMeeting = CalendarEvent & {project:string; revision:string; nearby:boolean; next?:boolean; past?:boolean} & OutlookChange
export type OutlookChange = {change?:''|'moved'|'missing'; previousStart?:string}
type Candidate = CalendarEvent & {prepared:boolean; invited:number}
type Draft = {
  revision:string; preparation:Preparation; event?:CalendarEvent & CalendarContext & OutlookChange
}
const plans = '/api/notes/plans/'
const message = (e:unknown) => e instanceof Error ? e.message : t('errors.actionFailed')
const clock = (at:Date) => at.toLocaleTimeString(uiLocale(), {hour:'2-digit',minute:'2-digit',hour12:false})
function localDateTime(value:string) {
  if (!value) return ''
  const date = new Date(value)
  return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16)
}
export function planTime(event: CalendarEvent, showDate=true) {
  if (!event.start) return t('planning.unscheduled')
  const start = new Date(event.start), end = new Date(event.end)
  const date = (d:Date) => d.toLocaleDateString(uiLocale(),{day:'numeric',month:'short',year:'numeric'})
  const prefix = (showDate ? date(start)+' · ' : '') + clock(start)
  return event.end ? prefix+' – '+(date(start)===date(end)?'':date(end)+' ')+clock(end) : prefix
}

export function PlannerCalendar({back,added}: {back:()=>void;added:(keys:string[])=>void}) {
  const [results,setResults]=useState<{session:string;events:Candidate[];accessNeeded?:boolean}>()
  const [selected,setSelected]=useState<string[]>([])
  const [query,setQuery]=useState('')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [reload,setReload]=useState(0)
  useEffect(()=>{
    let active=true
    setError('')
    detailRequest(plans+'calendar').then(value=>{if(active)setResults(value)})
      .catch(e=>{if(active)setError(message(e))})
    return ()=>{active=false}
  },[reload])
  async function connect() {
    setBusy(true);setError('')
    try { setResults(await detailRequest(plans+'calendar',{})) }
    catch(e){setError(message(e))}
    finally{setBusy(false)}
  }
  async function add() {
    setBusy(true);setError('')
    try {
      await detailRequest(plans+'add',{session:results?.session,ids:selected})
      added(selected)
    } catch(e) {setError(message(e));setBusy(false)}
  }
  const events=results?.events.filter(c=>[c.title,c.organizer,planTime(c)].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  return <WorkspacePage className="planner-page" header={
    <SectionHeader className="planner-head">
      <div className="plan-toolbar">
        <DetailBack label={t('common.cancel')} disabled={busy} onBack={back}/>
        <Button variant="primary" disabled={!selected.length||busy} onClick={()=>void add()}>
          {t('planning.addCount',{count:selected.length})}
        </Button>
      </div>
      <h1>{t('planning.upcoming')}</h1>
      <HeaderSearch label={t('planning.search')} value={query} onChange={setQuery} className="plan-search"/>
    </SectionHeader>}>
    {error && <p role="alert" className="notice">{error} {!results && <Button onClick={()=>setReload(n=>n+1)}>{t('common.retry')}</Button>}</p>}
    {!results && !error && <span className="notes-spinner" role="status" aria-label={t('advancedText.loading')}/>}
    {results?.accessNeeded ? <section className="plan-picker">
      <p>{t('calendar.connectHint')}</p>
      <Button variant="primary" disabled={busy} onClick={()=>void connect()}>{t(busy?'common.pleaseWait':'calendar.connect')}</Button>
    </section> : results && <small className="plan-intro">{t('planning.calendarHint')}</small>}
    {!results?.accessNeeded && events?.length===0 && <p>{t(query?'history.noMatch':'preparation.calendarEmpty')}</p>}
    {events?.map(c=><label key={c.id} className={'plan-choice'+(selected.includes(c.id)?' selected':'')}>
      <input type="checkbox" name="preparation-calendar" checked={c.prepared||selected.includes(c.id)}
        disabled={busy||c.prepared} onChange={e=>setSelected(e.target.checked?[...selected,c.id]:selected.filter(id=>id!==c.id))}/>
      <span className="follow-copy">
        <strong>{c.title}</strong><time dateTime={c.start}>{planTime(c)}</time>
        <span>{[c.organizer,t('preparation.invited',{count:c.invited})].filter(Boolean).join(' · ')}</span>
      </span>
      {c.prepared && <small>{t('planning.prepared')}</small>}
    </label>)}
  </WorkspacePage>
}

export function MeetingPreparation({id,back,backLabel=t('settings.backToMeetings'),added,refresh,start,edit=false,initial}: {
  id:string; backLabel?:string; back:()=>void; added?:(keys:string[])=>void; edit?:boolean; initial?:PlannedMeeting
  refresh:()=>Promise<void>; start?:(p:{id:string;revision:string})=>Promise<void>
}) {
  const [draft,setDraft]=useState<Draft>()
  const [original,setOriginal]=useState<Draft>()
  const standalone=id==='new'
  const [editing,setEditing]=useState(edit || standalone)
  const [detailsOpen,setDetailsOpen]=useState(false)
  const [meeting,setMeeting]=useState({title:'',start:''})
  const local=id==='new' || draft?.event?.local
  const [badTime,setBadTime]=useState(false)
  const validTime=!badTime && (!meeting.start ||
    (Number.isFinite(Date.parse(meeting.start)) && localDateTime(meeting.start)===meeting.start))
  const [saved,setSaved]=useState(false)
  const [dirty,setDirty]=useState(false)
  const [busy,setBusy]=useState(false)
  const [reviewing,setReviewing]=useState(false)
  const [error,setError]=useState('')
  const [confirm,setConfirm]=useState<'back'|'remove'|null>(null)
  useEffect(()=>{
    let active=true
    detailRequest(plans+id).then(data=>{
      if(!active)return
      if(data.event?.local)setMeeting({title:data.event.title,start:localDateTime(data.event.start)})
      setDraft(data);setOriginal(data)
    }).catch(e=>{if(active)setError(message(e))})
    return ()=>{active=false}
  },[id])
  function change(patch:Partial<Preparation>) {
    setDraft(old=>old && {...old,preparation:{...old.preparation,...patch}})
    setSaved(false);setDirty(true);setConfirm(null)
  }
  function changeMeeting(patch:Partial<typeof meeting>) {
    setMeeting(current=>({...current,...patch}))
    setSaved(false);setDirty(true);setConfirm(null)
  }
  async function submit(action:'save'|'delete'|'start'|'seen') {
    if (!draft || busy) return
    setError('');setBusy(true);setConfirm(null)
    try {
      if(action==='start')return await start?.({id,revision:draft.revision})
      // Keep the exact saved instant if the time was not edited, even in a repeated DST hour.
      const details=local && action==='save' ? {
        title:meeting.title.trim(),
        start:draft.event && localDateTime(draft.event.start)===meeting.start ? draft.event.start
          : meeting.start ? new Date(meeting.start).toISOString() : ''
      } : undefined
      const data = await detailRequest(plans+id+'/'+action,{revision:draft.revision,
        ...(action==='save' ? {preparation:draft.preparation} : {}), meeting:details})
      if(id==='new'){added?.([data.id]);return}
      if(action==='seen')setDraft(await detailRequest(plans+id))
      else if(action==='delete')back()
      else {
        const event=details && draft.event ? {...draft.event,...details} : draft.event
        const updated={...draft,event,revision:data.revision}
        setDraft(updated);setOriginal(updated);setDirty(false);setSaved(true)
        setEditing(false)
      }
      await refresh()
    } catch(e){setError(message(e))}
    finally{setBusy(false)}
  }
  function cancelChanges(){
    setConfirm(null);setError('');setDirty(false);setBadTime(false)
    if(!original || (standalone && editing))return back()
    setDraft(original)
    if(original.event)setMeeting({title:original.event.title,start:localDateTime(original.event.start)})
    setEditing(false)
  }
  const event=draft?.event
  const outlook=event && !local ? event : null
  const localFields=local && <section className="plan-local">
      <label className="editor-field"><span className="editor-label">{t('rename.title')}</span>
        <input maxLength={500} required value={meeting.title} onChange={e=>changeMeeting({title:e.target.value})}/>
      </label>
      <label className="editor-field"><span className="editor-label">{t('planning.startTime')}</span>
        <input type="datetime-local" value={meeting.start} min="1900-01-01T00:00" max="9998-12-31T23:59"
          aria-invalid={!validTime} onInput={e=>setBadTime(!e.currentTarget.validity.valid)}
          onChange={e=>changeMeeting({start:e.target.value})}/>
        {!validTime && <small role="alert">{t('planning.invalidTime')}</small>}
      </label>
    </section>
  const validMeeting=!local || (!!meeting.title.trim() && validTime)
  const outlookChange=draft?.event?.change
  const notice=<>
    {outlookChange && draft?.event && <div className="notice" role="status">
      <p>{outlookChange==='moved' ? t('planning.movedHint',{time:planTime({...draft.event,start:draft.event.previousStart || draft.event.start,end:''})}) : t('planning.missingHint')}</p>
      <Button compact disabled={busy || dirty} onClick={()=>void submit('seen')}>{t('planning.understood')}</Button>
    </div>}
    {error && <p role="alert" className="notice">{error}</p>}
    {confirm && <div className="notice plan-confirm" role="alert"
      ref={el=>{if(el)el.closest('.page-scroll')?.scrollTo(0,0)}}>
      <span>{t(confirm==='remove'?(local?'planning.removeLocal':'planning.confirmRemove'):'planning.discard')}</span>
      <Button compact disabled={busy} onClick={()=>setConfirm(null)}>{t('common.cancel')}</Button>
      <Button compact variant="danger" disabled={busy} onClick={()=>confirm==='remove'?void submit('delete'):
        editing?cancelChanges():back()}>
        {t(confirm==='remove'?'planning.remove':'planning.discardButton')}
      </Button>
    </div>}
  </>
  // Use the list snapshot while the selected preparation loads. Actions require its saved revision.
  const current=event ?? initial
  const times={started:current?.start || '',ended:current?.end || ''}
  const title=standalone ? t('planning.new') : current?.title || t('planning.prepared')
  const locked=!draft || busy || reviewing || (!standalone && editing) || !!confirm
  const editPreparation=()=>{setError('');setEditing(true);setSaved(false)}
  return <WorkspacePage className="protocol-page briefing prepared-detail" header={
    <MeetingHeader title={title} scheduled time={standalone ? undefined : {...times,live:false,duration:meetingDuration(times)}}
      subtitle={standalone ? t('planning.newHint') : undefined}
      backLabel={backLabel} back={()=>dirty?setConfirm('back'):editing && !standalone?cancelChanges():back()} disabled={busy || reviewing}
      actions={!standalone && <>
        <Button compact className="plan-start" disabled={!start || locked} onClick={()=>void submit('start')}>
          <AtlasIcon name="mic"/>{t('workspaceLabels.startMeeting')}
        </Button>
        <MeetingMenu label={t('follow.more')} meeting={current?.title} more disabled={locked}
          items={[
            {action:'preparation',label:t('follow.editPreparation')},
            ...(outlook ? [{action:'outlook' as const,label:t('follow.outlookDetails')}] : []),
            {action:'delete',label:t('planning.remove')},
          ]}
          choose={action=>{
            if(action==='delete')setConfirm('remove')
            else if(action==='outlook')setDetailsOpen(true)
            else editPreparation()
          }}/>
      </>}/>}>
    {notice}
    {!draft && !error && <span className="notes-spinner" role="status" aria-label={t('advancedText.loading')}/>}
    {draft && (standalone || event) && <>
    <section className="protocol-details">
      {outlook && !editing && !reviewing && <OutlookCard context={outlook} meetingTitle={outlook.title}
        detailsOpen={detailsOpen} setDetailsOpen={setDetailsOpen}/>}
      <PreparationCard value={draft.preparation} editing={editing} edit={editPreparation}
        saved={saved} disabled={busy || !!confirm} dirty={dirty && validMeeting}
        cancel={cancelChanges} change={change} save={()=>void submit('save')} saveLabel={t('preparation.save')}
        reviewing={setReviewing} suggest={outlook ? async()=>{
          setError('')
          return (await detailRequest(plans+id+'/suggest',{revision:draft.revision})).fields
        } : undefined}>
        {localFields}
      </PreparationCard>
    </section>
    </>}
  </WorkspacePage>
}
