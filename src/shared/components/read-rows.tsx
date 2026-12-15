import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CopyButton } from './copy-button'
import { Icon } from './icon'

/** Read-only label/value rows, shared by Entry details and other immutable views. */
export const READ_CARD_CLASSES = 'rounded-xl border border-[var(--cv-border)] bg-[var(--cv-card-bg)]'

export function ReadCard({ children }: { children: ReactNode }) {
  return <div className={`${READ_CARD_CLASSES} flex flex-col divide-y divide-[var(--cv-divider)]`}>{children}</div>
}

export function ReadRow({ label, meta, hideLabel, actions, stacked, children }: {
  label: string
  meta?: string
  hideLabel?: boolean
  actions?: ReactNode
  stacked?: boolean
  children: ReactNode
}) {
  return (
    <div className="flex flex-col gap-1 px-4 py-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          {hideLabel ? null : (
            <p className="text-meta text-[var(--cv-t3)]">
              {label}{meta ? <span className="text-[var(--cv-t3)]"> · {meta}</span> : null}
            </p>
          )}
          {stacked ? null : <div className="mt-0.5 min-w-0 text-ui text-[var(--cv-t1)]">{children}</div>}
        </div>
        {actions ? <div className="flex shrink-0 items-center gap-1">{actions}</div> : null}
      </div>
      {stacked ? <div className="mt-1">{children}</div> : null}
    </div>
  )
}

export function ReadValueRow({ label, value, copyLabel, multiline }: {
  label: string
  value: string
  copyLabel?: string
  multiline?: boolean
}) {
  return (
    <ReadRow label={label} actions={<CopyButton value={value} label={copyLabel} />}>
      <span className={multiline ? 'whitespace-pre-wrap break-words' : 'block truncate'} title={multiline ? undefined : value}>
        {value}
      </span>
    </ReadRow>
  )
}

/** Reveal owned by the parent, for a value that needs confirmation before it is shown or copied. */
export interface GuardedReveal {
  shown: boolean
  onToggle: () => void
  onCopyHidden: () => void
}

export function ReadSecretRow({ label, value, copyLabel, monospace, display, guard }: {
  label: string
  value: string
  copyLabel?: string
  monospace?: boolean
  display?: (shown: boolean) => string
  guard?: GuardedReveal
}) {
  const { t } = useTranslation()
  const [ownShown, setOwnShown] = useState(false)
  const shown = guard ? guard.shown : ownShown
  const toggleLabel = shown ? t('vault.entry.hide') : t('vault.entry.reveal')
  const text = display ? display(shown) : shown ? value : '•'.repeat(Math.min(Math.max(value.length, 8), 18))
  return (
    <ReadRow label={label} actions={<>
      <RowIconButton icon={shown ? 'visibility_off' : 'visibility'} label={toggleLabel}
        onClick={guard ? guard.onToggle : () => setOwnShown((current) => !current)} />
      {guard && !guard.shown
        ? <RowIconButton icon="content_copy" label={copyLabel ?? t('common.copy')} onClick={guard.onCopyHidden} />
        : <CopyButton value={value} label={copyLabel} secret />}
    </>}>
      <span className={`block break-all ${monospace || !shown ? 'font-mono tracking-wide' : ''}`}>{text}</span>
    </ReadRow>
  )
}

function RowIconButton({ icon, label, onClick }: { icon: string; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="inline-flex h-action w-action items-center justify-center rounded text-[var(--cv-t3)] transition-colors hover:text-[var(--cv-t1)]"
    >
      <Icon name={icon} size={16} />
    </button>
  )
}
