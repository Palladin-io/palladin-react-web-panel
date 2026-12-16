import { useTranslation } from 'react-i18next'
import { Button } from '../../../shared/components/button'
import { DangerZone } from '../../../shared/components/danger-zone'
import { Icon } from '../../../shared/components/icon'
import { Tooltip } from '../../../shared/components/tooltip'
import { isRotatedHere, openKeyHistory, openManualRotation, openRotation, useRotationStore } from './rotation-store'
import { useKeyHistory, useKeyRotationOverview, useRotationDate } from './use-key-rotation'

/** Vault header action, shown only to a Member who can rotate a Vault with a pending rotation. */
export function RotationVaultAction({ vaultId }: { vaultId: string }) {
  const { t } = useTranslation()
  const { canRotate, pendingByVault } = useKeyRotationOverview()
  const rotation = pendingByVault.get(vaultId)
  const done = useRotationStore((state) => rotation !== undefined && isRotatedHere(state, rotation))
  if (!canRotate || !rotation || done) return null
  return (
    <Tooltip always content={t('rotation.tooltip')}>
      <Button variant="subtle" size="sm" aria-label={t('rotation.tooltip')} onClick={openRotation} className="!w-action !px-0">
        <Icon name="warning" size={16} color="var(--cv-pending)" />
      </Button>
    </Tooltip>
  )
}

/** Vault settings: rotation sits next to deletion as a deliberate security action. */
export function VaultKeyZone({ vaultId }: { vaultId: string }) {
  const { t } = useTranslation()
  const date = useRotationDate()
  const { canRotate, pendingByVault } = useKeyRotationOverview()
  const history = useKeyHistory(vaultId, canRotate)
  if (!canRotate) return null
  const needed = pendingByVault.has(vaultId)
  const last = history.data?.items.find((item) => item.committedAt)?.committedAt
  return (
    <DangerZone className="mt-4" title={t('rotation.title')}
      description={needed ? t('rotation.recommended') : t('rotation.lastRotatedValue', { date: last ? date(last) : t('rotation.never') })}>
      <div className="flex gap-2">
        <Button variant="subtle" size="sm" onClick={() => openKeyHistory(vaultId)}>{t('rotation.history.open')}</Button>
        <Button variant="accent" size="sm" onClick={needed ? openRotation : () => openManualRotation([vaultId], false)}>
          {t('rotation.card.action')}
        </Button>
      </div>
    </DangerZone>
  )
}

/** Settings → Security: rotate every Vault the user can rotate. */
export function AllKeysZone() {
  const { t } = useTranslation()
  const { canRotate, pendingByVault, memberVaultIds } = useKeyRotationOverview()
  if (!canRotate) return null
  const needed = pendingByVault.size > 0
  return (
    <DangerZone title={t('rotation.all.action')}
      description={needed ? t('rotation.recommended') : t('rotation.all.scope', { count: memberVaultIds.length })}>
      <Button variant="accent" size="sm" onClick={() => openManualRotation(memberVaultIds, needed)}>
        {t('rotation.all.action')}
      </Button>
    </DangerZone>
  )
}

export function RotationCardFooter() {
  const { t } = useTranslation()
  const { ready } = useKeyRotationOverview('inbox')
  return (
    <Button variant="subtle" size="sm" className="flex-1" onClick={openRotation}>
      {t(ready.length > 0 ? 'rotation.card.action' : 'rotation.card.status')}
    </Button>
  )
}
