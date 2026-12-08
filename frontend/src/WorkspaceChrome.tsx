import { DasLogo } from './DasLogo'
import { useEffect, useReducer, type ReactNode } from 'react'
import { LanguageSwitch } from './LanguageSwitch'
import { subscribeAppLanguage, t } from './i18n'

/** Shared chrome for legacy tools and full-screen integration dialogs. */
export function WorkspaceChrome({ children, onBack }: { children: ReactNode; onBack?: () => void }) {
  const [, render] = useReducer((n: number) => n + 1, 0)
  useEffect(() => subscribeAppLanguage(render), [])
  return <div className="workspace-chrome">
    <header className="product-header">
      <span className="product-brand"><DasLogo /><span>DAS <b>Meeting Assistant</b></span></span>
      {onBack && <button className="chrome-back" onClick={onBack}>{t('workspace.back')}</button>}
      <LanguageSwitch />
    </header>
    <div className="workspace-tool">{children}</div>
  </div>
}
