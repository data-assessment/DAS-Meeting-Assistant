import { Button, Card } from './Controls'
import { useRef, type ReactNode, type MouseEventHandler } from 'react'
import { t, tIn } from './i18n'
import { AtlasIcon } from './AtlasIcon'
import type { Draft } from './NotesTasks'

function jump(target: HTMLElement | null) {
  const scroller = target?.closest('.page-scroll, .notes-scroll')
  if (!target || !scroller) return
  scroller.scrollTop += target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 10
  target.focus({preventScroll:true})
}

const listMarker = /^(?:[-*+•]|\d+[.)])\s+/

function jumpLabel(key: 'decisions'|'questions', value: string) {
  const lines = value.split(/\r?\n/).filter(v=>v.trim())
  // Avoid guessing a count when the model used prose or a nested list.
  return lines.length && lines.every(v=>listMarker.test(v))
    ? t(key==='decisions'?'briefing.decisions':'briefing.questions',{count:lines.length})
    : t(key==='decisions'?'follow.decisions':'follow.openQuestions')
}

export function ProtocolShortcut({icon, label, onClick}: {
  icon: 'check' | 'question'; label: string; onClick: MouseEventHandler<HTMLButtonElement>
}) {
  return <Button compact className="protocol-shortcut" onClick={onClick}><AtlasIcon name={icon}/>{label}</Button>
}

export function BriefSummary({draft, language}: {draft: Draft; language?: string}) {
  const overview = useRef<HTMLElement>(null), decisions = useRef<HTMLElement>(null), questions = useRef<HTMLElement>(null)
  const cards = ([
    {kind:'key-points', title:t('briefing.keyPoints'), text:draft.keyPoints},
    {kind:'discussion', title:t('editor.discussion'), text:draft.summary},
    {kind:'decisions', title:tIn(language, 'summary.sections.decisions').replace(/^#+\s*/, ''), text:draft.decisions, icon:'check', target:decisions},
    {kind:'questions', title:t('follow.openQuestions'), text:draft.openQuestions, icon:'question', target:questions},
  ] as const).filter(card => card.text?.trim())
  if (!cards.length) return <p className="quiet">{t('summary.status.noneAvailable')}</p>

  // Older protocols may have no Key points. Keep shortcuts above the long discussion.
  const links = cards.filter(card => 'target' in card)
  const shortcuts = links.length > 0 && <div className="actions brief-jumps">
    {links.map(card => <ProtocolShortcut key={card.kind} icon={card.icon}
      label={jumpLabel(card.kind,card.text)} onClick={()=>jump(card.target.current)} />)}
  </div>
  return <>{cards.map((card, index) => {
    const first = index === 0
    const list = 'target' in card
    return <Card key={card.kind} className={card.kind === 'key-points' ? 'brief-overview' : undefined}
      ref={first ? overview : list ? card.target : undefined} tabIndex={-1} aria-label={card.title}>
      <div className="section-title">
        <h2>{card.title}</h2>
        {list && !first && <Button variant="text" compact aria-label={cards[0].title} onClick={()=>jump(overview.current)}><AtlasIcon name="up"/></Button>}
      </div>
      {first && card.kind === 'discussion' && shortcuts}
      <div className={'protocol-text brief-' + card.kind}>
        <ProtocolText text={card.text} marker={list ? card.icon : undefined}/>
      </div>
      {card.kind === 'key-points' && shortcuts}
    </Card>
  })}</>
}

// Render the stored text without interpreting HTML or loading remote resources.
export function ProtocolText({ text, marker }: { text: string; marker?: 'check' | 'question' }) {
  const blocks: ReactNode[] = []
  const lines = text.split(/\r?\n/)
  const bullet = marker ? listMarker : /^[-*]\s+/
  const icon = marker && <AtlasIcon name={marker}/>
  for (let i = 0; i < lines.length;) {
    const line = lines[i].trim()
    if (!line) { i++; continue }
    const key = i
    if (/^#{1,6}\s/.test(line)) {
      blocks.push(<h3 key={key}>{line.replace(/^#{1,6}\s+/, '')}</h3>); i++
    } else if (bullet.test(line)) {
      const items: string[] = []
      while (i < lines.length && bullet.test(lines[i].trim())) items.push(lines[i++].trim().replace(bullet, ''))
      blocks.push(<ul key={key}>{items.map((item, index) => <li key={index}>{icon}{item}</li>)}</ul>)
    } else {
      const paragraph: string[] = []
      while (i < lines.length && lines[i].trim() && !/^#{1,6}\s/.test(lines[i].trim()) && !bullet.test(lines[i].trim())) paragraph.push(lines[i++])
      blocks.push(<p key={key}>{icon}{paragraph.join('\n')}</p>)
    }
  }
  return <>{blocks}</>
}
