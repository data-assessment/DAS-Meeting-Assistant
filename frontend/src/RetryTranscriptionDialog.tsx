import { AtlasIcon } from './AtlasIcon'
import { EmptyStateIcon } from './EmptyStateIcon'
import { useEffect, useRef, useState } from 'react'
import { t, uiLocale } from './i18n'
import { detailRequest } from './MeetingPreparation'

interface Recording {
  id: string
  title: string
  startedAt?: string
  durationSeconds?: number
}

export function RetryTranscriptionDialog({ onClose, embedded = false }: { onClose: () => void; embedded?: boolean }) {
  const [recordings, setRecordings] = useState<Recording[] | null>(null)
  const [selectedId, setSelectedId] = useState('')
  const [language, setLanguage] = useState('')
  const [configuredLanguage, setConfiguredLanguage] = useState('')
  const [summary, setSummary] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const initialized = useRef(false)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let current = true
    setError(''); setLoading(true)
    detailRequest('/api/retry-transcription/recordings').then(data => {
      if (!current) return
      setRecordings(data.recordings)
      setSelectedId(previous => data.recordings.some((r: Recording) => r.id === previous) ? previous : data.recordings[0]?.id || '')
      if (!initialized.current) {
        setLanguage(data.language || '')
        setSummary(data.summarize === true)
        initialized.current = true
      }
      setConfiguredLanguage(data.language || '')
    }).catch(e => { if (current) setError(e.message) })
      .finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [attempt])
  const selected = recordings?.find(r => r.id === selectedId)
  const duration = (r: Recording) => r.durationSeconds ? t('retryPage.minutes', {n: Math.round(r.durationSeconds / 60)}) : ''
  async function submit() {
    if (!selected || busy) return
    setBusy(true)
    setError('')
    try {
      await detailRequest('/api/retry-transcription/start', {recordingId: selected.id, language, summarize: summary})
      onClose()
    } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  const content = <div className="workspace-detail retry-page">
    <div className="page-heading"><h1>{t('retryPage.title')}</h1></div>
    <button className="text-action" disabled={busy || loading} onClick={() => setAttempt(n => n + 1)}>{t('toolUI.refresh')}</button>
    {error && <p role="alert">{error} {!recordings && <button onClick={()=>setAttempt(a=>a+1)}>{t('common.retry')}</button>}</p>}
    {!recordings && !error && <p role="status">{t('common.pleaseWait')}</p>}
    {recordings?.length === 0 && <section className="surface empty-state"><EmptyStateIcon /><h2>{t('retryPage.empty')}</h2><p>{t('retryPage.emptyHint')}</p><button className="action primary" onClick={onClose}>{t('retryPage.back')}</button></section>}
    {selected && <section className="surface"><label>{t('retryPage.recording')}<select disabled={busy} value={selectedId} onChange={e=>setSelectedId(e.target.value)}>
      {recordings?.map(r=><option key={r.id} value={r.id}>{[r.title,r.startedAt && new Date(r.startedAt).toLocaleDateString(uiLocale(),{day:'2-digit',month:'2-digit',year:'numeric'}),duration(r)].filter(Boolean).join(' · ')}</option>)}
    </select></label><div className="document-preview"><AtlasIcon name="file-audio" /><div><h2>{selected.id}</h2><p>{[t('retryPage.file'),duration(selected)].filter(Boolean).join(' · ')}</p></div></div>
    <div className="form-grid"><label>{t('retryPage.language')}<select disabled={busy} value={language} onChange={e=>setLanguage(e.target.value)}>
      <option value="de">Deutsch</option><option value="en">English</option><option value="">{t('retryPage.auto')}</option>{configuredLanguage && !['de','en'].includes(configuredLanguage) && <option>{configuredLanguage}</option>}
    </select></label><label>{t('retryPage.processing')}<select aria-readonly="true" value="default" onChange={()=>{}}><option value="default">{t('retryPage.model')}</option></select></label></div>
    <label className="check"><input type="checkbox" disabled={busy} checked={summary} onChange={e=>setSummary(e.target.checked)}/>{t('retryPage.summary')}</label>
    <div className="notice"><AtlasIcon name="cloud-upload" /><span>{t('retryPage.hint')}</span></div></section>}
    {recordings?.length !== 0 && <div className="bottom-actions"><button className="action" disabled={busy} onClick={onClose}>{t('common.cancel')}</button>{selected && <button className="action primary" disabled={busy} onClick={()=>void submit()}>{t(busy?'common.pleaseWait':'retryPage.submit')}</button>}</div>}
  </div>
  return embedded ? content : <div className="meeting-notes retry-window"><main className="notes-content">{content}</main></div>
}
