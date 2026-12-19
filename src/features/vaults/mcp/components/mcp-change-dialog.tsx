import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../../shared/components/button'
import { DialogFooter } from '../../../../shared/components/dialog-footer'
import { ModalShell } from '../../../../shared/components/modal-shell'
import { ReadCard, ReadRow } from '../../../../shared/components/read-rows'

/** Confirms replacing one connection value (provider account, API key host) with another. */
export function McpChangeDialog({ title, current, next, confirmLabel, isPending, confirmDisabled = false, onConfirm, onCancel, children }: {
  title: string
  current: { label: string; value: string }
  next: { label: string; value: string }
  confirmLabel: string
  isPending: boolean
  confirmDisabled?: boolean
  onConfirm: () => void
  onCancel: () => void
  /** Consequence shown directly above the actions. */
  children?: ReactNode
}) {
  const { t } = useTranslation()
  return (
    <ModalShell onClose={isPending ? undefined : onCancel} ariaLabel={title} title={title}
      footer={
        <DialogFooter>
          <Button variant="subtle" size="sm" onClick={onCancel} disabled={isPending} className="flex-1">{t('vault.cancel')}</Button>
          <Button variant="accent" size="sm" onClick={onConfirm} disabled={isPending || confirmDisabled} className="flex-[2]">{confirmLabel}</Button>
        </DialogFooter>
      }>
      <ReadCard>
        <ReadRow label={current.label}><span className="block break-all">{current.value}</span></ReadRow>
        <ReadRow label={next.label}><span className="block break-all">{next.value}</span></ReadRow>
      </ReadCard>
      {children}
    </ModalShell>
  )
}
