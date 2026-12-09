import { EmptyStateIcon } from './EmptyStateIcon'
import { t as tr, uiLocale } from './i18n'
import { useEffect, useState } from 'react'

interface UsageGroup {
  sessions?: number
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
  return `${new Intl.NumberFormat(uiLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(Number(seconds || 0) / 60)}`
}

function UsageCard({
  title,
  group,
  kind,
}: {
  title: string
  group?: UsageGroup
  kind: 'tokens' | 'audio' | 'session'
}) {
  if (!group || !['requests','inputTokens','outputTokens','totalTokens','audioSeconds','sessionSeconds'].every(key => typeof group[key as keyof UsageGroup] === 'number' && Number.isFinite(group[key as keyof UsageGroup]))) return <section className="usage-card usage-row"><div><h2>{title}</h2><p>{tr('detail.usageMissing')}</p></div><strong>—</strong></section>
  const integer = new Intl.NumberFormat(uiLocale())
  const value =
    kind === 'tokens'
      ? integer.format(
          group.totalTokens || group.inputTokens + group.outputTokens,
        )
      : minutes(kind === 'audio' ? group.audioSeconds : group.sessionSeconds)
  return (
    <section className="usage-card usage-row">
      <div>
        <h2>{title}</h2>
        <p>
          {tr(
            kind === 'session' && group.sessions !== undefined
              ? 'toolUI.sessions'
              : 'toolUI.usageRequests',
            {
              count:
                kind === 'session' && group.sessions !== undefined
                  ? group.sessions
                  : group.requests,
            },
          )}
          {kind !== 'tokens' &&
            group.totalTokens > 0 &&
            ` · ${integer.format(group.totalTokens)} Tokens`}
        </p>
        {kind === 'tokens' && (
          <p>
            {tr('toolUI.tokenBreakdown', {
              input: integer.format(group.inputTokens),
              output: integer.format(group.outputTokens),
            })}
          </p>
        )}
      </div>
      <strong>
        {value}{' '}
        <small>{kind === 'tokens' ? 'Tokens' : tr('mockup.minutes')}</small>
      </strong>
    </section>
  )
}

export function UsageDialog({
  onClose,
  available = true,
  embedded = false,
}: {
  onClose: () => void
  available?: boolean
  embedded?: boolean
}) {
  const [data, setData] = useState<UsageData | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [unsupported,setUnsupported] = useState(false)

  const load = () => {
    if (!available) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    setUnsupported(false)
    fetch('/api/usage/summary')
      .then((response) => response.json())
      .then((value) => {
        if (value.enabled === false) { setUnsupported(true);setData(null);return }
        if (!value.ok || !value.operations)
          throw new Error(value.error || tr('toolUI.usageUnavailable'))
        setData(value)
      })
      .catch((err) =>
        setError(
          err instanceof Error ? err.message : tr('toolUI.usageUnavailable'),
        ),
      )
      .finally(() => setLoading(false))
  }

  useEffect(load, [available])


  const noEvents = data && ['chat','batch_stt','realtime_stt'].every(key => {
    const group=data.operations[key as keyof UsageData['operations']]
    return group && ['requests','totalTokens','inputTokens','outputTokens','audioSeconds','sessionSeconds'].every(field => group[field as keyof UsageGroup] === 0)
  })
  return (
    <div className="usage-dialog reference-usage">
      <div className="page-heading">
        <h1>{tr('toolUI.usage')}</h1>
        {data && (
          <p>
            {/^\d{4}-\d{2}$/.test(data.period)
              ? new Date(`${data.period}-01T12:00:00Z`).toLocaleDateString(
                  uiLocale(),
                  { month: 'long', year: 'numeric', timeZone: 'UTC' },
                )
              : data.period}
          </p>
        )}
      </div>
      {!available || unsupported ? (
        <p role="status">{tr('toolUI.usageNotSupported')}</p>
      ) : loading && !data ? (
        <p role="status">{tr('toolUI.loadingUsage')}</p>
      ) : error ? (
        <p role="alert">{error}</p>
      ) : noEvents ? (
        <section className="surface empty-state"><EmptyStateIcon /><h2>{tr('emptyViews.usage')}</h2><p>{tr('emptyViews.usageHint')}</p></section>
      ) : data ? (
        <>
          <UsageCard
            title={tr('toolUI.lLM')}
            group={data.operations.chat}
            kind="tokens"
          />
          <UsageCard
            title={tr('toolUI.batchTranscription')}
            group={data.operations.batch_stt}
            kind="audio"
          />
          <UsageCard
            title={tr('toolUI.liveTranscription')}
            group={data.operations.realtime_stt}
            kind="session"
          />
          <p className="fine">{tr('toolUI.usagePrivacy')}</p>
          {!!data.pendingEvents && (
            <p className="fine">
              {tr('toolUI.pendingEvents', { count: data.pendingEvents })}
            </p>
          )}
        </>
      ) : null}
      {!noEvents && <div className="bottom-actions">
        <span className="fine">{tr('toolUI.calendarUTC')}</span>
        {available && (
          <button className="action" onClick={load} disabled={loading}>
            {tr('toolUI.refresh')}
          </button>
        )}
        {!embedded && (
          <button className="action" onClick={onClose}>
            {tr('toolUI.close')}
          </button>
        )}
      </div>}
    </div>
  )
}
