import { forwardRef, type ComponentPropsWithoutRef, type ReactNode } from 'react'
import { EmptyStateIcon } from './EmptyStateIcon'

type ButtonProps = ComponentPropsWithoutRef<'button'> & {
  variant?: 'secondary' | 'primary' | 'danger' | 'text'
  compact?: boolean
}

/** Use the native button for keyboard, focus, form and disabled behaviour. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', compact, type = 'button', className, ...props }, ref,
) {
  const style = variant === 'text' ? 'text-action' : variant
  const classes = ['ui-button', style, compact && 'compact', className].filter(Boolean).join(' ')
  return <button {...props} type={type} className={classes} ref={ref} />
})

export const Card = forwardRef<HTMLElement, ComponentPropsWithoutRef<'section'>>(function Card(
  { className, ...props }, ref,
) {
  return <section {...props} ref={ref} className={className ? 'surface ' + className : 'surface'} />
})

export function EmptyState({ title, description, children, role }: {
  title: ReactNode; description?: ReactNode; children?: ReactNode; role?: 'status'
}) {
  return <Card className="empty-state" role={role}>
    <EmptyStateIcon />
    <h2>{title}</h2>
    {description && <p>{description}</p>}
    {children}
  </Card>
}

export function PageHeading({ title, children, action }: {
  title: ReactNode; children?: ReactNode; action?: ReactNode
}) {
  return <div className={action ? 'page-heading compact-page-heading' : 'page-heading'}>
    <h1>{title}</h1>
    {action}
    {children}
  </div>
}

export function SettingsHeading({ icon, title, children }: {
  icon?: ReactNode; title: ReactNode; children?: ReactNode
}) {
  return <div className="pref-section-title">
    <h2>{icon}{title}</h2>
    {children}
  </div>
}
