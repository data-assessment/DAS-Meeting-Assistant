import { useLayoutEffect, useRef, useState } from 'react'
import { t } from './i18n'
import { EmptyStateIcon } from './EmptyStateIcon'

export type Segment = { id: string; source: string; speaker: string; seconds: number; text: string }
type Props = {
  segments?: Segment[]; retained: boolean; live: boolean; busy: boolean; error: string
  result: string; corrected: string
  transform: (operation: string, language?: string) => Promise<void>
  onPrivacy?: () => void; onProtocol?: () => void
}
const time = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

export function TranscriptReader({ segments, retained, live, busy, error, result, corrected, transform, onPrivacy, onProtocol }: Props) {
  const [find, setFind] = useState(false)
  const [query, setQuery] = useState('')
  const [following, setFollowing] = useState(true)
  const [copyStatus, setCopyStatus] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const last = segments?.[segments.length - 1]
  const hasText = !!segments?.length
  useLayoutEffect(() => {
    if (live && following && !find && list.current) list.current.scrollTop = list.current.scrollHeight
  }, [live, following, find, last?.id, last?.text])
  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); setCopyStatus('transcriptView.copied') }
    catch { setCopyStatus('insights.copyFailed') }
  }
  const needle = query.trim().toLocaleLowerCase()
  const matches = (segments ?? []).filter(s => !find || !needle || (s.speaker + ' ' + s.text).toLocaleLowerCase().includes(needle))
  return <section className="transcript-reader transcript-page">
    <header>
      <h1>{t(live ? 'transcriptView.liveTitle' : 'transcriptView.title')}</h1>
      <div className="reader-tools">
        <button aria-expanded={find} disabled={!hasText} onClick={() => setFind(!find)}>{t('transcriptView.find')}</button>
        <button disabled={!hasText} onClick={() => void copy((segments ?? []).map(s => `${time(s.seconds)} ${s.speaker}: ${s.text}`).join('\n'))}>{t('toolUI.copy')}</button>
        <select aria-label={t('transcriptView.translateTo')} disabled={!hasText || busy} value="" onChange={e => void transform('translate', e.target.value)}>
          <option value="" hidden>{t('transcriptView.translateTo')}</option><option value="de">Deutsch</option><option value="en">English</option>
        </select>
        <button disabled={!hasText || busy} onClick={() => void transform('correct')}>{t('transcriptView.correct')}</button>
        {live && <button aria-pressed={following && !find} disabled={!hasText || find} onClick={() => setFollowing(!following)}>{t('transcriptView.follow')}</button>}
      </div>
      {find && <input autoFocus type="search" value={query} aria-label={t('transcriptView.search')} placeholder={t('transcriptView.searchHint')}
        onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') { setFind(false); setQuery(''); e.currentTarget.closest('header')?.querySelector('button')?.focus() } }} />}
      <div className="reader-status"><span>{segments && t(retained ? 'transcriptView.retained' : 'transcriptView.inMemory')}</span>
        {onPrivacy && <button onClick={onPrivacy}>{t('transcriptView.privacy')}</button>}
      </div>
    </header>
    {error && <p role="alert">{error}</p>}
    {copyStatus && <span role="status">{t(copyStatus)}</span>}
    {busy && <span role="status">{t('common.pleaseWait')}</span>}
    {hasText && (result || corrected) && <section className="reader-result">
      <div><strong>{t('transcriptView.result')}</strong> <button onClick={() => void copy(corrected || result)}>{t('insights.copyResult')}</button></div>
      <p>{t('insights.transformedHint')}</p><pre>{result}</pre>
      {corrected && <details><summary>{t('insights.correctedPreview')}</summary><pre>{corrected}</pre></details>}
    </section>}
    {hasText ? <div ref={list} className="transcript-lines" aria-label={t('transcriptView.title')} role="region" tabIndex={0}
      onScroll={e => { const el = e.currentTarget; if (el.scrollHeight - el.scrollTop - el.clientHeight > 4) setFollowing(false) }}>
      {!matches.length && <p role="status">{t('transcriptView.noMatches')}</p>}
      {matches.map(s => <div className="utterance" key={s.id}><time>{time(s.seconds)}</time>
        <span><strong title={t(`insights.${s.source}`)}>{s.speaker || t(`insights.${s.source}`)}:</strong> {s.text}</span></div>)}
    </div> : segments ? <section className="surface empty-state"><EmptyStateIcon /><h2>{t('transcriptView.empty')}</h2><p>{t('transcriptView.emptyHint')}</p>
      {onProtocol && <button className="action" onClick={onProtocol}>{t('transcriptView.toProtocol')}</button>}</section> : !error && <p role="status">{t('common.pleaseWait')}</p>}
  </section>
}
