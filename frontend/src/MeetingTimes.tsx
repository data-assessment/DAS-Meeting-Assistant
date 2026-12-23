import { AtlasIcon } from './AtlasIcon'
import { t, uiLocale } from './i18n'

export type Recording = {started: string; ended: string; live: boolean; duration: string}

function day(value: Date, year = true) {
  return value.toLocaleDateString(uiLocale(), {day:'2-digit', month:'short', year: year ? 'numeric' : undefined})
}

function crossesDate(start: Date, end: Date) {
  return end > start && start.toDateString() !== end.toDateString()
}

function clock(value: Date, showOffset: boolean) {
  return value.toLocaleTimeString(uiLocale(), {
    hour:'2-digit', minute:'2-digit', hourCycle:'h23',
    ...(showOffset ? {timeZoneName:'shortOffset'} as const : {}),
  })
}

export function timeRange(start: Date, end: Date, live = false) {
  if (!(end > start)) return clock(start, false)
  const offset = start.getTimezoneOffset() !== end.getTimezoneOffset()
  const finish = live ? t('briefing.now') : clock(end, offset)
  if (!crossesDate(start, end)) return clock(start, offset) + ' – ' + finish
  return <>{clock(start, offset)} – <span>{day(end, start.getFullYear() !== end.getFullYear())} · {finish}</span></>
}

export function meetingDuration({started,ended}: Pick<Recording,'started'|'ended'>) {
  const minutes = Math.round((Date.parse(ended) - Date.parse(started)) / 60000)
  return Number.isFinite(minutes) ? `${Math.max(0,minutes)} ${t('workspaceLabels.minutes')}` : ''
}

export function MeetingTime({started, ended, live, duration, customer, scheduled}: Recording & {customer?: string; scheduled?:boolean}) {
  const start = new Date(started), end = live ? new Date() : new Date(ended)
  if (!Number.isFinite(+start)) return scheduled ? <p><AtlasIcon name="calendar"/>{t('planning.unscheduled')}</p>
    : customer ? <p>{customer}</p> : null
  return <p className={crossesDate(start, end) ? 'brief-recording overnight' : 'brief-recording'}>
    <time dateTime={started}><AtlasIcon name="calendar"/>
      {start.toLocaleDateString(uiLocale(), {day:'numeric', month:'long', year:'numeric'})}
    </time>
    <span className="brief-range"><AtlasIcon name={scheduled?'clock':'mic'}/>
      {!scheduled && <span className="sr-only">{t('briefing.recording')} </span>}
      <span>{timeRange(start, end, live)}</span>
    </span>
    {!live && end >= start && duration && <span>{duration}</span>}
    {customer && <span className="brief-customer" title={customer}>{customer}</span>}
  </p>
}

function RecordingCoverage({first,last,recording}: {first:Date;last:Date;recording:Recording}) {
  const from = new Date(recording.started)
  const to = recording.live ? new Date() : new Date(recording.ended)
  if (!Number.isFinite(+from)) return null
  const start = (first.toDateString() === from.toDateString() ? '' : day(from) + ' · ') +
    clock(from, first.getTimezoneOffset() !== from.getTimezoneOffset())
  const caption = recording.live ? t('briefing.recordingSince',{start}) :
    to > from && recording.duration ? t('briefing.recordedFor',{start,duration:recording.duration}) :
    t('briefing.startedAt',{start})
  const note = <div className="brief-recorded">{caption}</div>
  if (!(last > first && to > from)) return note

  // Use one scale for both intervals. Only captured time outside Outlook is striped.
  const left = Math.min(+first, +from), span = Math.max(+last, +to) - left
  const overlap = Math.max(0, Math.min(+last, +to) - Math.max(+first, +from))
  const before = Math.max(0, Math.min(+first, +to) - +from)
  const after = Math.max(0, +to - Math.max(+last, +from))
  const hint = t('briefing.coverage')
  return <>{note}
    <div className="brief-coverage" role="img" aria-label={hint} title={hint}>
      <div style={{marginInlineStart: ((+from-left)/span*100)+'%', width: ((+to-+from)/span*100)+'%'}}>
        {before>0 && <i className="outside" style={{flex:before}}/>}
        {overlap>0 && <i className="inside" style={{flex:overlap}}/>}
        {after>0 && <i className="outside" style={{flex:after}}/>}
      </div>
    </div>
  </>
}

export function OutlookTime({start, end, recording, children}: {
  start:string; end:string; recording?:Recording; children?:React.ReactNode
}) {
  const first = new Date(start), last = new Date(end)
  if (!Number.isFinite(+first)) return <><h2>{t('calendar.meeting')}</h2>{children}</>
  return <>
    <time dateTime={start} className="brief-day" aria-label={day(first)} title={day(first)}>
      {first.getDate()}<small>{first.toLocaleDateString(uiLocale(), {month:'short'}).replace('.', '')}</small>
    </time>
    <div className="brief-appointment">
      <div className="brief-slot"><b>{timeRange(first, last)}</b>{children}</div>
      {recording && <RecordingCoverage first={first} last={last} recording={recording}/>}
    </div>
  </>
}
