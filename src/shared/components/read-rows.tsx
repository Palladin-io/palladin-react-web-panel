import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CopyButton } from './copy-button'
import { Icon } from './icon'

/** Read-only label/value rows, shared by Entry details and other immutable views. */
export const READ_CARD_CLASSES = 'rounded-xl border border-[var(--cv-border)] bg-[var(--cv-card-bg)]'

export function ReadCard({ children }: { children: ReactNode }) {
  return <div className={`${READ_CARD_CLASSES} flex flex-col divide-y divide-[var(--cv-divider)]`}>{children}</div>
}

export function ReadRow({ label, meta, hideLabel, actions, actionsAlign = 'start', stacked, footer, children }: {
  label: string
  meta?: string
  hideLabel?: boolean
  actions?: ReactNode
  /** `center` aligns actions with the whole label and value block, for example a switch. */
  actionsAlign?: 'start' | 'center'
  stacked?: boolean
  /** Full-width content below the row, under the actions too, for example expanded details. */
  footer?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="flex flex-col gap-1 px-4 py-3">
      <div className={`flex gap-3 ${actionsAlign === 'center' ? 'items-center' : 'items-start'}`}>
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
      {footer}
    </div>
  )
}

export function ReadValueRow({ label, value, copyValue, copyLabel, multiline }: {
  label: string
  value: string
  /** What the copy button puts on the clipboard when it differs from the shown value. */
  copyValue?: string
  copyLabel?: string
  multiline?: boolean
}) {
  return (
    <ReadRow label={label} actions={<CopyButton value={copyValue ?? value} label={copyLabel} />}>
      <span className={multiline ? 'whitespace-pre-wrap break-words' : 'block truncate'} title={multiline ? undefined : value}>
        {value}
      </span>
    </ReadRow>
  )
}

export function ReadSecretRow({ label, value, copyValue, copyLabel, monospace, display, onShownChange }: {
  label: string
  value: string
  /** What the copy button puts on the clipboard when it differs from the shown value. */
  copyValue?: string
  copyLabel?: string
  monospace?: boolean
  display?: (shown: boolean) => string
  /** Lets the parent show a warning beside the revealed value. */
  onShownChange?: (shown: boolean) => void
}) {
  const { t } = useTranslation()
  const [shown, setShown] = useState(false)
  const text = display ? display(shown) : shown ? value : '•'.repeat(Math.min(Math.max(value.length, 8), 18))
  return (
    <ReadRow label={label} actions={<>
      <button
        type="button"
        onClick={() => { setShown(!shown); onShownChange?.(!shown) }}
        aria-label={shown ? t('vault.entry.hide') : t('vault.entry.reveal')}
        title={shown ? t('vault.entry.hide') : t('vault.entry.reveal')}
        className="inline-flex h-action w-action items-center justify-center rounded text-[var(--cv-t3)] transition-colors hover:text-[var(--cv-t1)]"
      >
        <Icon name={shown ? 'visibility_off' : 'visibility'} size={16} />
      </button>
      <CopyButton value={copyValue ?? value} label={copyLabel} secret />
    </>}>
      <span className={`block whitespace-pre-wrap break-all ${monospace || !shown ? 'font-mono tracking-wide' : ''}`}>{text}</span>
    </ReadRow>
  )
}
