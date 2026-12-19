import { useTranslation } from 'react-i18next'
import { DangerZone } from '../../../shared/components/danger-zone'
import { useMemberSyncStore } from '../../../shared/stores/member-sync-store'

/** One service can hold several passkeys, so the Entry name is followed by its type and account. */
export function PasskeyAccount({ vaultId, entryId }: { vaultId: string; entryId: string }) {
  const { t } = useTranslation()
  const account = useMemberSyncStore((state) => state.vaults.get(vaultId)?.entries.get(entryId)?.payload?.username)
  return <span className="break-words">({[t('entries.type.passkey'), account].filter(Boolean).join(' · ')})</span>
}

export function PasskeyGrantWarning() {
  const { t } = useTranslation()
  return (
    <DangerZone title={t('grants.passkey.warningTitle')} description={t('grants.passkey.warning')}>{null}</DangerZone>
  )
}
