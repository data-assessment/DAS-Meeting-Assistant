import { EmptyStateIcon } from './EmptyStateIcon'
import { t as tr, uiLocale } from './i18n'
import { useEffect, useRef, useState } from 'react'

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

type UsageKind = 'tokens' | 'audio' | 'session'

function hasMetrics(group: UsageGroup, kind: UsageKind) {
  const keys: (keyof UsageGroup)[] = kind === 'tokens'
    ? ['requests', 'inputTokens', 'outputTokens', 'totalTokens']
    : kind === 'audio' ? ['requests', 'audioSeconds'] : [group.sessions === undefined ? 'requests' : 'sessions', 'sessionSeconds']
  return keys.every(key => typeof group[key] === 'number' && Number.isFinite(group[key]) && group[key]! >= 0)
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
  if (!group || !hasMetrics(group, kind)) return <section className="usage-card usage-row"><div><h2>{title}</h2><p>{tr('detail.usageMissing')}</p></div><strong>—</strong></section>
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
            ` · ${integer.format(group.totalTokens)} ${uiLocale() === 'de-DE' ? 'Tokens' : 'tokens'}`}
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
  onConnections,
  directEntra = false,
}: {
  onClose: () => void
  available?: boolean
  onConnections?: () => void
  directEntra?: boolean
  embedded?: boolean
}) {
  const [data, setData] = useState<UsageData | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [unsupported,setUnsupported] = useState(false)

  const pendingRequest = useRef<AbortController | null>(null)
  const load = () => {
    pendingRequest.current?.abort()
    const request = new AbortController()
    pendingRequest.current = request
    if (!available) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    setUnsupported(false)
    fetch('/api/usage/summary', { signal: request.signal, cache: 'no-store' })
      .then((response) => response.json())
      .then((value) => {
        if (request.signal.aborted) return
        if (value.enabled === false) { setUnsupported(true);setData(null);return }
        if (!value.ok || !value.operations)
          throw new Error(value.error || tr('toolUI.usageUnavailable'))
        setData(value)
      })
      .catch((err) =>
        !request.signal.aborted && setError(
          err instanceof Error ? err.message : tr('toolUI.usageUnavailable'),
        ),
      )
      .finally(() => { if (!request.signal.aborted) setLoading(false) })
  }

  useEffect(() => {
    load()
    return () => pendingRequest.current?.abort()
  }, [available])


  const unavailable = !available || unsupported
  const period = (!unavailable && data?.period) || new Date().toISOString().slice(0, 7)
  const operations = data?.operations
  const noEvents = operations && !data.pendingEvents && (
    [['chat', 'tokens'], ['batch_stt', 'audio'], ['realtime_stt', 'session']] as const
  ).every(([operation, kind]) => {
    const group = operations[operation]
    return group && hasMetrics(group, kind) &&
      (['requests', 'sessions', 'totalTokens', 'inputTokens', 'outputTokens', 'audioSeconds', 'sessionSeconds'] as const)
        .every(field => group[field] === undefined || group[field] === 0)
  })
  return (
    <div className="usage-dialog reference-usage">
      <div className="page-heading">
        <h1>{tr('toolUI.usage')}</h1>
        {(data || unavailable) && (
          <p>
            {/^\d{4}-\d{2}$/.test(period)
              ? new Date(`${period}-01T12:00:00Z`).toLocaleDateString(
                  uiLocale(),
                  { month: 'long', year: 'numeric', timeZone: 'UTC' },
                )
              : period}
          </p>
        )}
      </div>
      {unavailable ? (
        <section className="surface empty-state" role="status">
          <EmptyStateIcon />
          <h2>{tr('toolUI.usageUnavailableTitle')}</h2>
          <p>{tr(directEntra ? 'toolUI.usageEntraHint' : 'toolUI.usageNotSupported')}</p>
          {onConnections && <button className="action primary" onClick={onConnections}>{tr('toolUI.usageConnections')}</button>}
        </section>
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
      {((!unavailable && !noEvents) || !embedded) && <div className="bottom-actions">
        {!unavailable && !noEvents && <span className="fine">{tr('toolUI.calendarUTC')}</span>}
        {!unavailable && !noEvents && (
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
