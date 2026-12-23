import { Button } from './Controls'
import { type Preparation } from './BriefingEditor'
import { PreparationCard, prepKeys } from './PreparationCard'
import { useEffect, useRef, useState } from 'react'
import { useMenuPosition } from './useMenuPosition'
import { t } from './i18n'
import { AtlasIcon } from './AtlasIcon'
import { detailRequest } from './detailRequest'

const icons = {
  edit:'pencil', preparation:'preparation', outlook:'calendar-days', delete:'trash',
  copy:'copy', onenote:'notebook',
} as const
export type MeetingAction = keyof typeof icons
export type MenuItem = {action: MeetingAction; label:string; unavailable?:string}

export function MeetingMenu({label, items, choose, more=false, meeting, prepare=false, disabled=false}: {
  label:string; items:MenuItem[]; choose:(action:MeetingAction)=>void; more?:boolean; meeting?:string; prepare?:boolean; disabled?:boolean
}) {
  const [open,setOpen]=useState(false)
  const root=useRef<HTMLDivElement>(null), trigger=useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  useMenuPosition(open, setOpen, trigger, popup)
  useEffect(()=>{
    if (!open) return
    root.current?.querySelector<HTMLButtonElement>('[role=menuitem]')?.focus()
    const outside=(e:PointerEvent)=>{if(!root.current?.contains(e.target as Node)) setOpen(false)}
    document.addEventListener('pointerdown',outside)
    return ()=>document.removeEventListener('pointerdown',outside)
  },[open])
  return <div className="follow-menu" ref={root} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setOpen(false)}}
    onKeyDown={e=>{
      if(e.key==='Escape'){setOpen(false);trigger.current?.focus();e.stopPropagation()}
      if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return
      e.preventDefault()
      if(!open){setOpen(true);return}
      const buttons=Array.from(root.current!.querySelectorAll<HTMLButtonElement>('[role=menuitem]'))
      const idx=buttons.indexOf(document.activeElement as HTMLButtonElement)
      buttons[e.key==='Home'?0:e.key==='End'?buttons.length-1:(idx+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus()
    }}>
    {prepare ? <Button ref={trigger} aria-haspopup="menu" aria-expanded={open} onClick={()=>setOpen(!open)}>
      <AtlasIcon name="add"/>{label}<AtlasIcon name="down"/>
    </Button> : <button className={'action '+(more?'dots':'export-toggle')} ref={trigger} disabled={disabled} aria-haspopup="menu" aria-expanded={open}
      aria-label={more?label+' · '+meeting:label} onClick={()=>setOpen(!open)}>
      {more ? <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="3.3" strokeLinecap="round" aria-hidden="true"><path d="M12 5h.02M12 12h.02M12 19h.02"/></svg> : <><span>{label}</span><AtlasIcon name="down"/></>}
    </button>}
    {open && <div ref={popup} role="menu" aria-label={label} className="follow-popup">{items.map(item=><button key={item.action} role="menuitem" type="button"
      className={item.action==='delete'?'danger':''} aria-disabled={!!item.unavailable}
      onClick={()=>{if(item.unavailable)return;setOpen(false);trigger.current?.focus();choose(item.action)}}>
      <AtlasIcon name={icons[item.action]}/>
      <span>{item.label}{item.unavailable && <small>{item.unavailable}</small>}</span></button>)}</div>}
  </div>
}

export function moreItems(locked:boolean, detail?:{hasEvent:boolean; busy:boolean}):MenuItem[] {
  const items:MenuItem[] = [{action:'edit',label:t('follow.editMeeting')}]
  if (detail) items.push({action:'preparation',label:t('follow.editPreparation'),unavailable:detail.busy?t('follow.busy'):undefined})
  if (detail?.hasEvent) items.push({action:'outlook',label:t('follow.outlookDetails')})
  items.push({action:'delete',label:t('follow.delete'),unavailable:locked?t('follow.busy'):undefined})
  return items
}

function preparationFields(context:Partial<Preparation>) {
  return Object.fromEntries(prepKeys.map(key=>[key,context[key] || ''])) as Preparation
}

export function SavedPreparation({id,calendarId,locked,editing,setEditing,reviewing}:{
  id:string; calendarId?:string; locked:boolean; editing:boolean
  setEditing:(editing:boolean)=>void; reviewing:(active:boolean)=>void
}) {
  const [original,setOriginal]=useState<Preparation>(), [form,setForm]=useState<Preparation>()
  const [error,setError]=useState(''), [busy,setBusy]=useState(false), [attempt,setAttempt]=useState(0)
  const [saved,setSaved]=useState(false)
  const endpoint='/api/notes/'+id+'/preparation'
  useEffect(()=>{
    let current=true
    setError('');setOriginal(undefined);setForm(undefined)
    detailRequest('/api/notes/preparation/'+id).then(data=>{
      if(current)setOriginal(preparationFields(data.context))
    }).catch(e=>{if(current)setError(e.message)})
    return ()=>{current=false}
  },[id,attempt])
  function close(){
    setForm(undefined);setEditing(false);setError('')
  }
  const changed=prepKeys.filter(key=>form && form[key]!==original?.[key])
  async function save(){
    if(!original || !form || busy || locked || !changed.length)return
    setBusy(true);setError('')
    const subset=(v:Preparation)=>Object.fromEntries(changed.map(key=>[key,v[key]]))
    try {
      const data=await detailRequest(endpoint,{calendarId,previous:subset(original),values:subset(form)})
      setOriginal(preparationFields(data.context));close();setSaved(true)
    } catch(e){setError((e as Error).message)} finally{setBusy(false)}
  }
  return <>
    {error && <p role="alert" className="notice">{error} {!original && <>
      <Button onClick={()=>setAttempt(a=>a+1)}>{t('common.retry')}</Button>
      {editing && <Button onClick={close}>{t('common.cancel')}</Button>}
    </>}</p>}
    {original ? <PreparationCard value={form || original} editing={editing} saved={saved && !editing}
      edit={()=>{setEditing(true);setSaved(false);setError('')}} cancel={close}
      disabled={busy || locked} dirty={!!changed.length} change={patch=>setForm(previous=>({...previous || original,...patch}))}
      save={()=>void save()} reviewing={reviewing}
      suggest={calendarId ? async()=>{
        setError('')
        return (await detailRequest(endpoint+'/suggest',{calendarId})).fields
      } : undefined}/> : !error && <span className="notes-spinner" aria-label={t('advancedText.loading')}/>}
  </>
}
