import { useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { AtlasIcon } from './AtlasIcon'

/** Place the toolbar outside the only scrolling region on a workspace page. */
export function WorkspacePage({className, header, scrollRef, children}: {
  className: string; header: ReactNode; scrollRef?: Ref<HTMLDivElement>; children: ReactNode
}) {
  return <div className={'workspace-page ' + className}>
    {header}
    <div className="page-scroll" ref={scrollRef}>{children}</div>
  </div>
}

/** The same three rows for page actions, context and section navigation. */
export function SectionHeader({className, children}: {className: string; children: ReactNode}) {
  return <header className={'section-header ' + className}>{children}</header>
}

export function HeaderSearch({label, placeholder = label, value, onChange, className}: {
  label: string; placeholder?: string; value: string; onChange: (value: string) => void; className: string
}) {
  return <label className="header-search"><AtlasIcon name="search" />
    <input className={className} type="search" aria-label={label} placeholder={placeholder}
      value={value} onChange={event => onChange(event.target.value)} />
  </label>
}

/** Only add a keyboard stop when there is more text to read. */
export function PageTitle({title, className}: {title: string; className?: string}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const [clipped, setClipped] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  useLayoutEffect(() => {
    const el = heading.current!
    const measure = () => setClipped(el.scrollWidth > el.clientWidth)
    const observer = new ResizeObserver(measure)
    measure()
    observer.observe(el)
    return () => observer.disconnect()
  }, [title])
  return <div className="page-title">
    <h1 className={className} ref={heading} title={title} tabIndex={clipped ? 0 : undefined}
      onFocus={() => setDismissed(false)} onKeyDown={e => {
        if (e.key === 'Escape' && !dismissed) { setDismissed(true); e.stopPropagation() }
      }}>{title}</h1>
    {clipped && !dismissed && <span aria-hidden="true">{title}</span>}
  </div>
}
