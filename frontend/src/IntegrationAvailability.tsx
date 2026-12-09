import { t } from './i18n'

type Props = {
  service: 'jira' | 'crm'; disabled: boolean; loading: boolean; needsConnect: boolean
  message: string; error: string; meeting?: string
  close: () => void; retry: () => void; connect: () => void; settings?: () => void
}

export function IntegrationAvailability(p: Props) {
  const service = p.service === 'jira' ? 'Jira' : 'Dynamics 365'
  return <section className="integration-availability">
    <button className="text-action" onClick={p.close}><span aria-hidden="true">← </span>{t('detail.back')}</button>
    <h1>{t(p.service === 'jira' ? 'toolUI.createJiraTicket' : 'toolUI.addPhoneCallToDynamics365')}</h1>
    {p.meeting && <p className="integration-meeting">{p.meeting}</p>}
    <section className="availability-card">
      {p.loading ? <p role="status"><span className="notes-spinner" aria-hidden="true" /> {t('toolUI.loading')}</p> : <>
        <h2>{t(p.disabled ? 'integrationState.off' : p.needsConnect ? 'integrationState.signIn' : 'integrationState.failed', {service})}</h2>
        {p.disabled && <p>{t('integrationState.enable', {service})}</p>}
        {!p.disabled && p.error && <p role="alert">{p.error}</p>}
        {p.message && <p role="status">{p.message}</p>}
        {p.disabled && p.settings ? <button className="action" onClick={p.settings}>{t('common.openSettings')}</button> :
          <div className="heading-actions">
            {p.needsConnect && <button className="action primary" onClick={p.connect}>{t(p.service === 'jira' ? 'toolUI.connectJira' : 'toolUI.connectCRM')}</button>}
            <button className="action" onClick={p.retry}>{t(p.needsConnect ? 'toolUI.iVeConnected' : 'common.retry')}</button>
          </div>}
      </>}
    </section>
  </section>
}
