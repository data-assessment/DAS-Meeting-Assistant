import { t as tr } from './i18n'
import { useEffect, useMemo, useState } from 'react'

interface DocEntry { id: string; title: string; summary?: string }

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

export function DocsDialog({ onClose }: { onClose: () => void }) {
  const [entries, setEntries] = useState<DocEntry[]>([])
  const [selected, setSelected] = useState('')
  const [text, setText] = useState('')
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    setLoading(true)
    fetch('/api/docs')
      .then((r) => r.json())
      .then((data) => {
        if (!data.ok) { setErr(data.error || tr('toolUI.documentationUnavailable')); return }
        const nextEntries = Array.isArray(data.docs) ? data.docs : []
        setEntries(nextEntries)
        setSelected(nextEntries[0]?.id || '')
      })
      .catch(() => setErr(tr('toolUI.documentationUnavailable')))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    if (!selected) return
    const controller = new AbortController()
    setLoading(true)
    setText('')
    setErr('')
    fetch(`/api/docs/${encodeURIComponent(selected)}`, { signal: controller.signal })
      .then((r) => r.json())
      .then((data) => {
        if (controller.signal.aborted) return
        if (!data.ok) { setErr(data.error || tr('toolUI.documentUnavailable')); setText(''); return }
        setText(data.content || '')
      })
      .catch(() => { if (!controller.signal.aborted) { setErr(tr('toolUI.documentUnavailable')); setText('') } })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [selected])

  return (
    <div className="settings workspace-panel docs-dialog reference-help">
      <div className="page-heading"><h1>{tr('workspace.help')}</h1></div>
      <div className="settings-body docs-body">
        {err && <div className="dialog-error"><pre className="dialog-error-text">{err}</pre></div>}
        <aside className="docs-nav" aria-label={tr('toolUI.documentationTopics')}>
          {entries.map((entry) => (
            <button key={entry.id} className={entry.id === selected ? 'active' : ''} aria-current={entry.id === selected ? 'page' : undefined}
              onClick={() => setSelected(entry.id)}>
              <strong>{entry.title}</strong>
              {entry.summary && <span>{entry.summary}</span>}
            </button>
          ))}
        </aside>
        <section className="docs-panel">
          {loading && !text ? (
            <div className="dialog-loading" role="status" aria-live="polite">
              <span className="spinner" aria-hidden="true" />
              <span>{tr('toolUI.loadingDocumentation')} </span>
            </div>
          ) : text ? <MarkdownView text={text} /> : null}
        </section>
      </div>
      <div className="settings-foot">
        <span className="settings-status">{tr('toolUI.bundledAppDocumentation')} </span>
        <span className="settings-buttons"><button className="ghost" onClick={onClose}>{tr('toolUI.close')} </button></span>
      </div>
    </div>
  )
}
