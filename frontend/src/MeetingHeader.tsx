import type { ReactNode } from 'react'
import { DetailBack } from './DetailBack'
import { PageTitle, SectionHeader } from './WorkspacePage'
import { MeetingTime, type Recording } from './MeetingTimes'

export function MeetingHeader({back, backLabel, title, time, subtitle, customer, scheduled, disabled, actions, children}: {
  back:()=>void; backLabel:string; title:string; time?:Recording; subtitle?:string; customer?:string
  scheduled?:boolean; disabled?:boolean; actions?:ReactNode; children?:ReactNode
}) {
  return <SectionHeader className="brief-head">
    <DetailBack label={backLabel} onBack={back} disabled={disabled}>
      {actions && <div className="actions">{actions}</div>}
    </DetailBack>
    <div className="follow-heading">
      <PageTitle className="protocol-context-title" title={title}/>
      {time ? <MeetingTime {...time} scheduled={scheduled} customer={customer}/> : subtitle && <p>{subtitle}</p>}
    </div>
    {children}
  </SectionHeader>
}
