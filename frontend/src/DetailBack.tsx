import { useLayoutEffect, useRef, type ReactNode } from 'react'

type Props = {
  label: string
  ariaLabel?: string
  onBack: () => void
  disabled?: boolean
  children?: ReactNode
}

export function DetailBack({ label, ariaLabel, onBack, disabled, children }: Props) {
  const ref = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    ref.current?.closest('.notes-scroll')?.scrollTo(0, 0)
    ref.current?.focus({ preventScroll: true })
  }, [])
  return <div className="detail-navigation">
    <button className="detail-back" type="button" ref={ref} aria-label={ariaLabel} onClick={onBack} disabled={disabled}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M20 12H4m7-7-7 7 7 7"/>
      </svg>
      {label}
    </button>
    {children}
  </div>
}
