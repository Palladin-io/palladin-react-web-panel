import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../shared/components/button'
import { DangerZone } from '../../../shared/components/danger-zone'
import { DialogFooter } from '../../../shared/components/dialog-footer'
import { ModalShell } from '../../../shared/components/modal-shell'
import { getMemberRemovalPreflight } from './rotation-api'

export interface RemoveMemberDialogProps {
  memberId: string
  name: string
  isPending: boolean
  onConfirm: () => void
  onCancel: () => void
}

export function RemoveMemberDialog({ memberId, name, isPending, onConfirm, onCancel }: RemoveMemberDialogProps) {
  const { t } = useTranslation()
  const title = t('rotation.member.zone')
  // Advisory: the backend blocks the last Member itself, so a failed check never holds back cutting access.
  const preflight = useQuery({
    queryKey: ['vault-memberships', memberId, 'removal-preflight'],
    queryFn: ({ signal }) => getMemberRemovalPreflight(memberId, signal),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
  const blocked = preflight.data?.blockedByLastMember ?? false
  return (
    <ModalShell ariaLabel={title} title={title} width={480} trapFocus onClose={isPending ? undefined : onCancel}
      footer={(
        <DialogFooter>
          <Button variant="subtle" size="sm" className="flex-1" disabled={isPending} onClick={onCancel}>{t('rotation.cancel')}</Button>
          <Button variant="danger" size="sm" className="flex-[2]" disabled={isPending || preflight.isPending || blocked} onClick={onConfirm}>{t('rotation.member.confirm')}</Button>
        </DialogFooter>
      )}>
      <div className="flex flex-col gap-4">
        <p className="text-ui text-[var(--cv-t2)]">{t('rotation.member.body', { name })}</p>
        {blocked ? (
          <DangerZone title={t('rotation.member.soleTitle')}
            description={t('rotation.member.soleBody', { name, count: preflight.data?.lastMemberVaultCount })}>{null}</DangerZone>
        ) : null}
      </div>
    </ModalShell>
  )
}

export interface RemoveMemberZoneProps {
  memberId: string
  name: string
  isPending: boolean
  onConfirm: () => Promise<void>
}

export function RemoveMemberZone({ memberId, name, isPending, onConfirm }: RemoveMemberZoneProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <>
      <DangerZone title={t('rotation.member.zone')} description={t('rotation.member.hint')}>
        <Button variant="accent" size="sm" onClick={() => setOpen(true)}>{t('rotation.member.confirm')}</Button>
      </DangerZone>
      {open ? (
        <RemoveMemberDialog memberId={memberId} name={name} isPending={isPending} onCancel={() => setOpen(false)}
          onConfirm={() => void onConfirm().then(() => setOpen(false), () => setOpen(false))} />
      ) : null}
    </>
  )
}
