import type { ReactNode } from 'react'
import { AuthStepShell } from './auth-step-shell'
import type { AuthMethodSwitch } from './auth-method'

export interface PairingCardProps {
  title: string
  children: ReactNode
  /** The one primary action, e.g. a new code after expiry. */
  actions?: ReactNode
  secondary?: ReactNode
  onBack?: () => void
  method?: AuthMethodSwitch
  error?: string | null
}

/** QR pairing flows (sign-in, unlock, Secret Key) on the shared auth step surface. */
export function PairingCard({ title, children, actions, secondary, onBack, method, error }: PairingCardProps) {
  return (
    <AuthStepShell title={title} actions={actions} secondary={secondary} onBack={onBack} method={method} error={error}>
      {children}
    </AuthStepShell>
  )
}

export function PairingPanel({ children }: { children: ReactNode }) {
  return <div className="flex flex-col">{children}</div>
}

export function PairingStatusRow({ status, trailing }: { status: string; trailing?: ReactNode }) {
  return (
    <div role="status" className="flex items-center justify-center gap-4 py-2">
      <span className="flex min-w-0 items-center gap-2 text-meta text-[var(--cv-t1)]">
        <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-[var(--cv-pending)]" aria-hidden />
        {status}
      </span>
      {trailing ? <span className="flex shrink-0 items-center gap-1 text-meta text-[var(--cv-t3)]">{trailing}</span> : null}
    </div>
  )
}
