import { t as tr, uiLocale } from './i18n'
import { useEffect, useState } from 'react'

interface UsageGroup {
  requests: number
  inputTokens: number
  outputTokens: number
  totalTokens: number
  audioSeconds: number
  sessionSeconds: number
}

interface UsageData {
  period: string
  pendingEvents?: number
  operations: Record<'chat' | 'batch_stt' | 'realtime_stt', UsageGroup>
}


function minutes(seconds: number): string {
  return `${new Intl.NumberFormat(uiLocale(), {minimumFractionDigits:1, maximumFractionDigits:1}).format(Number(seconds || 0) / 60)} min`
}

function UsageCard({ title, group, kind }: {
  title: string
  group: UsageGroup
  kind: 'tokens' | 'audio' | 'session'
}) {
  const integer = new Intl.NumberFormat(uiLocale())
  const value = kind === 'tokens'
    ? integer.format(group.totalTokens || group.inputTokens + group.outputTokens)
    : minutes(kind === 'audio' ? group.audioSeconds : group.sessionSeconds)
  return (
    <section className="usage-card">
      <span>{title}</span>
      <strong>{value}{kind === 'tokens' && <small>Tokens</small>}</strong>
      <small>{tr('toolUI.requests', {count: group.requests})}</small>
      {kind === 'tokens' && (
        <small>{tr('toolUI.tokenBreakdown', {input: integer.format(group.inputTokens), output: integer.format(group.outputTokens)})}</small>
      )}
      {kind !== 'tokens' && group.totalTokens > 0 && (
        <small>{integer.format(group.totalTokens)} tokens</small>
      )}
    </section>
  )
}

export function UsageDialog({ onClose }: { onClose: () => void }) {
  const [data, setData] = useState<UsageData | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  const load = () => {
    setLoading(true)
    setError('')
    fetch('/api/usage/summary')
      .then((response) => response.json())
      .then((value) => {
        if (!value.ok) throw new Error(value.error || tr('toolUI.usageUnavailable'))
        setData(value)
      })
      .catch((err) => setError(err instanceof Error ? err.message : tr('toolUI.usageUnavailable')))
      .finally(() => setLoading(false))
  }

  useEffect(load, [])

  const empty: UsageGroup = {
    requests: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0,
    audioSeconds: 0, sessionSeconds: 0,
  }

  return (
    <div className="settings workspace-panel usage-dialog">
      <div className="settings-head"><span>{tr('toolUI.usage')} </span></div>
      <div className="settings-body usage-body">
        {loading && !data ? (
          <div className="dialog-loading" role="status"><span className="spinner" />{tr('toolUI.loadingUsage')} </div>
        ) : error ? (
          <div className="dialog-error"><pre className="dialog-error-text">{error}</pre></div>
        ) : data ? (
          <>
            <div className="usage-period">{/^\d{4}-\d{2}$/.test(data.period) ? new Date(`${data.period}-01T12:00:00Z`).toLocaleDateString(uiLocale(), {month:'long',year:'numeric',timeZone:'UTC'}) : data.period}</div>
            <div className="usage-grid">
              <UsageCard title={tr('toolUI.lLM')} group={data.operations.chat || empty} kind="tokens" />
              <UsageCard title={tr('toolUI.batchTranscription')} group={data.operations.batch_stt || empty} kind="audio" />
              <UsageCard title={tr('toolUI.liveTranscription')} group={data.operations.realtime_stt || empty} kind="session" />
            </div>
            <p className="usage-note">{tr('toolUI.usageMetadataOnlyAudioPromptsTranscriptsAndModelResponsesAreNotRecorded')} </p>
            {!!data.pendingEvents && <p className="usage-note">{tr('toolUI.pendingEvents', {count:data.pendingEvents})}</p>}
          </>
        ) : null}
      </div>
      <div className="settings-foot">
        <span className="settings-status">{tr('toolUI.currentCalendarMonthUTC')} </span>
        <span className="settings-buttons">
          <button className="ghost" onClick={load} disabled={loading}>{tr('toolUI.refresh')} </button>
          <button className="ghost" onClick={onClose}>{tr('toolUI.close')} </button>
        </span>
      </div>
    </div>
  )
}
