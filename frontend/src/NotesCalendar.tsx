import { Button, Card } from './Controls'
import { useLayoutEffect, useRef, useState } from 'react'
import { AtlasIcon } from './AtlasIcon'
import { OutlookTime, type Recording } from './MeetingTimes'
import type { Person } from './NotesTasks'
import { t, uiLocale } from './i18n'

export type CalendarContext = { title: string; start: string; end: string; organizer: string; people: Person[] }
export type CalendarCandidate = { id: string; title: string; start: string; end?: string; organizer?: string; response?: string }
const time = (value: string) => new Date(value).toLocaleTimeString(uiLocale(), { hour: '2-digit', minute: '2-digit' })

function OutlookDetails({context, close, change}: {
  context:CalendarContext; close:()=>void; change?:()=>void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(()=>{ dialog.current?.showModal() },[])
  return <dialog ref={dialog} className="protocol-task-dialog" aria-label={t('follow.outlookDetails')} onClose={close}>
    <div className="section-title"><h2>{t('follow.outlookDetails')}</h2>
      <Button onClick={()=>dialog.current?.close()}>{t('protocol.done')}</Button>
    </div>
    <strong>{context.title}</strong>
    <div className="brief-event"><OutlookTime start={context.start} end={context.end}/></div>
    {context.organizer && <p>{t('calendar.organizedBy')} {context.organizer}</p>}
    {change && <Button variant="text" onClick={()=>{dialog.current?.close();change()}}>{t('follow.changeEvent')}<AtlasIcon name="next"/></Button>}
    {!!context.people?.length && <><h3>{t('calendar.invitedParticipants',{count:context.people.length})}</h3>
      {context.people.map(person=><div key={person.id} className="brief-invitee"><b>{person.name}</b><p>{person.email}</p></div>)}
    </>}
  </dialog>
}

/** Calendar information is also available before a recording exists. */
export function OutlookCard({context, recording, detailsOpen, setDetailsOpen, change, meetingTitle, error}: {
  context:CalendarContext; recording?:Recording; detailsOpen:boolean; setDetailsOpen:(open:boolean)=>void
  change?:()=>void; meetingTitle?:string; error?:string
}) {
  return <Card className="brief-calendar" aria-label={t('calendar.meeting')}>
    <div className="brief-event">
      <OutlookTime start={context.start} end={context.end} recording={recording}>
        <Button variant="text" onClick={()=>setDetailsOpen(true)}>Outlook<AtlasIcon name="next"/></Button>
      </OutlookTime>
    </div>
    {detailsOpen && <OutlookDetails context={context} close={()=>setDetailsOpen(false)} change={change}/>}
    {context.title && context.title !== meetingTitle && <strong>{context.title}</strong>}
    {(context.organizer || context.people?.length>0) && <div className="brief-people">
      {context.organizer && <div className="brief-person">
        <span aria-hidden="true">{context.organizer.trim().split(/\s+/).slice(0,2).map(s=>s[0]).join('').toUpperCase()}</span>
        <div><b>{context.organizer}</b><p>{t('briefing.organiser')}</p></div>
      </div>}
      {!!context.people?.length &&
        <Button variant="text" aria-label={t('calendar.invitedParticipants',{count:context.people.length})} onClick={()=>setDetailsOpen(true)}>
          <AtlasIcon name="users"/>{t('briefing.invited',{count:context.people.length})}<AtlasIcon name="next"/>
        </Button>}
    </div>}
    {error && <p role="alert">{error}</p>}
  </Card>
}

export function NotesCalendar({ id, selected, context, candidates = [], accessNeeded, note, locked, refresh, compact=false, eventId, meetingTitle, recording, detailsOpen, setDetailsOpen }: {
  meetingTitle?: string
  recording:Recording; detailsOpen:boolean; setDetailsOpen:(open:boolean)=>void
  compact?:boolean; eventId?:string; id: string; selected?: boolean; context?: CalendarContext | null; candidates?: CalendarCandidate[];
  accessNeeded?: boolean; note?: string; locked: boolean; refresh: () => void
}) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [choosing,setChoosing]=useState(false)
  const [results,setResults]=useState<{candidates:CalendarCandidate[];note:string;accessNeeded:boolean;nearby?:boolean}>()
  const search = 'calendar-refresh?wholeRecording=true'
  const connect = 'calendar-connect?wholeRecording=true'
  if (results) ({candidates, note, accessNeeded} = results)
  async function action(name: string, body = {}) {
    setBusy(true); setError('')
    try {
      const response = await fetch(`/api/notes/${id}/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      if (!response.ok) throw new Error(t('calendar.loadFailed'))
      const data = await response.json()
      if (data.ok === false) throw new Error(data.error)
      if(name === search || name === connect) {
        setResults({candidates:data.candidates || [], note:data.note || t('follow.noEvent'), accessNeeded:!!data.accessNeeded, nearby:!!data.nearby})
        return
      }
      if(name==='calendar-select'){setChoosing(false);setResults(undefined)}
      refresh()
    } catch (e) { setError(e instanceof Error ? e.message : t('calendar.loadFailed')) }
    finally { setBusy(false) }
  }
  function chooseEvent() {
    setChoosing(true)
    if(!accessNeeded && (!candidates.length || selected))void action(search)
  }
  const pick = (event: string) => void action('calendar-select', { id: event, ...(eventId ? {replace:eventId} : {}) })
  const nearby = !!results?.nearby
  const canChoose = !locked && (!selected || !!eventId) && !busy
  if (compact && (!choosing || locked || detailsOpen)) {
    if (context) return <OutlookCard context={context} recording={recording} meetingTitle={meetingTitle}
      detailsOpen={detailsOpen} setDetailsOpen={setDetailsOpen} error={error}
      change={canChoose && !choosing ? chooseEvent : undefined}/>
    return <Card className="brief-calendar" aria-label={t('calendar.meeting')}>
      <div className="brief-event">
        <h2>{t('calendar.meeting')}</h2>
        {!locked && (!selected || eventId) && <Button variant="text" disabled={busy} onClick={chooseEvent}>{t('follow.chooseEvent')}</Button>}
      </div>
      <p>{t('follow.noEvent')}</p>
      {error && <p role="alert">{error}</p>}
    </Card>
  }
  if (locked && !context) return null
  return <section className="notes-calendar" aria-label={t('calendar.meeting')}>
    <strong>{t('calendar.meeting')}</strong>{compact && <Button variant="text" onClick={()=>{setChoosing(false);setResults(undefined);setError('')}}>{t('common.cancel')}</Button>}
    {context && !choosing ? <>
      {context.start && <p>{new Date(context.start).toLocaleDateString(uiLocale())} · {time(context.start)}{context.end ? ' – ' + time(context.end) : ''}</p>}
      {context.organizer && <p>{t('calendar.organizedBy')} {context.organizer}</p>}
      <p><strong>{t('calendar.invitedParticipants', { count: context.people.length })}</strong></p>
      <div className="invitation-people">{context.people.map((p, i) => <span key={p.id} title={p.email}>{i > 0 ? ' · ' : ''}{p.name}</span>)}</div>
    </> : (!selected || choosing) && <>
      <p>{accessNeeded ? t('calendar.connectHint') : nearby ? t('calendar.nearbyHint') : candidates.length ? t('calendar.candidatesMatch', { count: candidates.length }) : note || t('calendar.searching')}</p>
      {nearby && <div className="calendar-nearby">{candidates.map(c => <button key={c.id} type="button" disabled={busy || locked} onClick={() => pick(c.id)}>
        <strong>{c.title}</strong>
        <span>{new Date(c.start).toLocaleDateString(uiLocale(), {weekday:'short', day:'numeric', month:'short', year:'numeric'})} · {time(c.start)}{c.end ? ' – ' + time(c.end) : ''}</span>
        {c.organizer && <small>{c.organizer}</small>}
      </button>)}</div>}
      {candidates.length > 0 && !nearby && <label>{t('calendar.whichMeeting')}
        <select aria-label={t('calendar.whichMeeting')} disabled={busy || locked} value="" onChange={e => { if (e.target.value) pick(e.target.value) }}>
          <option value="">{t('calendar.selectMeeting')}</option>
          {candidates.map(c => <option key={c.id} value={c.id}>{c.title} · {new Date(c.start).toLocaleDateString(uiLocale())} · {time(c.start)}{c.end ? ' – ' + time(c.end) : ''}{c.response === 'accepted' ? t('calendar.accepted') : c.response === 'tentativelyAccepted' ? t('calendar.tentative') : ''}</option>)}
        </select>
      </label>}
      <Button disabled={busy || locked} onClick={() => void action(accessNeeded ? connect : search)}>{busy ? t('calendar.loading') : accessNeeded ? t('calendar.connect') : t('calendar.reload')}</Button>
    </>}
    {error && <p role="alert" className="notes-error">{error}</p>}
  </section>
}
