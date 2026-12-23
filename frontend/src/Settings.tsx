import { Button } from './Controls'
import { WorkspacePage } from './WorkspacePage'
import { AtlasIcon } from './AtlasIcon'
import { PreferencesHeader } from './PreferencesHeader'
import { DetailBack } from './DetailBack'
import { useEffect, useId, useState } from 'react'
import { t } from './i18n'
import { RetryTranscriptionDialog } from './RetryTranscriptionDialog'

export interface Field {
  key: string
  label: string
  type: 'text' | 'textarea' | 'number' | 'bool' | 'select' | 'combo' | 'list' | 'secret'
  options?: string[]
  restart?: boolean
  help?: string
  visibleWhenContains?: { key: string; value: string }
  visibleWhenEquals?: { key: string; value: string }
  visibleWhenAllEquals?: { key: string; value: string }[]
}
export interface Group { group: string; fields: Field[] }
type Val = string | boolean | string[]
type Values = Record<string, Val>
export type AdvancedEdits = Values
export interface SettingsData {
  schema: Group[]
  values: Values
  secretsSet?: Record<string, boolean>
  envInfo?: EnvInfo
}
interface EnvInfo {
  userEnvPath?: string
  userEnvExists?: boolean
  bundledEnvExists?: boolean
  managedBuild?: boolean
  version?: string
}

/** Ordered list editor: reorder (top = default), remove, and add entries. */
function ListEditor({ field, items, onChange }: {
  field: Field; items: string[]; onChange: (v: string[]) => void
}) {
  const [draft, setDraft] = useState('')
  const isModelList = field.key.endsWith('_MODELS')
  const placeholder = field.key === 'ONENOTE_SITE_PATHS'
    ? t('advancedText.addSharePointsiteURL')
    : field.key === 'STT_DICTIONARY' ? t('advancedText.addbusinessterm')
    : isModelList ? t('advancedText.addmodel') : t('advancedText.additem')
  const move = (i: number, d: number) => {
    const next = items.slice()
    const j = i + d
    if (j < 0 || j >= next.length) return
    ;[next[i], next[j]] = [next[j], next[i]]
    onChange(next)
  }
  const update = (i: number, v: string) => onChange(items.map((item, k) => k === i ? v : item))
  const remove = (i: number) => onChange(items.filter((_, k) => k !== i))
  const add = () => {
    const v = draft.trim()
    if (v && !items.includes(v)) onChange([...items, v])
    setDraft('')
  }
  return (
    <div className="list-editor">
      {items.map((it, i) => (
        <div className="list-row" key={i}>
          <span className="list-item">
            <input className="list-edit" aria-label={fieldLabel(field) + ' ' + (i + 1)} type="text" value={it}
              onChange={(e) => update(i, e.target.value)} />
            {isModelList && i === 0 && <em className="list-default"> · {t('advancedPanel.default')}</em>}
          </span>
          <span className="list-actions">
            <Button compact className="mini" disabled={i === 0} onClick={() => move(i, -1)} title={t('advancedText.moveup')}>↑</Button>
            <Button compact className="mini" disabled={i === items.length - 1} onClick={() => move(i, 1)} title={t('advancedText.movedown')}>↓</Button>
            <Button compact className="mini" onClick={() => remove(i)} title={t('advancedText.remove')}>✕</Button>
          </span>
        </div>
      ))}
      <div className="list-add">
        <input type="text" aria-label={placeholder} value={draft} placeholder={placeholder} onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }} />
        <Button compact className="mini" onClick={add} disabled={!draft.trim()}>{t('advancedText.add')}</Button>
      </div>
    </div>
  )
}

export function FieldInput({ field, value, secretSet, onChange }: {
  field: Field; value: Val; secretSet: boolean; onChange: (v: Val) => void
}) {
  switch (field.type) {
    case 'bool':
      return <input type="checkbox" checked={Boolean(value)} onChange={(e) => onChange(e.target.checked)} />
    case 'select':
      return (
        <select value={String(value ?? '')} onChange={(e) => onChange(e.target.value)}>
          {(field.options ?? []).map((o) => <option key={o} value={o}>{['STT_LANGUAGE', 'SUMMARY_LANGUAGE'].includes(field.key)
            ? ({de:'Deutsch', en:'English', fr:'Français', es:'Español', it:'Italiano'} as Record<string,string>)[o] || o || t('settings.languages.auto')
            : o || '(default)'}</option>)}
        </select>
      )
    case 'combo':
      return (
        <>
          <input type="text" list={`dl-${field.key}`} value={String(value ?? '')}
            onChange={(e) => onChange(e.target.value)} />
          <datalist id={`dl-${field.key}`}>
            {(field.options ?? []).map((o) => <option key={o} value={o} />)}
          </datalist>
        </>
      )
    case 'list':
      return <ListEditor field={field} items={Array.isArray(value) ? value : []} onChange={onChange} />
    case 'secret':
      return (
        <input type="password" value={String(value ?? '')} onChange={(e) => onChange(e.target.value)}
          placeholder={secretSet ? t('advancedPanel.saved') : t('advancedBrowser.unset')} />
      )
    case 'number':
      return <input type="number" value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} />
    case 'textarea':
      return <textarea rows={6} maxLength={4000} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} />
    default:
      return <input type="text" value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} />
  }
}

function GraphConnect() {
  const [st, setSt] = useState<{
    configured?: boolean
    connected?: boolean
    aiMode?: string
    cloudConnected?: boolean
    cloudReason?: string
    sharePointSitesConfigured?: boolean
    sharePointConnected?: boolean
    reason?: string
  }>({})
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState<'refresh' | 'signin' | ''>('')
  const refresh = () => {
    setBusy('refresh')
    setMsg(t('advancedText.checkingMicrosoftGraphsignin'))
    fetch('/api/graph/status')
      .then((r) => r.json())
      .then((s) => {
        setSt(s)
        if (!s.connected) setMsg(s.reason || t('advancedText.signinagaintograntcurrentGraphpermissions'))
        else if (['gateway', 'entra'].includes(s.aiMode || '') && !s.cloudConnected) {
          setMsg(s.cloudReason || t('advancedText.cloudAIaccessneedsMicrosoftconsent'))
        } else if (s.sharePointSitesConfigured && !s.sharePointConnected) {
          setMsg(t('advancedText.microsoftGraphisconnectedSharePointsitenotebooksneedadminapprovedsiteaccess'))
        } else setMsg(t('advancedText.microsoftGraphsigniniscurrent'))
      })
      .catch(() => setMsg(t('advancedText.couldnotcheckMicrosoftGraphsignin')))
      .finally(() => setBusy(''))
  }
  useEffect(refresh, [])
  const signIn = () => {
    setBusy('signin')
    setMsg(t('advancedText.openingbrowsercompleteMicrosoftconsent'))
    fetch('/api/sign-in', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      .then((r) => r.json())
      .then((d) => {
        if (!d.ok) { setMsg(d.error || t('advancedText.microsoftsigninfailed')); return }
        setMsg(t('advancedText.connected')); refresh()
      })
      .catch(() => setMsg(t('advancedText.microsoftsigninfailed')))
      .finally(() => setBusy(''))
  }
  const grantSharePoint = () => {
    setBusy('signin')
    setMsg(t('advancedText.openingbrowserSharePointsiteaccessmayrequireadminapproval'))
    fetch('/api/graph/sharepoint-sign-in', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      .then((r) => r.json())
      .then((d) => {
        if (!d.ok) { setMsg(d.error || t('advancedText.sharePointsiteaccesswasnotgranted')); return }
        setMsg(t('advancedText.sharePointsiteaccessgranted')); refresh()
      })
      .catch(() => setMsg(t('advancedText.sharePointsiteaccesswasnotgranted')))
      .finally(() => setBusy(''))
  }
  const busyNow = Boolean(busy)
  return (
    <div className="connection-row">
      <span className="connection-status">
        {st.connected && (!['gateway', 'entra'].includes(st.aiMode || '') || st.cloudConnected)
          ? t('advancedText.connectedStatus')
          : st.configured ? t('advancedText.signinrefreshneeded') : t('advancedText.saveGraphClientIDfirst')}
      </span>
      <span className="settings-buttons">
        <Button onClick={refresh} disabled={busyNow}>{busy === 'refresh' ? t('advancedText.refreshing') : t('advancedText.refresh')}</Button>
        <Button variant="primary" onClick={signIn} disabled={!st.configured || busyNow}>{busy === 'signin' ? t('advancedText.opening') : t('advancedText.signinagain')}</Button>
        {st.sharePointSitesConfigured && !st.sharePointConnected && (
          <Button onClick={grantSharePoint} disabled={!st.configured || busyNow}>{t('advancedText.grantSharePointsites')}</Button>
        )}
      </span>
      {msg && <div className="status-message">{msg}</div>}
    </div>
  )
}

export function fieldLabel(field: Field) {
  const key = `settingsFields.${field.key}`, label = t(key)
  return label === key ? field.label : label
}
export function groupLabel(group: string) {
  const key = `settingsGroups.${group.replace(/[^a-zA-Z0-9]/g, '')}`, label = t(key)
  return label === key ? group : label
}
function matchesGroup(group: Group, query: string) {
  const text = [groupLabel(group.group), ...group.fields.map(f => `${fieldLabel(f)} ${f.key}`)].join(' ').toLocaleLowerCase()
  return text.includes(query.trim().toLocaleLowerCase())
}

export function isVisible(field: Field, values: Values): boolean {
  const allEqual = field.visibleWhenAllEquals
  if (allEqual?.some((condition) => String(values[condition.key] ?? '') !== condition.value)) return false
  const equal = field.visibleWhenEquals
  if (equal && String(values[equal.key] ?? '') !== equal.value) return false
  const cond = field.visibleWhenContains
  if (!cond) return true
  const v = values[cond.key]
  const hay = Array.isArray(v) ? v.join(',') : String(v ?? '')
  return hay.toLowerCase().includes(cond.value.toLowerCase())
}


const sectionNames: Record<string, string> = {
  'Meeting and transcription': 'meeting', 'Meeting detection': 'meeting', 'Audio capture': 'meeting',
  'Transcription — batch': 'meeting', 'Live transcript — realtime': 'meeting', Summary: 'meeting',
  OneNote: 'exports',
  'Local storage and recording': 'storage', 'Output & server': 'storage',
}
const advancedIcons = {meeting: 'audio', exports: 'cable', storage: 'drive', services: 'sliders'} as const
const advancedSections = Object.keys(advancedIcons) as (keyof typeof advancedIcons)[]
const silenceKey = 'AUDIO_SILENCE_PROMPT_SECONDS'

function hasConnection(group: string) {
  return ['Microsoft sign-in (Graph)'].includes(group)
}

function AdvancedGroups({ schema, values, secretsSet, query, update }: {
  schema: Group[]; values: Values; secretsSet: Record<string, boolean>; query: string; update: (key: string, value: Val) => void
}) {
  const [expanded, setExpanded] = useState('')
  const prefix = useId()
  const words = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean)
  const matches = (text: string) => words.every(word => text.toLocaleLowerCase().includes(word))
  const sections = advancedSections.map(id => {
    const title = t(`advancedBrowser.${id}`)
    const groups = schema.filter(g => (sectionNames[g.group] || 'services') === id && g.group !== 'Managed service')
      .map(group => {
        const heading = groupLabel(group.group)
        const context = title + ' ' + heading
        // The overview already shows the timer unless we're filtering the schema.
        const fields = group.fields.filter(field => (words.length || field.key !== silenceKey)
          && isVisible(field, values)
          && matches(context + ' ' + fieldLabel(field) + ' ' + field.key))
        return { name: group.group, heading, fields, connection: hasConnection(group.group) && matches(context) }
      }).filter(group => group.fields.length || group.connection)
    return {id, title, groups}
  }).filter(section => section.groups.length)
  const showRetry = matches(t('retryPage.title'))
  return <>
    {sections.map(section => <section key={section.id} className="dense-section advanced-section">
      <div className="pref-section-title"><h2><AtlasIcon name={advancedIcons[section.id]} />{section.title}</h2></div>
      <div className="advanced-index">{section.groups.map(group => {
        const open = !!words.length || expanded === group.name
        const groupId = prefix + group.name.replace(/[^a-zA-Z0-9]/g, '')
        return <div key={group.name} className="advanced-entry">
          {words.length ? <h3>{group.heading}</h3> : <button className="advanced-disclosure" aria-expanded={open} aria-controls={groupId}
            onClick={()=>setExpanded(open ? '' : group.name)}>
            {group.heading}<span className="advanced-chevron" aria-hidden="true" />
          </button>}
          <div id={groupId} hidden={!open} className="advanced-controls">
            {open && group.fields.map(field => {
              const props = {field, value: values[field.key], secretSet: !!secretsSet[field.key], onChange: (v: Val) => update(field.key, v)}
              return field.type === 'list' ? <fieldset className="advanced-list" key={field.key}>
                <legend>{fieldLabel(field)}</legend><FieldInput {...props}/>
              </fieldset> : <label key={field.key} className={'advanced-field ' + (field.type === 'textarea' ? 'long-field' : '')} title={field.help}>
                <span>{fieldLabel(field)}{field.restart && <small>{t('advancedBrowser.restart')}</small>}</span><FieldInput {...props}/>
              </label>
            })}
            {open && group.connection && <div className="advanced-connection">
              <GraphConnect/>
            </div>}
          </div>
        </div>
      })}</div>
    </section>)}
    {!sections.length && !showRetry && <p role="status">{t('settingsDesign.noResults')}</p>}
  </>
}

export function SettingsPanel({ onClose, compact = false, active, backLabel, storage }: {
  onClose: () => void; compact?: boolean; active?: boolean; backLabel?: string; storage?: string
}) {
  const [schema, setSchema] = useState<Group[]>([])
  const [values, setValues] = useState<Values>({})
  const [secretsSet, setSecretsSet] = useState<Record<string, boolean>>({})
  const [envInfo, setEnvInfo] = useState<EnvInfo>({})
  const [status, setStatus] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [query, setQuery] = useState('')
  const [retryOpen, setRetryOpen] = useState(false)
  const [initial, setInitial] = useState<Values>({})
  const [saving, setSaving] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setStatus('')
    fetch('/api/settings', {signal: controller.signal}).then(r => {
      if (!r.ok) throw Error()
      return r.json()
    }).then(d => {
      if (controller.signal.aborted) return
      if (!Array.isArray(d.schema)) throw Error()
      const current = {...d.values}
      // The service returns seconds as a float, including whole values such as "120.0".
      if (compact && typeof current[silenceKey] === 'string') current[silenceKey] = current[silenceKey].replace(/\.0+$/, '')
      setInitial(current)
      setSchema(d.schema || [])
      setValues(current)
      setSecretsSet(d.secretsSet || {})
      setEnvInfo(d.envInfo || {})
      setLoaded(true)
    }).catch(() => { if (!controller.signal.aborted) setStatus(t('advancedText.failedtoloadsettings')) })
    return () => controller.abort()
  }, [loadAttempt, compact])

  const current = values
  const set = (k: string, v: Val) => setValues(s => ({ ...s, [k]: v }))
  const changes = Object.fromEntries(Object.entries(current).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(initial[key])))
  const dirty = Object.keys(changes).length > 0
  const save = () => {
    if (saving || !loaded || active) return
    setSaving(true)
    setStatus(t('advancedText.saving'))
    fetch('/api/settings', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ values: compact ? changes : values }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (!d.ok) { setStatus(d.error || t('advancedText.savefailed')); return }
        if (d.restartNeeded) {
          const clean = {...current}
          const savedSecrets = {...secretsSet}
          for (const field of schema.flatMap(g => g.fields)) {
            if (field.type === 'secret' && clean[field.key]) {
              savedSecrets[field.key] = true
              clean[field.key] = ''
            }
          }
          setValues(clean)
          setInitial(clean)
          setSecretsSet(savedSecrets)
          setStatus(t('advancedBrowser.restartSaved', {keys:(d.restartKeys || []).join(', ')}))
        }
        else onClose()  // applied live — close
      })
      .catch(() => setStatus(t('advancedText.savefailed')))
      .finally(() => setSaving(false))
  }

  if (compact && retryOpen && !active) return <>
    <DetailBack label={t('detail.advancedTitle')} onBack={() => setRetryOpen(false)} />
    <RetryTranscriptionDialog embedded onClose={()=>setRetryOpen(false)} />
  </>
  const showRetry = query.trim().toLocaleLowerCase().split(/\s+/).every(word => t('retryPage.title').toLocaleLowerCase().includes(word))
  const silence = schema.flatMap(g => g.fields).find(f => f.key === silenceKey)
  if (compact) return <WorkspacePage className="preferences advanced-page" header={
    <PreferencesHeader title={t('detail.advancedTitle')} back={onClose} backLabel={backLabel}
      save={save} busy={saving} disabled={!loaded || active || !dirty} />}>
    {active && <p className="notice">{t('settings.changeAfterMeeting')}</p>}
    {status && <div className="advanced-status" role="status">{status}
      {!loaded && <Button onClick={()=>setLoadAttempt(n=>n+1)}>{t('common.retry')}</Button>}
    </div>}
    {!loaded && !status && <div className="dialog-loading" role="status"><span className="spinner" aria-hidden="true"/>{t('advancedText.loading')}</div>}
    {loaded && <input type="search" className="advanced-search" aria-label={t('detail.searchSetting')} placeholder={t('detail.advancedSearch')}
      value={query} onChange={e=>setQuery(e.target.value)}/>}
    {loaded && !query.trim() && <>
      <fieldset className="dense-section pref-storage" disabled={active || saving}>
        <div className="pref-section-title"><h2><AtlasIcon name="drive" />{t('denseSettings.storage')}</h2></div>
        {storage && <div className="dense-row"><span>{t('denseSettings.notesFolder')}</span>
          <strong title={storage}>{t('denseSettings.onDevice')}</strong></div>}
        <div className="dense-row"><span>{t('denseSettings.localServer')}</span>
          <strong>{t('denseSettings.port', {port: window.location.port || (window.location.protocol === 'https:' ? '443' : '80')})}</strong></div>
        {silence && isVisible(silence, current) && <>
          <hr />
          <label className="dense-row" title={fieldLabel(silence)}>{t('denseSettings.silence')}
            <FieldInput field={silence} value={current[silence.key]} secretSet={false} onChange={v => set(silence.key, v)} />
          </label>
        </>}
      </fieldset>
      {envInfo.managedBuild && <div className="pref-info"><AtlasIcon name="info" />{t('advancedBrowser.managed')}</div>}
    </>}
    {loaded && <fieldset className="advanced-editor" disabled={active || saving}>
      <AdvancedGroups schema={schema} values={current} secretsSet={secretsSet} query={query} update={set}/>
      {showRetry && <Button variant="text" onClick={()=>setRetryOpen(true)}><AtlasIcon name="file-audio" />{t('retryPage.title')}</Button>}
    </fieldset>}
    {loaded && <details className="dense-section pref-config"><summary>{t('detail.configInfo')}</summary>
      {envInfo.version && <p>DAS Meeting Assistant {envInfo.version}</p>}
      {storage && <p>{t('denseSettings.notesFolder')} · {storage}</p>}
      {envInfo.userEnvPath && <p className="config-path">{envInfo.userEnvPath}</p>}
      {envInfo.bundledEnvExists && <p>{t('detail.bundledDefaults')}</p>}
    </details>}
  </WorkspacePage>
  return (
    <div className="settings preferences-panel">
      <header className="settings-head"><div><p className="settings-eyebrow">DAS Meeting Assistant</p><h1>{t('settingsDesign.title')}</h1><p className="settings-description">{t('settingsDesign.description')}</p></div></header>
      <div className="settings-search"><input type="search" aria-label={t('settingsDesign.search')} placeholder={t('settingsDesign.search')} value={query} onChange={e => setQuery(e.target.value)} /></div>
      <div className="settings-body">
        {!loaded && <div className="muted">{t('advancedText.loading')}</div>}
        {loaded && envInfo.userEnvPath && !envInfo.managedBuild && (
          <div className="status-message">
            User settings override: {envInfo.userEnvPath}
            {envInfo.bundledEnvExists ? ' · bundled defaults loaded' : ''}
          </div>
        )}
        {loaded && !schema.some(g => matchesGroup(g, query)) && <p className="muted" role="status">{t('settingsDesign.noResults')}</p>}
        {schema.filter(g => matchesGroup(g, query)).map((g) => (
          <fieldset key={g.group} className="settings-group">
            <legend>{groupLabel(g.group)}</legend>
            {g.fields.filter((f) => isVisible(f, values)).map((f) => (
              <label key={f.key} className={`settings-field${['list', 'textarea'].includes(f.type) ? ' field-block' : ''}${f.type === 'bool' ? ' field-toggle' : ''}`}
                title={f.help || ''}>
                <span className="settings-flabel">
                  {fieldLabel(f)}{f.restart && <em className="restart-tag"> · restart</em>}
                </span>
                <FieldInput field={f} value={values[f.key]} secretSet={!!secretsSet[f.key]}
                  onChange={(v) => set(f.key, v)} />
              </label>
            ))}
            {g.group === 'Microsoft sign-in (Graph)' && <GraphConnect />}
            {g.group === 'Managed service' && (
              <div className="status-message">
                {t('settingsDesign.managedHint')}
                {envInfo.version ? ` · App ${envInfo.version}` : ''}
              </div>
            )}
          </fieldset>
        ))}
      </div>
      <div className="settings-foot">
        <span className="settings-status" role="status">{status}</span>
        <span className="settings-buttons">
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={save} disabled={!loaded}>{t('common.save')}</Button>
        </span>
      </div>
    </div>
  )
}
