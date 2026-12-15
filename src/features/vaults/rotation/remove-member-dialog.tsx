import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../shared/components/button'
import { DangerZone } from '../../../shared/components/danger-zone'
import { DialogFooter } from '../../../shared/components/dialog-footer'
import { ModalShell } from '../../../shared/components/modal-shell'

export interface RemoveMemberDialogProps {
  name: string
  isPending: boolean
  onConfirm: () => void
  onCancel: () => void
}

export function RemoveMemberDialog({ name, isPending, onConfirm, onCancel }: RemoveMemberDialogProps) {
  const { t } = useTranslation()
  const title = t('rotation.member.zone')
  return (
    <ModalShell ariaLabel={title} title={title} width={480} trapFocus onClose={isPending ? undefined : onCancel}
      footer={(
        <DialogFooter>
          <Button variant="subtle" size="sm" className="flex-1" disabled={isPending} onClick={onCancel}>{t('rotation.cancel')}</Button>
          <Button variant="danger" size="sm" className="flex-[2]" disabled={isPending} onClick={onConfirm}>{t('rotation.member.confirm')}</Button>
        </DialogFooter>
      )}>
      <p className="text-ui text-[var(--cv-t2)]">{t('rotation.member.body', { name })}</p>
    </ModalShell>
  )
}

export interface RemoveMemberZoneProps {
  name: string
  isPending: boolean
  onConfirm: () => Promise<void>
}

export function RemoveMemberZone({ name, isPending, onConfirm }: RemoveMemberZoneProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <>
      <DangerZone title={t('rotation.member.zone')} description={t('rotation.member.hint')}>
        <Button variant="accent" size="sm" onClick={() => setOpen(true)}>{t('rotation.member.confirm')}</Button>
      </DangerZone>
      {open ? (
        <RemoveMemberDialog name={name} isPending={isPending} onCancel={() => setOpen(false)}
          onConfirm={() => void onConfirm().then(() => setOpen(false), () => setOpen(false))} />
      ) : null}
    </>
  )
}
