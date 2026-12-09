import { useLayoutEffect, useRef } from 'react'

export function DetailBack({ label, onBack }: { label: string; onBack: () => void }) {
  const ref = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    ref.current?.closest('.notes-scroll')?.scrollTo(0, 0)
    ref.current?.focus({ preventScroll: true })
  }, [])
  return <div className="detail-navigation"><button type="button" ref={ref} onClick={onBack}>
    <span aria-hidden="true">←</span> {label}
  </button></div>
}
