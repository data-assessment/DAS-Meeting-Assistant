import { AtlasIcon } from './AtlasIcon'
import { useEffect, useRef, useState } from 'react'
import { t } from './i18n'
import { RetryTranscriptionDialog } from './RetryTranscriptionDialog'

interface Field {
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
interface Group { group: string; fields: Field[] }
type Val = string | boolean | string[]
type Values = Record<string, Val>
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
            <input className="list-edit" type="text" value={it}
              onChange={(e) => update(i, e.target.value)} />
            {isModelList && i === 0 && <em className="list-default"> · default</em>}
          </span>
          <span className="list-actions">
            <button className="mini" disabled={i === 0} onClick={() => move(i, -1)} title={t('advancedText.moveup')}>↑</button>
            <button className="mini" disabled={i === items.length - 1} onClick={() => move(i, 1)} title={t('advancedText.movedown')}>↓</button>
            <button className="mini" onClick={() => remove(i)} title={t('advancedText.remove')}>✕</button>
          </span>
        </div>
      ))}
      <div className="list-add">
        <input type="text" value={draft} placeholder={placeholder} onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }} />
        <button className="mini" onClick={add} disabled={!draft.trim()}>{t('advancedText.add')}</button>
      </div>
    </div>
  )
}

function FieldInput({ field, value, secretSet, onChange }: {
  field: Field; value: Val; secretSet: boolean; onChange: (v: Val) => void
}) {
  switch (field.type) {
    case 'bool':
      return <input type="checkbox" checked={Boolean(value)} onChange={(e) => onChange(e.target.checked)} />
    case 'select':
      return (
        <select value={String(value ?? '')} onChange={(e) => onChange(e.target.value)}>
          {(field.options ?? []).map((o) => <option key={o} value={o}>{o || (field.key === 'STT_LANGUAGE' ? 'Auto' : '(default)')}</option>)}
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
          placeholder={secretSet ? '•••••••• (set — blank keeps it)' : 'not set'} />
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
        <button className="ghost" onClick={refresh} disabled={busyNow}>{busy === 'refresh' ? t('advancedText.refreshing') : t('advancedText.refresh')}</button>
        <button className="primary" onClick={signIn} disabled={!st.configured || busyNow}>{busy === 'signin' ? t('advancedText.opening') : t('advancedText.signinagain')}</button>
        {st.sharePointSitesConfigured && !st.sharePointConnected && (
          <button className="ghost" onClick={grantSharePoint} disabled={!st.configured || busyNow}>{t('advancedText.grantSharePointsites')}</button>
        )}
      </span>
      {msg && <div className="status-message">{msg}</div>}
    </div>
  )
}

function fieldLabel(field: Field) {
  const key = `settingsFields.${field.key}`, label = t(key)
  return label === key ? field.label : label
}
function groupLabel(group: string) {
  const key = `settingsGroups.${group.replace(/[^a-zA-Z0-9]/g, '')}`, label = t(key)
  return label === key ? group : label
}
function matchesGroup(group: Group, query: string) {
  const text = [groupLabel(group.group), ...group.fields.map(f => `${fieldLabel(f)} ${f.key}`)].join(' ').toLocaleLowerCase()
  return text.includes(query.trim().toLocaleLowerCase())
}

function isVisible(field: Field, values: Values): boolean {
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

function CrmConnect() {
  const [st, setSt] = useState<{
    enabled?: boolean; configured?: boolean; connected?: boolean; reason?: string
  }>({})
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState<'refresh' | 'connect' | ''>('')
  const refresh = () => {
    setBusy('refresh')
    setMsg(t('advancedText.checkingDynamics365CRMaccess'))
    fetch('/api/crm/status')
      .then((response) => response.json())
      .then((status) => {
        setSt(status)
        setMsg(status.connected
          ? t('advancedText.dynamics365CRMaccessisavailable')
          : status.reason || t('advancedText.cRMisnotconnected'))
      })
      .catch(() => setMsg(t('advancedText.couldnotcheckDynamics365CRMaccess')))
      .finally(() => setBusy(''))
  }
  useEffect(refresh, [])
  const connect = () => {
    setBusy('connect')
    setMsg(t('advancedText.openingMicrosoftsigninforDynamics365CRM'))
    fetch('/api/crm/connect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      .then((response) => response.json())
      .then((result) => {
        if (!result.ok) { setMsg(result.error || t('advancedText.cRMconnectionfailed')); return }
        setMsg(t('advancedText.dynamics365CRMaccessisavailable'))
        refresh()
      })
      .catch(() => setMsg(t('advancedText.cRMconnectionfailed')))
      .finally(() => setBusy(''))
  }
  const busyNow = Boolean(busy)
  return (
    <div className="jira-connect">
      <span className="jira-status">
        {st.connected
          ? t('advancedText.connectedStatus')
          : !st.enabled
            ? t('advancedText.enableandsaveCRMfirst')
            : st.configured ? t('advancedText.notconnected') : t('advancedText.savetheCRMURLfirst')}
      </span>
      <span className="settings-buttons">
        <button className="ghost" onClick={refresh} disabled={busyNow}>
          {busy === 'refresh' ? t('advancedText.checking') : t('advancedText.refresh')}
        </button>
        {!st.connected && (
          <button className="primary" onClick={connect} disabled={!st.enabled || !st.configured || busyNow}>
            {busy === 'connect' ? t('advancedText.connecting') : t('advancedText.connectCRM')}
          </button>
        )}
      </span>
      {msg && <div className="jira-msg">{msg}</div>}
    </div>
  )
}

function JiraConnect() {
  const [st, setSt] = useState<{ configured?: boolean; connected?: boolean; reason?: string; mode?: string }>({})
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState<'refresh' | 'connect' | 'disconnect' | ''>('')
  const poll = useRef<number | undefined>(undefined)
  const refresh = () => {
    setBusy('refresh')
    setMsg(t('advancedText.checkingJiraconnection'))
    fetch('/api/jira/status')
      .then((r) => r.json())
      .then((s) => {
        setSt(s)
        setMsg(s.connected
          ? t('advancedText.jiraisconnected')
          : s.configured
            ? t('advancedText.jiraisconfiguredbutnotconnected')
            : s.reason || (s.mode === 'central' ? t('advancedText.configurethecentralJirabrokerfirst') : t('advancedText.saveJiraClientIDandSecretfirst')))
      })
      .catch(() => setMsg(t('advancedText.couldnotcheckJiraconnection')))
      .finally(() => setBusy(''))
  }
  useEffect(() => {
    refresh()
    return () => { if (poll.current) window.clearInterval(poll.current) }
  }, [])
  const connect = () => {
    setBusy('connect')
    setMsg(t('advancedText.openingbrowsercompletetheAtlassianconsent'))
    fetch('/api/jira/connect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then((r) => r.json()).then((d) => {
      if (!d.ok) { setMsg(d.error || t('advancedText.connectfailed')); setBusy(''); return }
      // Poll until the callback lands, so the status flips without a manual refresh.
      if (poll.current) window.clearInterval(poll.current)
      let tries = 0
      poll.current = window.setInterval(() => {
        tries += 1
        setMsg(t('advancedText.waitingfortheAtlassiancallback'))
        fetch('/api/jira/status').then((r) => r.json()).then((s) => {
          setSt(s)
          if (s.connected || tries > 40) {
            window.clearInterval(poll.current); poll.current = undefined
            if (s.connected) setMsg(t('advancedText.connected'))
            else setMsg(t('advancedText.stillnotconnectedCompletethebrowserconsentthenrefresh'))
            setBusy('')
          }
        }).catch(() => setMsg(t('advancedText.couldnotcheckJiracallbackstatus')))
      }, 3000)
    }).catch(() => { setMsg(t('advancedText.connectfailed')); setBusy('') })
  }
  const disconnect = () => {
    setBusy('disconnect')
    setMsg(t('advancedText.disconnectingJira'))
    fetch('/api/jira/disconnect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      .then(() => { setMsg(t('advancedText.disconnected')); refresh() })
      .catch(() => setMsg(t('advancedText.disconnectfailed')))
      .finally(() => setBusy(''))
  }
  const busyNow = Boolean(busy)
  return (
    <div className="jira-connect">
      <span className="jira-status">
        {st.connected
          ? `● Connected (${st.mode || 'local'})`
          : st.configured
            ? `○ Not connected (${st.mode || 'local'})`
            : st.mode === 'central'
              ? '○ Central Jira broker is not configured'
              : '○ Save Client ID + Secret first, then reopen'}
      </span>
      <span className="settings-buttons">
        <button className="ghost" onClick={refresh} disabled={busyNow}>{busy === 'refresh' ? t('advancedText.refreshing') : t('advancedText.refresh')}</button>
        {st.connected
          ? <button className="ghost" onClick={disconnect} disabled={busyNow}>{busy === 'disconnect' ? t('advancedText.disconnecting') : t('advancedText.disconnect')}</button>
          : <button className="primary" onClick={connect} disabled={!st.configured || busyNow}>{busy === 'connect' ? t('advancedText.connecting') : t('advancedText.connect')}</button>}
      </span>
      {msg && <div className="jira-msg">{msg}</div>}
    </div>
  )
}


export function SettingsPanel({ onClose, compact = false }: { onClose: () => void; compact?:boolean }) {
  const [schema, setSchema] = useState<Group[]>([])
  const [values, setValues] = useState<Values>({})
  const [secretsSet, setSecretsSet] = useState<Record<string, boolean>>({})
  const [envInfo, setEnvInfo] = useState<EnvInfo>({})
  const [status, setStatus] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [query, setQuery] = useState('')
  const [retryOpen, setRetryOpen] = useState(false)

  useEffect(() => {
    fetch('/api/settings').then((r) => r.json()).then((d) => {
      setSchema(d.schema || [])
      setValues(d.values || {})
      setSecretsSet(d.secretsSet || {})
      setEnvInfo(d.envInfo || {})
      setLoaded(true)
    }).catch(() => setStatus(t('advancedText.failedtoloadsettings')))
  }, [])

  const set = (k: string, v: Val) => setValues((s) => ({ ...s, [k]: v }))

  const save = () => {
    setStatus(t('advancedText.saving'))
    fetch('/api/settings', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ values }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (!d.ok) { setStatus(d.error || t('advancedText.savefailed')); return }
        if (d.restartNeeded) setStatus(`Saved. Restart to apply: ${(d.restartKeys || []).join(', ')}`)
        else onClose()  // applied live — close
      })
      .catch(() => setStatus(t('advancedText.savefailed')))
  }

  if (compact && retryOpen) return <RetryTranscriptionDialog embedded onClose={()=>setRetryOpen(false)} />
  const visibleGroups = schema.filter(g => matchesGroup(g, query))
  const showRetry = t('retryPage.title').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
  const primaryGroup = visibleGroups.find(g => g.group === 'Azure OpenAI — primary connection')
  const modelField = visibleGroups.flatMap(g => g.fields).find(f => f.key === 'SUMMARY_MODELS' && isVisible(f,values))
  const models = Array.isArray(values.SUMMARY_MODELS) ? values.SUMMARY_MODELS : []
  if(compact) return <div className="mock-detail advanced-page">{loaded && envInfo.managedBuild && <section className="notice" role="status"><AtlasIcon name="info" /><div><h3>{t('profileNotice.managed')}</h3><div>{t('profileNotice.managedHint')}</div></div></section>}<div className="page-heading compact-page-heading"><h1>{t('detail.advancedTitle')}</h1><button className="action primary" disabled={!loaded} onClick={save}>{t('detail.saveSettings')}</button></div><div className="search-row"><label className="grow">{t('detail.searchSetting')}<input type="search" placeholder={t('detail.advancedSearch')} value={query} onChange={e=>setQuery(e.target.value)}/></label></div>
    {!loaded&&<p role="status">{t('advancedText.loading')}</p>}
    {loaded&&!!query&&!visibleGroups.length&&!showRetry&&<section className="surface empty-state"><h2>{t('settingsDesign.noResults')}</h2></section>}
    {primaryGroup && <section className="surface"><h2>{t('advancedPanel.primary')}</h2><div className="form-grid">
      {(['AOAI_ENDPOINT','AOAI_API_VERSION','AOAI_API_KEY'] as const).map((key,i)=>{
        const field=primaryGroup.fields.find(f=>f.key===key)
        if (!field || !isVisible(field,values)) return null
        return <label key={key} className={i===2?'full':''}>{t(['advancedPanel.endpoint','advancedPanel.version','advancedPanel.key'][i])}<input type={i===2?'password':'text'} value={String(values[key]||'')} placeholder={i===2&&secretsSet[key]?t('advancedPanel.saved'):undefined} onChange={e=>set(key,e.target.value)}/></label>
      })}
    </div></section>}
    {modelField && <section className="surface"><div className="section-title"><h2>{t('advancedPanel.models')}</h2><span className="pill">{t('advancedPanel.first')}</span></div>
      {models.map((model,i)=><div className="model-row" key={i}><span>{String(i+1).padStart(2,'0')}</span><b>{model}</b>{i===0?<span className="pill good">{t('advancedPanel.default')}</span>:<button className="text-action" onClick={()=>{const next=models.slice();[next[i-1],next[i]]=[next[i],next[i-1]];set('SUMMARY_MODELS',next)}}>{t('advancedPanel.up')}</button>}</div>)}
      <p className="fine">{t('advancedPanel.fallback')}</p></section>}
    {showRetry && <button className="text-action" onClick={()=>setRetryOpen(true)}>{t('retryPage.title')}</button>}
    {visibleGroups.length>0 && <details className="surface advanced-all" open={query.trim()?true:undefined}><summary>{t('advancedPanel.storage')}</summary>
    {visibleGroups.map((g,index)=><details className="surface" open={index===0||!!query} key={g.group}><summary>{groupLabel(g.group)}</summary><div className="form-grid">{g.fields.filter(f=>isVisible(f,values)).map(f=><label key={f.key} className={['list','textarea','secret'].includes(f.type)?'full':f.type==='bool'?'check':''}>{fieldLabel(f)}<FieldInput field={f} value={values[f.key]} secretSet={!!secretsSet[f.key]} onChange={v=>set(f.key,v)}/>{f.help&&<small>{f.help}</small>}</label>)}</div>{g.group==='Microsoft sign-in (Graph)'&&<GraphConnect/>}{g.group==='Jira'&&<JiraConnect/>}{g.group==='Dynamics 365 CRM'&&<CrmConnect/>}{g.group==='Managed service'&&<p>{t('settingsDesign.managedHint')}</p>}</details>)}</details>}
    {status&&<p role="status">{status}</p>}</div>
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
            {g.group === 'Jira' && <JiraConnect />}
            {g.group === 'Dynamics 365 CRM' && <CrmConnect />}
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
          <button className="ghost" onClick={onClose}>{t('common.cancel')}</button>
          <button className="primary" onClick={save} disabled={!loaded}>{t('common.save')}</button>
        </span>
      </div>
    </div>
  )
}
