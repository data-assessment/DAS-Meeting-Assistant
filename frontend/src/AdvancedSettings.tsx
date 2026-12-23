import { useEffect, useId, useRef, useState } from 'react'
import { useMenuPosition } from './useMenuPosition'
import { AtlasIcon } from './AtlasIcon'
import { FieldInput, fieldLabel, groupLabel, isVisible, type SettingsData, type AdvancedEdits } from './Settings'
import { t } from './i18n'

export type Section = 'home' | 'connections' | 'advanced'
export type View = Section | 'files' | 'defaults' | 'account' | 'diagnostics' | 'context' | 'onenote' | `group:${string}`
export type Target = {view: View; label: string; keywords?: string; field?: string}
type Open = (view: View, field?: string) => void
const silence = 'AUDIO_SILENCE_PROMPT_SECONDS'
export const sections: Section[] = ['home','connections','advanced']

export function sectionOf(view: View): Section {
  if (['context','diagnostics','home'].includes(view)) return 'home'
  if (['account','onenote','defaults','connections'].includes(view)) return 'connections'
  return 'advanced'
}

export function advancedTitle(view: View) {
  if (view.startsWith('group:')) return groupLabel(view.slice(6))
  switch (view) {
    case 'defaults': case 'onenote': return 'OneNote'
    case 'account': return t('denseSettings.microsoftAccount')
    case 'context': return t('detail.contextTitle')
    case 'diagnostics': return t('detail.audioTitle')
    case 'connections': return t('connections.title')
    case 'home': return t('denseSettings.general')
    case 'advanced': return t('workflow.system')
    default: return t('workflow.files')
  }
}

export function AdvancedLink({link, open, disabled}: {link: Target; open: Open; disabled?: boolean}) {
  return <button type="button" className="advanced-link" data-settings-detail={link.view} data-field={link.field}
    disabled={disabled} onClick={() => open(link.view, link.field)}>
    <span>{link.label}</span><AtlasIcon name="next"/>
  </button>
}

type Props = {
  data: SettingsData; draft: AdvancedEdits
  update: (key: string, value: AdvancedEdits[string]) => void
  disabled: boolean
}

// Navigation, search and scoped saves share the same ownership map.
export function advancedOwner(group: string, key: string): View {
  if (key === 'AUDIO_DIR' || key === 'TRANSCRIPT_DIR') return 'advanced'
  if (key === 'COMPANY_CONTEXT' || key === 'STT_DICTIONARY') return 'context'
  if (key === 'MAX_RECORDING_MINUTES') return 'home'
  if ([silence,'STT_LANGUAGE','CLEAN_TRANSCRIPT','SUMMARIZE','SUMMARY_LANGUAGE','FETCH_ATTENDEES','USE_TEAMS_TRANSCRIPT'].includes(key)) return 'files'
  if (group === 'Microsoft sign-in (Graph)') return 'account'
  if (group === 'OneNote') return 'defaults'
  return `group:${group}`
}

export function advancedLabel(field: SettingsData['schema'][number]['fields'][number]) {
  const keys: Record<string,string> = {
    STT_LANGUAGE:'workflow.fileLanguage', SUMMARY_LANGUAGE:'workflow.summary',
    CLEAN_TRANSCRIPT:'workflow.clean', ONENOTE_ENABLED:'workflow.offerOne',
    AUDIO_SILENCE_PROMPT_SECONDS:'denseSettings.silence',
  }
  return keys[field.key] ? t(keys[field.key]) : fieldLabel(field)
}

// Only the visual preview is shortened. Editing, selection and copying use the original path.
export function FolderPath({label, value, original, onChange, fieldKey, help, disabled}: {
  label: string; value: string; original:string; onChange:(path: string) => void; fieldKey:string; help?:string; disabled:boolean
}) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [feedback, setFeedback] = useState('')
  const [choosing, setChoosing] = useState(false)
  const [error, setError] = useState('')
  const [menu, setMenu] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const options = useRef<HTMLDivElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  useMenuPosition(menu, setMenu, toggle, popup)
  const protocol = fieldKey==='PROTOCOL_DIR'
  function dismiss() {
    setMenu(false)
    toggle.current?.focus({preventScroll:true})
  }
  useEffect(()=>{
    if (!menu) return
    const outside = (e:PointerEvent) => {if (!options.current?.contains(e.target as Node)) setMenu(false)}
    document.addEventListener('pointerdown',outside)
    return ()=>document.removeEventListener('pointerdown',outside)
  },[menu])
  async function browse(choose:boolean) {
    if (choose) dismiss()
    setChoosing(true)
    setError('')
    try {
      const response = await fetch(choose ? '/api/notes/choose-folder' : '/api/notes/open-folder', {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({key:fieldKey}),
      })
      const result = await response.json()
      if (!response.ok || !result.ok) throw new Error(result.error || t('errors.actionFailed'))
      if (choose && result.path && input.current && !input.current.matches(':disabled')) onChange(result.path)
    } catch (e) {
      setError(e instanceof Error ? e.message : t('errors.actionFailed'))
    } finally { setChoosing(false) }
  }
  useEffect(() => {
    if (!feedback) return
    const timer = window.setTimeout(() => setFeedback(''), 2000)
    return () => window.clearTimeout(timer)
  }, [feedback])
  async function copy() {
    dismiss()
    try {
      await navigator.clipboard.writeText(value)
      setFeedback('workflow.pathCopied')
    } catch {
      input.current?.focus()
      input.current?.select()
      setFeedback('workflow.pathSelected')
    }
  }
  const end = value.match(/[\\/][^\\/]+[\\/]?$/)?.[0] ?? value
  const prefix = value.slice(0, value.length - end.length)
  const copyLabel = t('workflow.copyPath', {folder:label})
  const browseLabel = t('workflow.openFolder')
  const menuLabel = t('workflow.folderActions',{folder:label})
  return <div className="folder-path" data-key={fieldKey}>
    <label htmlFor={id} title={help}>{label}</label>
    <div className="folder-location">
      <div className="folder-text" title={value}>
        <input ref={input} type="text" id={id} value={value} readOnly={protocol} disabled={disabled}
          autoComplete="off" spellCheck={false} onChange={event => onChange(event.target.value)}/>
        <span className="folder-preview" aria-hidden="true">
          <span>{prefix}</span><span>{end}</span>
        </span>
      </div>
      <button type="button" className="pref-icon browse-folder" aria-label={browseLabel} title={browseLabel}
        disabled={choosing || disabled || original!==value} aria-busy={choosing} onClick={()=>void browse(false)}>
        {choosing ? <span className="notes-spinner"/> : <AtlasIcon name="folder"/>}
      </button>
      <div className="folder-actions" ref={options}
        onBlur={e=>{if (!e.currentTarget.contains(e.relatedTarget)) setMenu(false)}}
        onKeyDown={e=>{if(menu && e.key==='Escape'){ e.stopPropagation(); dismiss() }}}>
        <button ref={toggle} type="button" className="pref-icon" aria-label={menuLabel} title={menuLabel}
          disabled={choosing || disabled} aria-expanded={menu} onClick={()=>setMenu(!menu)}>
          <AtlasIcon name="overflow"/>
        </button>
        {menu && <div className="folder-options" ref={popup}>
          <button type="button" onClick={()=>void browse(true)}><AtlasIcon name="folder"/>{t('workflow.chooseFolder')}</button>
          <button type="button" disabled={!value} aria-label={copyLabel} onClick={copy}><AtlasIcon name="copy"/>{t('toolUI.copy')}</button>
          {original!==value && <button type="button" onClick={()=>{dismiss();onChange(original)}}>
            <AtlasIcon name="refresh"/>{t('workflow.resetPath')}
          </button>}
        </div>}
      </div>
    </div>
    <span role="status" className="folder-feedback">{feedback && t(feedback)}</span>
    {error && <small role="alert">{error}</small>}
  </div>
}

export function AdvancedFields({data, draft, update, disabled, view, keys, omit = []}: Props & {
  view?: string; keys?: string[]; omit?: string[]
}) {
  const values = {...data.values, ...draft}
  const fields = data.schema.flatMap(group => group.fields.filter(f =>
    (keys ? keys.includes(f.key) : advancedOwner(group.group, f.key) === view) && !omit.includes(f.key)
    && (group.group === 'OneNote' || isVisible(f, values))))
  if (!fields.length) return null
  return <fieldset className="advanced-controls" disabled={disabled}>
    {fields.map(field => {
      const props = {field, value: values[field.key], secretSet: !!data.secretsSet?.[field.key],
        onChange: (v: AdvancedEdits[string]) => update(field.key, v)}
      const label = advancedLabel(field)
      if (field.key === 'TRANSCRIPT_DIR' || field.key === 'AUDIO_DIR')
        return <FolderPath key={field.key} fieldKey={field.key} label={label} help={field.help}
          value={String(props.value ?? '')} original={String(data.values[field.key] ?? '')} disabled={disabled} onChange={props.onChange}/>
      return field.type === 'list' ? <fieldset className="advanced-list" key={field.key} data-key={field.key}>
        <legend>{label}</legend><FieldInput {...props}/>
      </fieldset> : <label key={field.key} data-key={field.key}
        className={field.type === 'textarea' ? 'advanced-field long-field' : 'dense-row'} title={field.help}>
        <span>{label}{field.restart && <small>{t('advancedBrowser.restart')}</small>}</span><FieldInput {...props}/>
      </label>
    })}
  </fieldset>
}

export function SettingsResults({data, draft, query, open}: {
  data: SettingsData; draft: AdvancedEdits; query: string; open: Open
}) {
  const general = (label: string, field: string, keywords: string): Target =>
    ({view:'home', label, field, keywords})
  const pages:Target[] = [
    {view:'home',label:t('advancedBrowser.recordTitle'),field:'capture',keywords:'meeting audio Aufnahme'},
    {view:'home',label:t('workflow.audio'),field:'audio',keywords:'devices headset Mikrofon Geräte'},
    {view:'home',label:t('workflow.protocol'),field:'protocol',keywords:'summary and template Zusammenfassung Vorlage'},
    ...(['context','diagnostics','account','defaults','files','advanced'] as const).map(view=>({view,label:advancedTitle(view)})),
  ]
  const fields:Target[] = [
    general(t('denseSettings.recognition'),'language','recognition language auto deutsch english spanish italian Erkennungssprache'),
    general(t('denseSettings.microphone'),'mic','microphone Mikrofon'),
    general(t('denseSettings.pcPlayback'),'loopback','teams headset Wiedergabe'),
    general(t('denseSettings.playback'),'captureLoopback','system audio'),
    general(t('denseSettings.autoRecord'),'automatic','automatically start automatisch'),
    general(t('denseSettings.notesLanguage'),'outputLanguage','notes protocol language Sprache Protokoll'),
    general(t('denseSettings.template'),'template','template Vorlage'),
    {view:'files',label:t('retryPage.title'),field:'reprocess',keywords:'retry reprocess erneut verarbeiten'},
    {view:'advanced',label:t('workflow.server'),field:'server',keywords:'version app .env port configuration local server'},
    {view:'advanced',label:t('advancedBrowser.localFolders'),field:'storage',keywords:'local folders storage Speicher'},
    {view:'advanced',label:t('workflow.protocols'),field:'PROTOCOL_DIR',keywords:'location meeting protocol folder Speicherort Protokollordner'},
    {view:'account',label:t('denseSettings.microsoftAccess'),field:'access',keywords:'graph sharepoint login switch account sign out abmelden'},
    {view:'defaults',label:t('denseSettings.oneNote'),field:'destination',keywords:'destination Ziel'},
    {view:'home',label:t('denseSettings.alwaysOnTop'),field:'pin',keywords:'window foreground always on top Vordergrund'},
  ]
  for (const group of data.schema) for (const field of group.fields) {
    if (group.group !== 'OneNote' && !isVisible(field,{...data.values,...draft})) continue
    const view=advancedOwner(group.group,field.key)
    fields.push({view,label:advancedLabel(field),field:field.key,
      keywords:[field.key,fieldLabel(field),field.label,groupLabel(group.group),group.group].join(' ')})
  }
  const terms=query.trim().toLocaleLowerCase().split(/\s+/)
  const results=query.trim() ? [...pages,...fields].filter(item=>{
    const description=[item.label,item.keywords,item.field,advancedTitle(item.view),advancedTitle(sectionOf(item.view))].join(' ').toLocaleLowerCase()
    return terms.every(term=>description.includes(term))
  }) : pages
  return <>
    <h2 className="workflow-label">{t(query.trim()?'workflow.results':'workflow.moved')}</h2>
    {results.length ? <section className="dense-section advanced-results">{results.map(entry=>
      <button key={entry.field || entry.view} type="button" className="advanced-link" aria-label={entry.label}
        data-field={entry.field} onClick={()=>open(entry.view,entry.field)}>
        <span>{entry.label}<small>{advancedTitle(sectionOf(entry.view))}{sectionOf(entry.view)!==entry.view && ' › '+advancedTitle(entry.view)}</small></span>
        <AtlasIcon name="next"/>
      </button>)}</section> : <p role="status">{t('settingsDesign.noResults')}</p>}
  </>
}
