import { Button } from './Controls'
import { useEffect, useRef, useState } from 'react'
import type { MeetingStamp } from './BriefingEditor'
import { TaskEditor, type Draft, type Person, type Task } from './NotesTasks'
import { t, uiLocale } from './i18n'
import { AtlasIcon } from './AtlasIcon'

type Props = {
  meeting: MeetingStamp
  draft: Draft; people: Person[]; editable: boolean
  change: (update: (draft: Draft) => Draft) => void
  completed: string[]; onComplete: (id:string,done:boolean)=>void; completionLocked:boolean
  addTask: (title:string) => void; addingDisabled: boolean
  refreshPeople?: () => void; connectPeople?: () => void; peopleNote: string
}

type Editor = {kind:'add'|'people'} | {kind:'edit'|'due'; id:string; newOwner?:boolean}

function dueLabel(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value))
    ? new Date(value+'T12:00:00').toLocaleDateString(uiLocale(),{day:'numeric', month:'short',year:'numeric'})
    : value || t('protocol.due')
}

export function ProtocolTasks({meeting,draft,people,editable,change,completed,onComplete,completionLocked,
  addTask,addingDisabled,refreshPeople,connectPeople,peopleNote}: Props) {
  const [editor,setEditor] = useState<Editor | null>(null)
  const [value,setValue] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const active = editor && 'id' in editor ? draft.tasks.find(task=>task.id===editor.id) : undefined
  useEffect(()=>{
    if(editor && editor.kind!=='edit') dialog.current?.showModal()
    else dialog.current?.close()
  },[editor])
  const persons = [...new Map([...people,...draft.people].map(p=>[p.id,p])).values()]
  function patch(id:string, fields:Partial<Task>) {
    change(d=>({...d, tasks:d.tasks.map(row=>row.id===id?{...row,...fields}:row)}))
  }
  function assign(id:string, key:string) {
    if(key==='__edit') return setEditor({kind:'edit',id,newOwner:true})
    if(key==='__refresh') return setEditor({kind:'people'})
    const person = persons.find(p=>p.id===key)
    patch(id,{ownerId:person?.id || '',owner:person?.name || ''})
  }
  const included = draft.tasks.filter(task=>task.included!==false)
  const doneCount = included.filter(task=>completed.includes(task.id)).length
  const full = draft.tasks.length>=40
  const close = () => setEditor(null)
  const doneButton = <Button variant="primary" onClick={close}>{t('protocol.done')}</Button>
  return <>
    <div className="brief-progress">
      <div role="status">
        <progress value={doneCount} max={included.length||1} aria-label={t('protocol.tasks')}/>
        {t('briefing.progress',{done:doneCount,count:included.length})}
      </div>
      {editable && <Button variant="text" disabled={addingDisabled || full} title={full?t('briefing.limit'):undefined}
        onClick={()=>{setValue('');setEditor({kind:'add'})}}><AtlasIcon name="add"/>{t('briefing.add')}</Button>}
    </div>
    {full && <p className="quiet">{t('briefing.limit')}</p>}
    {[false,true].map(done=>{
      const group = draft.tasks.map((task,index)=>({task,index})).filter(({task})=>completed.includes(task.id)===done)
      if(!group.length)return null
      return <section className="follow-task-group" key={String(done)}>
        {done && <h3>{t('follow.done')}</h3>}
        {group.map(({task,index})=>{
          const ownerLabel = t('tasks.owner.ariaLabel',{number:index+1})
          const known = persons.find(p=>p.id===task.ownerId)
          return <div key={task.id} className={'brief-task'+(done?' is-done':'')+(task.included===false?' task-excluded':'')}>
            <input type="checkbox" aria-label={t(done?'follow.reopen':'follow.complete')+' · '+task.title}
              checked={done} disabled={completionLocked} onChange={e=>onComplete(task.id,e.target.checked)}/>
            <button className="protocol-task-title" aria-label={t('tasks.task.edit',{number:index+1})+': '+task.title}
              onClick={()=>setEditor({kind:'edit',id:task.id})}>{task.title || t('tasks.inline.describeTask')}</button>
            <div className="brief-fields">
              <label className="brief-owner" title={ownerLabel}>
                <AtlasIcon name="assign"/><span>{task.owner || t('briefing.assign')}</span>
                <select aria-label={ownerLabel} disabled={!editable} value={known?.id || (task.owner?'__retained':'')}
                  onChange={e=>assign(task.id,e.target.value)}>
                  <option value="">{t('protocol.ownerOpen')}</option>
                  {task.owner && !known && <option value="__retained" disabled>{task.owner}</option>}
                  <option value="__edit">{t('tasks.owner.addAnother')}</option>
                  {refreshPeople && <option value="__refresh">{t('briefing.refresh')}…</option>}
                  {persons.map(person=><option key={person.id} value={person.id}>{person.name}
                    {persons.some(other=>other.id!==person.id&&other.name===person.name)?' · '+person.email:''}</option>)}
                </select>
              </label>
              <button disabled={!editable} aria-label={t('tasks.task.due')+' · '+task.title}
                onClick={()=>{setValue(task.due);setEditor({kind:'due',id:task.id})}}>
                <AtlasIcon name="calendar"/>{dueLabel(task.due)}
              </button>
            </div>
            {task.included===false && <p>{t('briefing.exclude')}</p>}
            {task.suggested===false && <p>{t('tasks.task.noLongerSuggested')}</p>}
          </div>
        })}
      </section>
    })}
    {editor?.kind==='edit' && active && <TaskEditor key={active.id} task={active} people={persons}
      number={draft.tasks.indexOf(active)+1} meeting={meeting} newOwner={editor.newOwner}
      locked={addingDisabled} editable={editable} close={close} change={change}/>}
    <dialog ref={dialog} className="protocol-task-dialog" onClose={close} onCancel={close}>
      {editor?.kind==='people' && <>
        <div className="section-title"><h2>{t('briefing.refresh')}</h2>{doneButton}</div>
        <p>{t('briefing.suggestions')}</p>
        <Button disabled={addingDisabled} onClick={()=>{close();refreshPeople?.()}}>{t('briefing.refresh')}</Button>
        {peopleNote && <p>{peopleNote}</p>}
        {connectPeople && <><p>{t('meeting.tasks.peopleAccessHint')}</p>
          <Button disabled={addingDisabled} onClick={()=>{close();connectPeople()}}>{t('meeting.tasks.connectPeople')}</Button></>}
      </>}
      {(editor?.kind==='add'||editor?.kind==='due') && <form className="brief-form" onSubmit={e=>{
        e.preventDefault()
        if(!editable || addingDisabled)return
        if(editor.kind==='add'){
          if(full || !value.trim())return
          addTask(value.trim())
        }else if(active)patch(active.id,{due:value.trim()})
        close()
      }}>
        <h2>{t(editor.kind==='add'?'briefing.add':'protocol.due')}</h2>
        {editor.kind==='add'
          ? <textarea aria-label={t('briefing.taskTitle')} required rows={3} maxLength={1000} value={value} onChange={e=>setValue(e.target.value)}/>
          : <>
            <p>{active?.title}</p>
            <label>{t('briefing.date')}<input type="date" value={/^\d{4}-\d{2}-\d{2}$/.test(value)?value:''} onChange={e=>setValue(e.target.value)}/></label>
            <input aria-label={t('protocol.due')} maxLength={100} value={value} placeholder={t('protocol.noDue')} onChange={e=>setValue(e.target.value)}/>
          </>}
        <div className="actions">
          <Button type="button" onClick={close}>{t('common.cancel')}</Button>
          <Button variant="primary" type="submit" disabled={!editable||addingDisabled||(editor.kind==='add'&&(!value.trim()||full))}>{t('rename.save')}</Button>
        </div>
      </form>}
    </dialog>
  </>
}
