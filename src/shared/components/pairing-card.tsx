import type { ReactNode } from 'react'
import { AppWordmark } from './app-wordmark'
import { DialogSurface } from './dialog-surface'
import { DialogFooter } from './dialog-footer'

export interface PairingCardProps {
  title: string
  children: ReactNode
  /** Buttons for the card footer (DialogFooter ratio rules apply). */
  actions?: ReactNode
  /** Secondary route shown in the product footer strip, e.g. back to e-mail and password. */
  footer?: { hint: string; action: string; onAction: () => void }
}

/** Standalone auth card for QR pairing flows, composed like public share reception. */
export function PairingCard({ title, children, actions, footer }: PairingCardProps) {
  return (
    <main className="pairing-card auth-surface flex min-h-dvh items-center justify-center px-4 py-8">
      <div className="auth-logo-glow relative flex w-full max-w-[30rem] flex-col items-center">
        <DialogSurface width={480} surface="card" className="share-reception-card" title={<AppWordmark size="sharing" />}
          titleClassName="w-full"
          footer={<>
            {actions ? <DialogFooter>{actions}</DialogFooter> : null}
            {footer ? <aside className="share-product-footer">
              <p>{footer.hint}</p>
              <button type="button" onClick={footer.onAction}
                className="ml-auto font-semibold text-[var(--cv-t1)] underline-offset-4 hover:underline focus-visible:underline">
                {footer.action}
              </button>
            </aside> : null}
          </>}>
          <div className="flex w-full flex-col gap-3">
            <h1 className="text-heading font-semibold text-[var(--cv-t1)]">{title}</h1>
            {children}
          </div>
        </DialogSurface>
      </div>
    </main>
  )
}

/** Bordered data panel inside a PairingCard (share reception data geometry). */
export function PairingPanel({ children }: { children: ReactNode }) {
  return <div className="share-received-data">{children}</div>
}

export function PairingStatusRow({ status, trailing }: { status: string; trailing?: ReactNode }) {
  return (
    <div role="status" className="flex items-center justify-between gap-3 border-t border-[var(--cv-share-line)] px-[.8rem] py-[.7rem] first:border-t-0">
      <span className="flex min-w-0 items-center gap-2 text-meta text-[var(--cv-t1)]">
        <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-[var(--cv-pending)]" aria-hidden />
        {status}
      </span>
      {trailing ? <span className="flex shrink-0 items-center gap-1 text-meta text-[var(--cv-t3)]">{trailing}</span> : null}
    </div>
  )
}
