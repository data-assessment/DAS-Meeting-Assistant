import { AtlasIcon } from './AtlasIcon'
import { Button } from './Controls'
import { BriefingEditor, type MeetingStamp } from './BriefingEditor'
import { useEffect, useRef, useState } from 'react'
import { t } from './i18n'

export type Person = { id: string; name: string; email: string; source: 'calendar' | 'self' | 'manual' | 'call' | 'contact' }
export type Question = { id: string; label: string; options: string[]; answer: string; field: 'context' | 'owner' | 'recipient' }
export type Task = { included?: boolean; suggested?: boolean; id: string; title: string; owner: string; ownerId: string; recipient: string; due: string; uncertainty: string; questions: Question[] }
export type Draft = { keyPoints: string; summary: string; decisions: string; openQuestions: string; tasks: Task[]; people: Person[] }
export const questionOpen = (q: Question, task: Task) => q.field === 'owner' ? !task.owner.trim() : q.field === 'recipient' ? !task.recipient.trim() && !q.answer.trim() : !q.answer.trim()
export const unresolved = (task: Task) => task.included !== false && (!task.title.trim() || !task.owner.trim() || task.questions.some(q => questionOpen(q, task)))

type TaskEditorProps = {
  meeting: MeetingStamp; task: Task; number: number; people: Person[]
  editable: boolean; locked: boolean; newOwner?: boolean; close: () => void
  change: (update: (draft: Draft) => Draft) => void
}

export function TaskEditor({meeting, task, number, people, editable, locked, newOwner, close, change}:TaskEditorProps) {
  // Finalisation can update the protocol while the editor is open. Only overlay fields
  // the user touched, and match clarification answers by id in the latest task.
  const [patch,setPatch] = useState<Partial<Pick<Task,'owner'|'ownerId'|'title'|'included'|'due'|'recipient'>>>({})
  const [answers,setAnswers] = useState<Record<string,string>>({})
  const [adding,setAdding] = useState(!!newOwner)
  const [name,setName] = useState(''), [email,setEmail] = useState(''), [error,setError] = useState('')
  const [manual,setManual] = useState<Person>()
  const input = useRef<HTMLInputElement>(null)
  useEffect(()=>{ if (adding) input.current?.focus() }, [adding])
  const persons = manual ? [...people,manual] : people
  const draft = {...task,...patch}
  const named = persons.filter(p=>p.name.toLowerCase()===draft.owner.toLowerCase())
  const owner = persons.find(p=>p.id===draft.ownerId) || (named.length===1 ? named[0] : undefined)
  const selected = owner?.id || (draft.owner ? '__retained' : '')
  const dateIsText = !!draft.due && !/^\d{4}-\d{2}-\d{2}$/.test(draft.due)
  const [asText,setAsText] = useState(false)
  const textDate = asText || dateIsText
  function assign(person?: Person) {
    setPatch({...patch,owner:person?.name||'',ownerId:person?.id||''})
    setAdding(false)
  }
  function add() {
    if (!name.trim()) { setError(t('tasks.errors.nameRequired')); return }
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setError(t('tasks.errors.checkEmail')); return }
    const match = persons.find(p=>email.trim() && p.email.toLowerCase()===email.trim().toLowerCase())
    const person: Person = match || {id:crypto.randomUUID(),name:name.trim(),email:email.trim(),source:'manual'}
    if (!match) setManual(person)
    assign(person)
  }
  function save() {
    change(d=>({
      ...d,
      people:manual && manual.id===patch.ownerId ? [...d.people,manual] : d.people,
      tasks:d.tasks.map(row=>row.id!==task.id ? row : {
        ...row,...patch,
        questions:row.questions.map(q=>Object.prototype.hasOwnProperty.call(answers,q.id) ? {...q,answer:answers[q.id]} : q),
      }),
    }))
    close()
  }
  return <BriefingEditor icon="task-check" title={t(editable?'editor.editTask':'briefing.taskTitle')} meeting={meeting}
    save={editable ? save : undefined} cancel={close} disabled={locked||adding||!draft.title.trim()}>
    <label className="editor-field"><span className="editor-label">{t('briefing.taskTitle')}</span>
      <textarea data-initial className="editor-task" rows={1} required maxLength={1000} placeholder={t('editor.task')}
        aria-label={t('tasks.task.edit',{number})} value={draft.title} onChange={e=>setPatch({...patch,title:e.target.value})}/>
    </label>
    <div className="editor-pair">
      <label className="editor-field"><span className="editor-label"><AtlasIcon name="user"/>{t('tasks.owner.label')}</span>
        <select aria-label={t('tasks.owner.ariaLabel',{number})} value={adding?'__add':selected}
          onChange={e=>{
            if (e.target.value==='__add') {setAdding(true);setName('');setEmail('');setError('')}
            else if (e.target.value==='__retained') setAdding(false)
            else assign(persons.find(p=>p.id===e.target.value))
          }}>
          <option value="">{t('protocol.ownerOpen')}</option>
          {(['self','calendar','call','contact','manual'] as const).map(source=>persons.some(p=>p.source===source) &&
            <optgroup key={source} label={t(`tasks.source.${source}`)}>
              {persons.filter(p=>p.source===source).map(p=><option key={p.id} value={p.id}>
                {p.name}{p.source==='self'?t('tasks.owner.me'):''}{persons.some(other=>other.id!==p.id && other.name===p.name)?' · '+p.email:''}
              </option>)}
            </optgroup>)}
          {selected==='__retained' && <option value="__retained">{draft.owner}</option>}
          <option value="__add">{t('tasks.owner.addAnother')}</option>
        </select>
      </label>
      <div className="editor-field">
        <div className="editor-label"><button type="button" className="editor-date-mode" disabled={dateIsText}
          title={t(textDate?'editor.pickDate':'editor.freeDate')} aria-label={t(textDate?'editor.pickDate':'editor.freeDate')}
          onClick={()=>setAsText(!textDate)}><AtlasIcon name={textDate?'pencil':'calendar-days'}/></button>{t('tasks.task.due')}</div>
        <input aria-label={t('tasks.task.due')} type={textDate?'text':'date'} maxLength={100} value={draft.due||''}
          onChange={e=>{ if (textDate) setAsText(true); setPatch({...patch,due:e.target.value}) }}/>
      </div>
    </div>
    {adding && <div className="new-person" onKeyDown={e=>{if(e.key==='Enter' && e.target instanceof HTMLInputElement){e.preventDefault();add()}}}>
      <label className="editor-field"><span className="editor-label">{t('tasks.newPerson.name')}</span>
        <input ref={input} aria-label={t('tasks.newPerson.nameAria')} value={name} maxLength={200} onChange={e=>setName(e.target.value)}/>
      </label>
      <label className="editor-field"><span className="editor-label">{t('tasks.newPerson.email')}</span>
        <input type="email" aria-label={t('tasks.newPerson.emailAria')} value={email} maxLength={300} onChange={e=>setEmail(e.target.value)}/>
      </label>
      {error && <div role="alert">{error}</div>}
      <div className="ui-actions">
        <Button compact variant="primary" onClick={add}>{t('tasks.newPerson.add')}</Button>
        <Button compact onClick={()=>setAdding(false)}>{t('tasks.newPerson.cancel')}</Button>
      </div>
    </div>}
    <label className="editor-field"><span className="editor-label"><AtlasIcon name="send"/>{t('tasks.task.recipient')}</span>
      <input maxLength={300} placeholder={t('editor.recipient')} value={draft.recipient||''} onChange={e=>setPatch({...patch,recipient:e.target.value})}/>
    </label>
    {task.questions.filter(q=>q.field!=='owner').map(q=>{
      const answer=answers[q.id]??q.answer
      return <div key={q.id} className="editor-field">
        <span className="editor-label"><AtlasIcon name="question"/>{q.label}</span>
        {q.options.length ? <div className="ui-actions" role="group" aria-label={q.label}>{q.options.map(option=>
          <Button compact key={option} aria-pressed={answer===option} onClick={()=>setAnswers({...answers,[q.id]:option})}>{option}</Button>)}</div>
          : <textarea rows={1} maxLength={1000} value={answer} aria-label={t('tasks.task.answerPrefix')+q.label}
            onChange={e=>setAnswers({...answers,[q.id]:e.target.value})}/>}
      </div>
    })}
    {task.suggested===false && <div>{t('tasks.task.noLongerSuggested')}</div>}
    <div className="editor-divider"/>
    <label className="editor-include">{t('editor.include')}
      <input type="checkbox" checked={draft.included!==false} onChange={e=>setPatch({...patch,included:e.target.checked})}/>
    </label>
    {draft.included===false && <div>{t('tasks.task.deselected')}</div>}
  </BriefingEditor>
}
