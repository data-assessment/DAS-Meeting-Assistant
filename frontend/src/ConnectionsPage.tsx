import { type ReactNode } from 'react'
import { AtlasIcon } from './AtlasIcon'
import { t } from './i18n'

type ConnectionState = 'checking' | 'connected' | 'disconnected' | 'failed'

export function ConnectionStatus({state}: {state: ConnectionState}) {
  return <span className={'account-status ' + state} role="status">
    {state === 'checking'
      ? <><span className="notes-spinner" aria-hidden="true" />{t('advancedText.checking')}</>
      : t(`denseSettings.${state === 'failed' ? 'checkFailed' : state}`)}
  </span>
}

export function ConnectionRow({name, icon, status, detail, onClick, disabled, children}: {
  name:string; icon:ReactNode; status?:ReactNode; detail:string
  onClick:()=>void; disabled?:boolean; children:ReactNode
}) {
  return <button type="button" className="connection-row-link" data-settings-detail={detail}
    onClick={onClick} disabled={disabled}>
    <span className="service-symbol">{icon}</span>
    <span className="connection-label"><strong>{name}</strong><small>{children}</small></span>
    {status}<AtlasIcon name="next"/>
  </button>
}

export function ConnectionsPage({open, username, status, destination}: {
  open:(view:'defaults'|'account')=>void; username:string; status:ReactNode
  destination?:string
}) {
  return <>
    <h2 className="workflow-label">{t('workflow.client')}</h2>
    <section className="dense-section">
      <ConnectionRow name="Microsoft" detail="account" icon={<span className="microsoft-mark"/>} status={status}
        onClick={()=>open('account')}>{username || t('denseSettings.microsoftAccount')}</ConnectionRow>
    </section>
    <h2 className="workflow-label">{t('workflow.exports')}</h2>
    <section className="dense-section">
      <ConnectionRow name="OneNote" detail="defaults" icon={<AtlasIcon name="notebook"/>}
        status={destination ? <span className="account-status connected">{t('denseSettings.destination')}</span> : undefined}
        onClick={()=>open('defaults')}>{destination || t('workflow.sites')}</ConnectionRow>
    </section>
  </>
}
