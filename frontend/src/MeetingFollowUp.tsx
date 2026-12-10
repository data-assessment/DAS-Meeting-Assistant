import { useEffect, useRef, useState } from 'react'
import { t } from './i18n'
import { detailRequest } from './MeetingPreparation'

export type MeetingAction = 'edit'|'delete'|'copy'|'onenote'
export type MenuItem = {action: MeetingAction; label:string; unavailable?:string}

export function MeetingMenu({label, items, choose, more=false, meeting}: {
  label:string; items:MenuItem[]; choose:(action:MeetingAction)=>void; more?:boolean; meeting:string
}) {
  const [open,setOpen]=useState(false)
  const root=useRef<HTMLDivElement>(null), trigger=useRef<HTMLButtonElement>(null)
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
    <button className={'action '+(more?'dots':'export-toggle')} ref={trigger} aria-haspopup="menu" aria-expanded={open}
      aria-label={more?label+' · '+meeting:label} onClick={()=>setOpen(!open)}>{more?'⋮':label+' ▾'}</button>
    {open && <div role="menu" aria-label={label} className="follow-popup">{items.map(item=><button key={item.action} role="menuitem" type="button"
      className={item.action==='delete'?'danger':''} aria-disabled={!!item.unavailable}
      onClick={()=>{if(item.unavailable)return;setOpen(false);trigger.current?.focus();choose(item.action)}}>
      {item.label}{item.unavailable && <small>{item.unavailable}</small>}</button>)}</div>}
  </div>
}

export const moreItems=(locked:boolean):MenuItem[]=>[
  {action:'edit',label:t('protocol.edit')},
  {action:'delete',label:t('follow.delete'),unavailable:locked?t('follow.busy'):undefined},
]

const prepKeys=['project','agenda','background','vocabulary'] as const
type Preparation=Record<typeof prepKeys[number],string>

export function SavedPreparation({id,locked}:{id:string;locked:boolean}) {
  const [original,setOriginal]=useState<Preparation|null>(null), [form,setForm]=useState<Preparation|null>(null)
  const [error,setError]=useState(''),[busy,setBusy]=useState(false),[attempt,setAttempt]=useState(0)
  useEffect(()=>{
    let current=true
    setError('');setOriginal(null);setForm(null)
    detailRequest('/api/notes/preparation/'+id).then(data=>{
      if(current)setOriginal(Object.fromEntries(prepKeys.map(key=>[key,data.context[key]||''])) as Preparation)
    }).catch(e=>{if(current)setError(e.message)})
    return ()=>{current=false}
  },[id,attempt])
  async function save(){
    if(!original||!form)return
    setBusy(true);setError('')
    const keys=prepKeys.filter(key=>form[key]!==original[key])
    const subset=(v:Preparation)=>Object.fromEntries(keys.map(key=>[key,v[key]]))
    try{const data=await detailRequest('/api/notes/'+id+'/preparation',{previous:subset(original),values:subset(form)})
      setOriginal(Object.fromEntries(prepKeys.map(key=>[key,data.context[key]||''])) as Preparation);setForm(null)
    }catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  return <section className="surface follow-preparation"><div className="section-title"><h2>{t('follow.prep')}</h2>
    {!form && <button className="text-action" disabled={!original||locked} onClick={()=>{setForm(original);setError('')}}>{t(original && Object.values(original).some(Boolean)?'protocol.edit':'advancedText.add')}</button>}</div>
    {error && <p role="alert">{error} {!original&&<button onClick={()=>setAttempt(a=>a+1)}>{t('common.retry')}</button>}</p>}
    {form ? <form onSubmit={e=>{e.preventDefault();void save()}}><div className="actions"><button type="button" className="action" disabled={busy} onClick={()=>setForm(null)}>{t('common.cancel')}</button><button className="action primary" disabled={busy||locked}>{t('rename.save')}</button></div>
      {prepKeys.map(k=><label key={k}>{t(`follow.${k}`)}<textarea rows={k==='project'?1:2} maxLength={k==='project'?200:k==='background'?4000:2000} value={form[k]} onChange={e=>setForm({...form,[k]:e.target.value})}/></label>)}</form>
      : original ? Object.values(original).some(Boolean)?<dl>{prepKeys.filter(k=>original[k]).map(k=><div key={k}><dt>{t(`follow.${k}`)}</dt><dd>{original[k]}</dd></div>)}</dl>:<p>{t('follow.noPrep')}</p>:!error&&<span className="notes-spinner" aria-label={t('advancedText.loading')}/>}
  </section>
}
