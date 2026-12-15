import { useTranslation } from 'react-i18next'
import { DangerZone } from '../../../shared/components/danger-zone'
import { ReadCard, ReadRow } from '../../../shared/components/read-rows'
import { GRANT_METHOD_LABEL_KEY } from '../grant-methods'

/** The only method a passkey allows, so there is nothing to choose. */
export function PasskeyGrantMethod() {
  const { t } = useTranslation()
  return (
    <ReadCard>
      <ReadRow label={t('grants.methods.legend')}>{t(GRANT_METHOD_LABEL_KEY.inject)}</ReadRow>
    </ReadCard>
  )
}

export function PasskeyGrantWarning() {
  const { t } = useTranslation()
  return (
    <DangerZone title={t('grants.passkey.warningTitle')} description={t('grants.passkey.warning')}>{null}</DangerZone>
  )
}
