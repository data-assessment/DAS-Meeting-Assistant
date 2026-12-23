import { Button } from './Controls'
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { AtlasIcon } from './AtlasIcon'
import { timeRange, type Recording } from './MeetingTimes'
import { t, uiLocale } from './i18n'

export type MeetingStamp = Recording & { title: string }

function Stamp({ meeting, compact }: { meeting: MeetingStamp; compact: boolean }) {
  const start = new Date(meeting.started), end = meeting.live ? new Date() : new Date(meeting.ended)
  return <div>
    {!compact && <div className="editor-subject" title={meeting.title}>{meeting.title}</div>}
    <div className={'editor-meta'+(compact?' compact':'')}>
      {Number.isFinite(+start) && <><AtlasIcon name="calendar-days"/>
        {start.toLocaleDateString(uiLocale(), {day:'numeric', month:'short', year:'numeric'})}<span>·</span></>}
      {compact ? <span className="editor-reference" title={meeting.title}>{meeting.title}</span> :
        Number.isFinite(+start) && <><AtlasIcon name="mic"/>{timeRange(start, end, meeting.live)}</>}
      {!meeting.live && end >= start && meeting.duration && <><span>·</span>{meeting.duration}</>}
    </div>
  </div>
}

type EditorProps = {
  inline?: boolean
  icon: 'preparation' | 'edit-document' | 'task-check'
  title: string; meeting?: MeetingStamp; children: ReactNode; className?: string; shortcuts?: ReactNode
  busy?: boolean; disabled?: boolean; error?: string; cancel: () => void; save?: () => void
}

export function BriefingEditor({ icon, title, meeting, children, className='', shortcuts, busy, disabled, error, cancel, save, inline }: EditorProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const id = useId()
  useLayoutEffect(() => {
    const node = dialog.current
    node?.showModal()
    form.current?.querySelector<HTMLElement>('[data-initial]:enabled')?.focus({preventScroll:true})
    return () => node?.close()
  }, [inline])
  const editor = <form ref={form} className={className} onSubmit={e=>{ e.preventDefault(); if (!busy && !disabled) save?.() }}>
      <div className="editor-band">
        <div className="editor-toolbar">
          <h2 id={id}><AtlasIcon name={icon}/>{title}</h2>
          <div className="editor-tools">
            <Button variant="text" type="button" disabled={busy} onClick={cancel}>{t(save?'common.cancel':'protocol.done')}</Button>
            {save && <Button variant="primary" type="submit" disabled={busy || disabled}>
              <AtlasIcon name="tick"/>{t(busy?'summary.saving':'rename.save')}
            </Button>}
          </div>
        </div>
        {shortcuts}
        {meeting && <Stamp meeting={meeting} compact={icon==='task-check'}/>}
        {error && <div role="alert">{error}</div>}
      </div>
      <div className="editor-scroll">
        <fieldset className="editor-fields" disabled={busy || !save}>{children}</fieldset>
      </div>
    </form>
  if (inline) return <section className="brief-editor inline-editor" role="dialog" aria-modal="false" aria-labelledby={id}
    onKeyDown={e=>{if(e.key==='Escape' && !busy){ e.preventDefault(); cancel() }}}>{editor}</section>
  return <dialog ref={dialog} className="brief-editor" aria-labelledby={id}
    onCancel={e=>{ e.preventDefault(); if (!busy) cancel() }}>{editor}</dialog>
}

const additions = { agenda:'addTopic', decisions:'addDecision', openQuestions:'addQuestion' }
type ListKind = keyof typeof additions

// Keep the stored text (including Markdown markers) untouched until a row is edited.
function splitRows(value: string) {
  return value.split(/\r?\n/).map(line => {
    const prefix = line.match(/^\s*(?:[-*+•]|\d+[.)])\s+/)?.[0] || ''
    return {prefix, text:line.slice(prefix.length)}
  })
}

export function EditorList({ kind, value, change, disabled }: {
  kind: ListKind; value: string; change: (next: string) => void; disabled?: boolean
}) {
  const [rows,setRows] = useState(()=>splitRows(value || (kind==='agenda'?'':'- ')))
  const group = useRef<HTMLDivElement>(null)
  const focus = useRef<number|null>(null)
  const label = kind==='openQuestions' ? t('editor.questions') : t(`follow.${kind}`), max = kind==='agenda' ? 2000 : 8000
  useLayoutEffect(()=>{
    if (focus.current===null) return
    group.current?.querySelectorAll('textarea')[focus.current]?.focus()
    focus.current=null
  }, [rows])
  function replace(index:number, count:number, next:typeof rows, focusIndex?:number) {
    const updated = rows.slice()
    updated.splice(index,count,...next)
    if (!updated.length) updated.push({prefix:kind==='agenda'?'':'- ',text:''})
    if (focusIndex!==undefined) focus.current=Math.min(focusIndex,updated.length-1)
    setRows(updated)
    change(updated.map(r=>r.text.trim() ? r.prefix+r.text : '').join('\n').trimEnd())
  }
  function insert(index:number) {
    replace(index,0,[{prefix:kind==='agenda'?'':'- ',text:''}],index)
  }
  return <div className="editor-field" ref={group} data-editor-section={kind}>
    <div className="editor-label">{label}
      <button type="button" disabled={disabled} onClick={()=>insert(rows.length)}>
        <AtlasIcon name="add"/>{t(`editor.${additions[kind]}`)}
      </button>
    </div>
    {rows.map((row,i)=><div className={'editor-row '+kind} key={i}>
      <span aria-hidden="true">{kind==='agenda' ? i+1 : <AtlasIcon name={kind==='decisions'?'tick':'question'}/>}</span>
      <textarea rows={1} aria-label={i ? label+' '+(i+1) : label} placeholder={t(`editor.${kind}`)} disabled={disabled} value={row.text}
        onChange={e=>{
          const [first,...rest] = e.target.value.split(/\r?\n/)
          replace(i,1,[{...row,text:first},...rest.flatMap(splitRows)],rest.length ? i+rest.length : undefined)
        }}
        onKeyDown={e=>{
          if (e.key!=='Enter' || e.nativeEvent.isComposing) return
          e.preventDefault()
          const {selectionStart,selectionEnd}=e.currentTarget
          replace(i,1,[{...row,text:row.text.slice(0,selectionStart)},
            {prefix:kind==='agenda'?'':'- ',text:row.text.slice(selectionEnd)}],i+1)
        }}/>
      <button type="button" disabled={disabled || (rows.length===1 && !row.text)}
        aria-label={t('editor.remove',{item:label+' '+(i+1)})} onClick={()=>replace(i,1,[],i)}>
        <AtlasIcon name="cross"/>
      </button>
    </div>)}
    {value.length>max && <div role="alert">{t('editor.limit',{max})}</div>}
  </div>
}

function splitTerms(text:string) {
  return text.split(/[,\r\n]/).map(s=>s.trim()).filter(Boolean)
}

function Terms({value,change}:{value:string;change:(value:string)=>void}) {
  const [terms,setTerms]=useState(()=>splitTerms(value))
  const [pending,setPending]=useState('')
  const input=useRef<HTMLInputElement>(null)
  function update(items:string[],text:string) {
    setTerms(items);setPending(text)
    // Saving directly from the input must include the last term even without Enter.
    change([...items,...splitTerms(text)].join(', '))
  }
  function add() {
    update([...terms,...splitTerms(pending)],'')
    input.current?.focus()
  }
  return <div className="editor-field">
    <div className="editor-label">{t('follow.vocabulary')}</div>
    <div className="editor-tags">
      {terms.map((term,i)=><span key={i}>{term}
        <button type="button" aria-label={t('editor.remove',{item:term})} onClick={()=>update(terms.filter((_,idx)=>idx!==i),pending)}>
          <AtlasIcon name="cross"/>
        </button>
      </span>)}
      <div>
        <input ref={input} type="text" aria-label={t('editor.addTerm')} placeholder={t('editor.addTerm')} value={pending}
          onChange={e=>update(terms,e.target.value)} onKeyDown={e=>{
            if ((e.key==='Enter'||e.key===',') && !e.nativeEvent.isComposing) {e.preventDefault();add()}
          }}/>
        <button type="button" aria-label={t('editor.addTerm')} onClick={add}><AtlasIcon name="add"/></button>
      </div>
    </div>
    {value.length>2000 && <div role="alert">{t('editor.limit',{max:2000})}</div>}
  </div>
}

export type Preparation = {project:string;agenda:string;background:string;vocabulary:string}
export const preparationTooLong = (form:Preparation) => form.agenda.length>2000 || form.vocabulary.length>2000

export function PreparationFields({form,change}:{form:Preparation;change:(patch:Partial<Preparation>)=>void}) {
  return <>
    <label className="editor-field"><span className="editor-label">{t('follow.project')}</span>
      <input data-initial maxLength={200} placeholder={t('editor.project')} value={form.project} onChange={e=>change({project:e.target.value})}/>
    </label>
    <EditorList kind="agenda" value={form.agenda} change={agenda=>change({agenda})}/>
    <label className="editor-field"><span className="editor-label">{t('follow.background')}</span>
      <textarea rows={1} maxLength={4000} placeholder={t('editor.background')} value={form.background} onChange={e=>change({background:e.target.value})}/>
    </label>
    <Terms value={form.vocabulary} change={vocabulary=>change({vocabulary})}/>
  </>
}
