import { useEffect, useId, useReducer, useRef, useState, type KeyboardEvent } from 'react'
import { appLanguage, cancelAppLanguage, chooseAppLanguage, subscribeAppLanguage, t, type AppLanguage } from './i18n'
async function post(url: string, body: unknown) {
  const response = await fetch(url, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)})
  const data = await response.json()
  if (!response.ok || data.ok === false) throw new Error(data.error || t('errors.actionFailed'))
}
const errorText = (error: unknown) => error instanceof Error ? error.message : t('errors.actionFailed')
function FlagDE() {
  return <svg className="language-flag" preserveAspectRatio="none" viewBox="0 0 5 3" aria-hidden="true" focusable="false"><path fill="#000" d="M0 0h5v1H0z" /><path fill="#dd0000" d="M0 1h5v1H0z" /><path fill="#ffce00" d="M0 2h5v1H0z" /></svg>
}
function FlagGB() {
  const id = useId()
  return <svg className="language-flag" preserveAspectRatio="none" viewBox="0 0 60 30" aria-hidden="true" focusable="false">
    <clipPath id={id}><path d="M30 15h30v15zv15H0zH0V0zV0h30z" /></clipPath>
    <path fill="#012169" d="M0 0h60v30H0z" />
    <path stroke="#fff" strokeWidth="6" d="M0 0l60 30m0-30L0 30" />
    <path stroke="#c8102e" strokeWidth="4" clipPath={`url(#${id})`} d="M0 0l60 30m0-30L0 30" />
    <path stroke="#fff" strokeWidth="10" d="M30 0v30M0 15h60" />
    <path stroke="#c8102e" strokeWidth="6" d="M30 0v30M0 15h60" />
  </svg>
}
// Language names stay in their own language, so the switch is readable in either UI language.
const LANGUAGES = [['de', 'Deutsch', FlagDE], ['en', 'English', FlagGB]] as const
export function LanguageSwitch({ refresh = async () => {} }: { refresh?: () => Promise<void> }) {
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  useEffect(() => subscribeAppLanguage(rerender), [])
  const [busy, setBusy] = useState(false), [open, setOpen] = useState(false), [error, setError] = useState('')
  const root = useRef<HTMLDivElement>(null), toggle = useRef<HTMLButtonElement>(null)
  const items = () => [...(root.current?.querySelectorAll<HTMLButtonElement>('[role=menuitemradio]') ?? [])]
  useEffect(() => {
    if (!open) return
    // Menu keyboard pattern: focus the checked item on open; close on a click outside.
    items().find(item => item.getAttribute('aria-checked') === 'true')?.focus()
    const outside = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', outside)
    return () => document.removeEventListener('mousedown', outside)
  }, [open])
  function close() { setOpen(false); toggle.current?.focus() }
  function keys(e: KeyboardEvent) {
    const list = items(), index = list.indexOf(document.activeElement as HTMLButtonElement)
    const move = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: list.length - 1 }[e.key]
    if (e.key === 'Escape' && open) { e.preventDefault(); close() }
    else if (e.key === 'Tab' && open) setOpen(false)  // also Shift+Tab back onto the toggle
    else if (move !== undefined && open) { e.preventDefault(); list[(move + list.length) % list.length]?.focus() }
    else if (e.key === 'ArrowDown' && !open && !busy) { e.preventDefault(); setError(''); setOpen(true) }
  }
  async function choose(language: AppLanguage) {
    close()
    const previous = appLanguage()
    if (language === previous || busy) return
    setBusy(true); setError('')
    chooseAppLanguage(language)
    try { await post('/api/notes/ui-language', { language }) }
    catch (e) { cancelAppLanguage(previous); setError(errorText(e)) }
    finally { setBusy(false); await refresh() }
  }
  const [, currentLabel, CurrentFlag] = LANGUAGES.find(([value]) => value === appLanguage()) ?? LANGUAGES[0]
  const label = t('navigation.appLanguage')
  return <>
    <div className="language-switch" ref={root} onKeyDown={keys}
      onBlur={e => { if (open && !root.current?.contains(e.relatedTarget as Node)) setOpen(false) }}>
      {/* aria-disabled instead of disabled while saving, so keyboard focus stays on the toggle. */}
      <button ref={toggle} className="language-toggle" title={`${label}: ${currentLabel}`} aria-label={`${label}: ${currentLabel}`} aria-haspopup="menu" aria-expanded={open} aria-disabled={busy}
        onClick={() => { if (busy) return; setError(''); setOpen(value => !value) }}>
        <CurrentFlag /><span>{currentLabel}</span><svg className="language-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && <div className="language-menu" role="menu" aria-label={label}>
        {LANGUAGES.map(([value, name, Flag]) => <button key={value} role="menuitemradio" tabIndex={-1} aria-checked={appLanguage() === value} onClick={() => void choose(value)}><Flag /><span>{name}</span></button>)}
      </div>}
    </div>
    {/* In the flow of the bar, so a failed save never covers the content below. */}
    {error && <p className="notes-error language-error" role="alert">{error}</p>}
  </>
}
