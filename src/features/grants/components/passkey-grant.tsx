import { useTranslation } from 'react-i18next'
import { DangerZone } from '../../../shared/components/danger-zone'
import { ReadCard, ReadRow } from '../../../shared/components/read-rows'
import { useMemberSyncStore } from '../../../shared/stores/member-sync-store'

/** One service can hold several passkeys, so the account is named beside the only method a passkey allows. */
export function PasskeyGrantSummary({ vaultId, entryId }: { vaultId: string; entryId: string }) {
  const { t } = useTranslation()
  const index = useMemberSyncStore((state) => state.vaults.get(vaultId)?.entries.get(entryId)?.payload)
  return (
    <ReadCard>
      <ReadRow label={index?.memberLabel ?? t('grants.unknownTarget')}>
        <span className="break-words">{[t('entries.type.passkey'), index?.username].filter(Boolean).join(' · ')}</span>
      </ReadRow>
      <ReadRow label={t('grants.methods.legend')}>{t('grants.passkey.injectLabel')}</ReadRow>
    </ReadCard>
  )
}

export function PasskeyGrantWarning() {
  const { t } = useTranslation()
  return (
    <DangerZone title={t('grants.passkey.warningTitle')} description={t('grants.passkey.warning')}>{null}</DangerZone>
  )
}
