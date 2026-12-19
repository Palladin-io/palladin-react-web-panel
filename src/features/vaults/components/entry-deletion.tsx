import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '../../../shared/components/button'
import { DangerZone } from '../../../shared/components/danger-zone'
import { DialogFooter } from '../../../shared/components/dialog-footer'
import { ModalShell } from '../../../shared/components/modal-shell'
import type { ReadEntryType } from '../types'
import { useMcpDependencyWarning } from '../mcp/use-mcp-dependents'
import { useDeleteEntry } from '../use-delete-entry'

export function EntryDeletion({ vaultId, entryId, entryType, label, onDeleted }: {
  vaultId: string
  entryId: string
  entryType: ReadEntryType
  label: string
  onDeleted: () => void
}) {
  const { t } = useTranslation()
  const remove = useDeleteEntry(vaultId)
  const [confirming, setConfirming] = useState(false)
  const { isChecking, warning } = useMcpDependencyWarning(vaultId, entryId, entryType, confirming)
  const handleDelete = () => {
    remove.mutate(entryId, {
      onSuccess: () => {
        toast.success(t('vault.entry.detail.deleteSuccess'))
        setConfirming(false)
        onDeleted()
      },
      onError: () => {
        toast.error(t('vault.entry.detail.deleteError'))
        setConfirming(false)
      },
    })
  }
  return (
    <>
      <DangerZone title={t('vault.entry.detail.deleteTitle')} description={t('vault.entry.detail.deleteSubtitle')}>
        <Button variant="accent" size="sm" onClick={() => setConfirming(true)} disabled={remove.isPending}>
          {t('vault.entry.detail.deleteButton')}
        </Button>
      </DangerZone>
      <DeleteEntryDialog
        open={confirming}
        entryLabel={label}
        warning={warning}
        isChecking={isChecking}
        isPending={remove.isPending}
        onConfirm={handleDelete}
        onCancel={() => setConfirming(false)}
      />
    </>
  )
}

interface DeleteEntryDialogProps {
  open: boolean
  entryLabel: string
  /** What an MCP server loses with this Entry. */
  warning: string | null
  /** Dependencies are still being read; deleting waits, so the warning is never skipped. */
  isChecking: boolean
  isPending: boolean
  onConfirm: () => void
  onCancel: () => void
}

function DeleteEntryDialog({
  open,
  entryLabel,
  warning,
  isChecking,
  isPending,
  onConfirm,
  onCancel,
}: DeleteEntryDialogProps) {
  const { t } = useTranslation()
  if (!open) return null
  return (
    <ModalShell
      onClose={isPending ? undefined : onCancel}
      ariaLabel={t('vault.entry.detail.deleteConfirmTitle', { label: entryLabel })}
      title={t('vault.entry.detail.deleteConfirmTitle', { label: entryLabel })}
      footer={
        <DialogFooter>
          <Button variant="subtle" size="sm" onClick={onCancel} disabled={isPending} className="flex-1">
            {t('vault.cancel')}
          </Button>
          <Button variant="danger" size="sm" onClick={onConfirm} disabled={isPending || isChecking} className="flex-[2]">
            {isPending ? t('vault.deleting') : t('vault.entry.detail.deleteButton')}
          </Button>
        </DialogFooter>
      }
    >
      <p className="text-ui text-[var(--cv-t2)]">
        {t('vault.entry.detail.deleteConfirmText')}
      </p>
      {warning ? <DangerZone className="mt-4" title={t('mcp.type')} description={warning} /> : null}
    </ModalShell>
  )
}
