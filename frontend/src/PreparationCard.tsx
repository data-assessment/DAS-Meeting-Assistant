import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Button, Card } from './Controls'
import { AtlasIcon } from './AtlasIcon'
import { PreparationFields, preparationTooLong, type Preparation } from './BriefingEditor'
import { t } from './i18n'
import './preparation-card.css'

export const prepKeys=['project','agenda','background','vocabulary'] as const
type Field = typeof prepKeys[number]
type Preview = {fields:Partial<Preparation>; available:Field[]; selected:Field[]}

type Props = {
  value:Preparation; editing:boolean; saved:boolean; disabled:boolean; dirty:boolean
  edit:()=>void; cancel:()=>void; save:()=>void; change:(patch:Partial<Preparation>)=>void
  reviewing:(active:boolean)=>void; suggest?:()=>Promise<Partial<Preparation>>
  saveLabel?:string; children?:ReactNode
}

/** The meeting owns persistence and the draft. Suggestions stay local until explicitly applied. */
export function PreparationCard({value,editing,saved,disabled,dirty,edit,cancel,save,change,
  reviewing,suggest,saveLabel,children}:Props) {
  const root=useRef<HTMLElement>(null)
  const [preview,setPreview]=useState<Preview>()
  const [reading,setReading]=useState(false)
  const [error,setError]=useState('')
  const keys=prepKeys.filter(key=>value[key].trim())
  const filled=keys.length>0
  const locked=disabled || reading
  const showingPreview=!!preview
  const previous=useRef<'edit'|'preview'|'view'>('view')
  useLayoutEffect(()=>{
    const mode=showingPreview?'preview':editing?'edit':'view'
    if(previous.current===mode)return
    const target=showingPreview?'.preview-cancel':editing?'.plan-local input, [data-initial]':
      previous.current==='preview'?'.outlook-fill':'.preparation-edit'
    previous.current=mode
    root.current?.closest('.page-scroll')?.scrollTo(0,0)
    root.current?.querySelector<HTMLElement>(target)?.focus({preventScroll:true})
  },[editing,showingPreview])

  async function fill() {
    if(!suggest || locked)return
    setReading(true);setError('');reviewing(true)
    try {
      const fields=await suggest()
      const available=prepKeys.filter(key=>fields[key]?.trim() && fields[key]!==value[key])
      setPreview({fields,available,selected:available.filter(key=>!value[key].trim())})
    } catch(e) {
      reviewing(false);setError(e instanceof Error?e.message:t('errors.actionFailed'))
    } finally {setReading(false)}
  }
  function dismiss() {
    setError('')
    if(preview){setPreview(undefined);reviewing(false)}
    else cancel()
  }
  function apply() {
    if(!preview?.selected.length || locked)return
    change(Object.fromEntries(preview.selected.map(key=>[key,preview.fields[key]])))
    setPreview(undefined);reviewing(false);edit()
  }
  const outlook=suggest && <Button compact className="outlook-fill" variant={!filled&&!editing?'primary':'secondary'}
    disabled={locked} aria-busy={reading} onClick={()=>void fill()}>
    {reading ? <span className="notes-spinner" aria-hidden="true"/> : <AtlasIcon name="preparation"/>}
    {t('planning.fill')}
  </Button>
  // A filled preparation is mostly read, so its actions shrink to icons beside the title.
  const compact=filled && !editing && !preview
  const fillLabel=t('planning.fill'), editLabel=t('protocol.edit')
  const icons=compact && <div className="prep-icons">
    {suggest && <Button compact className="outlook-fill" aria-label={fillLabel} title={fillLabel}
      disabled={locked} aria-busy={reading} onClick={()=>void fill()}>
      {reading ? <span className="notes-spinner" aria-hidden="true"/> : <AtlasIcon name="calendar-days"/>}
    </Button>}
    <Button compact className="preparation-edit" aria-label={editLabel} title={editLabel} disabled={locked}
      onClick={()=>{setError('');edit()}}><AtlasIcon name="pencil"/></Button>
  </div>
  return <Card className="follow-preparation" ref={root} onKeyDown={e=>{
    if(e.key==='Escape' && (editing || preview) && !locked){e.stopPropagation();dismiss()}
  }}>
    {error && <p role="alert" className="notice">{error}</p>}
    {preview ? <section className="plan-preview" aria-label={t('planning.preview')}>
      <div className="prep-heading">
        <h2><AtlasIcon name="preparation"/>{t('planning.preview')}</h2>
        <small role="status">{t('planning.selected',{count:preview.selected.length})}</small>
      </div>
      <div className="prep-controls">
        <Button className="preview-cancel" compact variant="text" onClick={dismiss}>{t('common.cancel')}</Button>
        {!!preview.available.length && <Button compact variant="primary" disabled={!preview.selected.length || disabled}
          onClick={apply}>{t('planning.apply')}</Button>}
      </div>
      {!preview.available.length && <small>{t('planning.empty')}</small>}
      {preview.available.map(key=><label key={key}>
        <input type="checkbox" checked={preview.selected.includes(key)} aria-label={t(`follow.${key}`)}
          onChange={e=>setPreview({...preview,selected:e.target.checked?
            [...preview.selected,key]:preview.selected.filter(k=>k!==key)})}/>
        <span><strong>{t(`follow.${key}`)}</strong>
          {!!value[key].trim() && <small>{t('planning.current')} · {value[key]}</small>}
          <span>{preview.fields[key]}</span>
        </span>
      </label>)}
    </section> : editing ? <>
      <div className="prep-heading">
        <h2><AtlasIcon name="notebook"/>{t('planning.editorTitle')}</h2>
        <div className="prep-controls">
          <Button compact variant="text" disabled={locked} onClick={dismiss}>{t('common.cancel')}</Button>
          <Button compact variant="primary" aria-label={saveLabel} disabled={locked || !dirty || preparationTooLong(value)}
            onClick={save}><AtlasIcon name="tick"/>{t('common.save')}</Button>
        </div>
      </div>
      {outlook}
      <div className="brief-editor">
        <fieldset className="editor-fields" disabled={locked}>
          {children}
          <PreparationFields form={value} change={change}/>
        </fieldset>
      </div>
    </> : <>
      <div className="prep-heading">
        <h2><AtlasIcon name="notebook"/>{t('follow.prep')}</h2>
        {saved && <small role="status"><AtlasIcon name="tick"/>{t('insights.saved')}</small>}
        {icons}
      </div>
      {!filled && <div className="prep-actions">
        {outlook}
        <Button compact className="preparation-edit" disabled={locked} onClick={()=>{setError('');edit()}}>
          <AtlasIcon name="add"/>{t('planning.addManually')}
        </Button>
      </div>}
      {filled && <dl>{keys.map(key=><div key={key}>
        <dt>{t(`follow.${key}`)}</dt><dd>{value[key]}</dd>
      </div>)}</dl>}
    </>}
  </Card>
}
