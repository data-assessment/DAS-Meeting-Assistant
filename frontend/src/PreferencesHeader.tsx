import { Button } from './Controls'
import { SectionHeader } from './WorkspacePage'
import { useEffect, useState, type ReactNode } from 'react'
import { AtlasIcon } from './AtlasIcon'
import { DetailBack } from './DetailBack'
import { t } from './i18n'

/** Brief confirmation outside the form flow so the focused field never moves. */
export function SaveFeedback({children}: {children: ReactNode}) {
  const [visible, setVisible] = useState(true)
  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(false), 2500)
    return () => window.clearTimeout(timer)
  }, [])
  return visible ? <div className="save-feedback" role="status"><AtlasIcon name="tick"/>{children}</div> : null
}

export function PreferencesHeader({title, back, backLabel, save, saveLabel, disabled, busy, children, titleAction}: {
  title: string; back?: () => void; backLabel?: string; save?: () => void; saveLabel?: string
  disabled?: boolean; busy?: boolean; children?: ReactNode; titleAction?: ReactNode
}) {
  const action = save && <Button variant="primary" disabled={disabled || busy}
    aria-busy={busy} onClick={save}>
    {busy ? <span className="notes-spinner" aria-hidden="true" /> : <AtlasIcon name="tick" />}
    {saveLabel || t('rename.save')}
  </Button>
  const heading = <div className="settings-heading"><h1>{title}</h1>{titleAction}{action}</div>
  const navigation = back && <DetailBack label={backLabel || t('navigation.settings')} ariaLabel={backLabel || t('denseSettings.backSettings')}
    onBack={back} disabled={busy}>{action}</DetailBack>
  if (!children) return <header className="preferences-head">{navigation}{back ? <h1>{title}</h1> : heading}</header>
  return <SectionHeader className="preferences-head">
    {back ? <DetailBack label={backLabel || t('navigation.settings')} ariaLabel={backLabel || t('denseSettings.backSettings')}
      onBack={back} disabled={busy}>{heading}</DetailBack> : heading}
    {children}
  </SectionHeader>
}
