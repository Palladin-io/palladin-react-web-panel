import { useTranslation } from 'react-i18next'
import { DangerZone } from '../../../shared/components/danger-zone'
import { useMemberSyncStore } from '../../../shared/stores/member-sync-store'

/** The editable name does not identify the site, so the Entry name is followed by its type, service (rpId) and account. */
export function PasskeyAccount({ vaultId, entryId }: { vaultId: string; entryId: string }) {
  const { t } = useTranslation()
  const payload = useMemberSyncStore((state) => state.vaults.get(vaultId)?.entries.get(entryId)?.payload)
  return (
    <span className="break-words">
      ({[t('entries.type.passkey'), payload?.urlDomain, payload?.username].filter(Boolean).join(' · ')})
    </span>
  )
}

export function PasskeyGrantWarning() {
  const { t } = useTranslation()
  return (
    <DangerZone title={t('grants.passkey.warningTitle')} description={t('grants.passkey.warning')}>{null}</DangerZone>
  )
}
