import { useEffect, useRef, useState } from 'react'
import { NotesTasks, type Draft, type Person, type Task } from './NotesTasks'
import { t } from './i18n'

export function ProtocolTasks({ draft, people, editable, change, sources, completed=[], onComplete, completionLocked }: {
  completed?: string[]; onComplete?:(id:string,done:boolean)=>void; completionLocked?:boolean;
  draft: Draft; people: Person[]; editable: boolean;
  change: (update: (draft: Draft) => Draft) => void; sources?: (id: string) => void
}) {
  const [expanded, setExpanded] = useState(draft.tasks[0]?.id)
  const [editing, setEditing] = useState<string | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const persons = [...new Map([...people, ...draft.people].map(p => [p.id, p])).values()]
  const patch = (id: string, value: Partial<Task>) => change(d => ({ ...d, tasks: d.tasks.map(task => task.id === id ? { ...task, ...value } : task) }))
  useEffect(() => { if (editing) dialog.current?.showModal(); else dialog.current?.close() }, [editing])
  const owner = (task: Task, index: number) => <label>{t('tasks.owner.label')}<select aria-label={t('tasks.owner.ariaLabel', { number: index + 1 })} disabled={!editable} value={task.ownerId || task.owner || ''} onChange={e => {
    if (e.target.value === '__edit') { setEditing(task.id); return }
    const person = persons.find(p => p.id === e.target.value)
    patch(task.id, { ownerId: person?.id || '', owner: person?.name || '' })
  }}>
    <option value="">{t('protocol.ownerOpen')}</option>
    {persons.map(person => <option key={person.id} value={person.id}>{person.name}{persons.filter(other => other.name === person.name).length > 1 && person.email ? ' · ' + person.email : ''}</option>)}
    {task.owner && !persons.some(p => p.id === task.ownerId) && <option value={task.owner}>{task.owner}</option>}
    <option value="__edit">{t('tasks.owner.addAnother')}</option>
  </select></label>
  return <>
    {[false,true].map(done=>{
      const group=draft.tasks.map((task,index)=>({task,index})).filter(({task})=>completed.includes(task.id)===done)
      if(!group.length)return null
      return <section className="follow-task-group" key={String(done)}><h3>{t(done?'follow.done':'follow.open')}</h3>{group.map(({task,index}) => <div className={'review-task' + (task.included === false ? ' task-excluded' : '')} key={task.id}>
      <div className="check"><input type="checkbox" aria-label={t(done?'follow.reopen':'follow.complete')+' · '+task.title} checked={done} disabled={completionLocked||!onComplete} onChange={e=>onComplete?.(task.id,e.target.checked)}/><button className="protocol-task-title" aria-label={t('tasks.task.edit', { number: index + 1 }) + ': ' + task.title} onClick={() => setEditing(task.id)}>{task.title}</button></div>
      {expanded === task.id ? <><div className="form-grid">{owner(task, index)}<label>{t('protocol.due')}<input aria-label={t('tasks.task.due') + ': ' + task.title} placeholder={t('protocol.noDue')} disabled={!editable} maxLength={100} value={task.due} onChange={e => patch(task.id, { due: e.target.value })} /></label></div>{sources && <button className="text-action" onClick={() => sources(task.id)}>{t('protocol.source')}</button>}</>
        : !task.owner ? owner(task, index) : <button className="protocol-task-metadata" onClick={() => setExpanded(task.id)}><p>{`${task.owner} · ${task.due || t('protocol.dueOpen')}`}</p></button>}
      {task.suggested === false && <p>{t('tasks.task.noLongerSuggested')}</p>}
    </div>)}</section>})}
    <dialog ref={dialog} className="protocol-task-dialog" onCancel={() => setEditing(null)} onClose={() => setEditing(null)}>
      <h2>{t('protocol.tasks')}</h2>
      {editing && <NotesTasks draft={{ ...draft, tasks: draft.tasks.filter(task => task.id === editing) }} people={people} peopleNote="" editable={editable} expanded change={update => change(current => {
        const updated = update({ ...current, tasks: current.tasks.filter(task => task.id === editing) })
        return { ...current, people: updated.people, tasks: current.tasks.map(task => updated.tasks.find(value => value.id === task.id) || task) }
      })} sources={sources && (id => { setEditing(null); sources(id) })} />}
      <button className="action" onClick={() => setEditing(null)}>{t('protocol.done')}</button>
    </dialog>
  </>
}
