import { Button } from './Controls'
import { HeaderSearch, SectionHeader, WorkspacePage } from './WorkspacePage'
import { appLanguage, subscribeAppLanguage, t as tr } from './i18n'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'

interface DocEntry { id: string; title: string; summary?: string; content?: string }

function renderInline(text: string) {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g)
  return parts.map((part, index) => {
    if (part.startsWith('`') && part.endsWith('`')) return <code key={index}>{part.slice(1, -1)}</code>
    if (part.startsWith('**') && part.endsWith('**')) return <strong key={index}>{part.slice(2, -2)}</strong>
    return part
  })
}

function MarkdownView({ text }: { text: string }) {
  const blocks = useMemo(() => {
    const lines = text.replace(/\r\n/g, '\n').split('\n')
    const nodes: JSX.Element[] = []
    let list: string[] = []
    const flushList = () => {
      if (!list.length) return
      const items = list
      list = []
      nodes.push(<ul key={`ul-${nodes.length}`}>{items.map((item, index) => <li key={index}>{renderInline(item)}</li>)}</ul>)
    }
    lines.forEach((line) => {
      const trimmed = line.trim()
      if (!trimmed) { flushList(); return }
      if (trimmed.startsWith('- ')) {
        list.push(trimmed.slice(2))
        return
      }
      flushList()
      if (trimmed.startsWith('# ')) nodes.push(<h1 key={nodes.length}>{trimmed.slice(2)}</h1>)
      else if (trimmed.startsWith('## ')) nodes.push(<h2 key={nodes.length}>{trimmed.slice(3)}</h2>)
      else nodes.push(<p key={nodes.length}>{renderInline(trimmed)}</p>)
    })
    flushList()
    return nodes
  }, [text])
  return <div className="docs-content">{blocks}</div>
}

export function DocsDialog({ onClose, initialTopic = '' }: { onClose?: () => void; initialTopic?: string }) {
  const language = useSyncExternalStore(subscribeAppLanguage, appLanguage)
  const [query, setQuery] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [entries, setEntries] = useState<DocEntry[]>([])
  const [selected, setSelected] = useState(initialTopic)
  const [article, setArticle] = useState<{entry: DocEntry; text: string} | null>(null)
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(true)
  const reader = useRef<HTMLElement>(null)
  const words = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean)
  const matches = entries.filter(entry => {
    const text = [entry.title, entry.summary, entry.content].join(' ').toLocaleLowerCase()
    return words.every(word => text.includes(word))
  })
  const active = matches.find(entry => entry.id === selected) || matches[0]
  const text = active?.content ?? (article?.entry === active ? article?.text : '')

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setErr(''); setEntries([]); setArticle(null)
    fetch(`/api/docs?lang=${language}&include_content=true`, {signal: controller.signal})
      .then((r) => r.json())
      .then((data) => {
        if (controller.signal.aborted) return
        if (!data.ok || !Array.isArray(data.docs) || !data.docs.length) throw Error()
        setEntries(data.docs)
      })
      .catch(() => { if (!controller.signal.aborted) setErr(tr('toolUI.documentationUnavailable')) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [language, attempt])
  useEffect(() => { setQuery('') }, [language])
  useEffect(() => { reader.current?.scrollTo(0,0) }, [active, language])

  useEffect(() => {
    // Older local servers provide article text through the single-topic route.
    if (!active || active.content !== undefined) return
    const controller = new AbortController()
    setErr('')
    fetch(`/api/docs/${encodeURIComponent(active.id)}?lang=${language}`, { signal: controller.signal })
      .then((r) => r.json())
      .then((data) => {
        if (controller.signal.aborted) return
        if (!data.ok || !data.content) throw Error()
        setArticle({entry:active,text:data.content})
      })
      .catch(() => { if (!controller.signal.aborted) setErr(tr('toolUI.documentUnavailable')) })
    return () => controller.abort()
  }, [active, language, attempt])

  const search = <HeaderSearch className="docs-search" label={tr('toolUI.searchHelp')} value={query} onChange={setQuery} />
  const body = <div className={onClose ? 'settings-body docs-body' : 'docs-body'}>
        {err && <div role="alert" className="dialog-error">{err} <Button compact onClick={()=>setAttempt(n=>n+1)}>{tr('common.retry')}</Button></div>}
        <aside className="docs-nav" aria-label={tr('toolUI.documentationTopics')}>
          {matches.map((entry) => (
            <button key={entry.id} title={entry.summary} className={entry === active ? 'active' : ''} aria-current={entry === active ? 'page' : undefined}
              onClick={() => setSelected(entry.id)}>
              <strong>{entry.title}</strong>
              {entry.summary && <span>{entry.summary}</span>}
            </button>
          ))}
        </aside>
        <section ref={reader} className="docs-panel" aria-label={active?.title}>
          {!err && !text && (loading || active) ? (
            <div className="dialog-loading" role="status" aria-live="polite">
              <span className="spinner" aria-hidden="true" />
              <span>{tr('toolUI.loadingDocumentation')} </span>
            </div>
          ) : text ? <MarkdownView text={text} /> : !err && <p role="status">{tr('toolUI.noHelpResults')}</p>}
        </section>
      </div>
  if (!onClose) return <WorkspacePage className="reference-help" header={
    <SectionHeader className="help-head"><h1>{tr('workspace.help')}</h1>{search}</SectionHeader>
  }>{body}</WorkspacePage>
  return (
    <div className="settings workspace-panel docs-dialog">
      <h1>{tr('workspace.help')}</h1>
      {search}
      {body}
      <div className="settings-foot">
        <span className="settings-status">{tr('toolUI.bundledAppDocumentation')} </span>
        <span className="settings-buttons"><Button onClick={onClose}>{tr('toolUI.close')} </Button></span>
      </div>
    </div>
  )
}
