import type { ReactNode } from 'react'

// Render the stored text without interpreting HTML or loading remote resources.
export function ProtocolText({ text }: { text: string }) {
  const blocks: ReactNode[] = []
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length;) {
    const line = lines[i].trim()
    if (!line) { i++; continue }
    const key = i
    if (/^#{1,6}\s/.test(line)) {
      blocks.push(<h3 key={key}>{line.replace(/^#{1,6}\s+/, '')}</h3>); i++
    } else if (/^[-*]\s/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^[-*]\s/.test(lines[i].trim())) items.push(lines[i++].trim().replace(/^[-*]\s+/, ''))
      blocks.push(<ul key={key}>{items.map((item, index) => <li key={index}>{item}</li>)}</ul>)
    } else {
      const paragraph: string[] = []
      while (i < lines.length && lines[i].trim() && !/^(?:#{1,6}|[-*])\s/.test(lines[i].trim())) paragraph.push(lines[i++])
      blocks.push(<p key={key}>{paragraph.join('\n')}</p>)
    }
  }
  return <>{blocks}</>
}
