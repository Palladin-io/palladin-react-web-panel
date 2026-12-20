import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PasskeyContentV1 } from '@palladin/crypto'
import { DangerZone } from '../../../shared/components/danger-zone'
import { ReadCard, ReadRow, ReadSecretRow, ReadValueRow } from '../../../shared/components/read-rows'
import { toCxfPasskeyJson } from '../export/cxf'
import { passkeyFields } from '../import/passkey'

const MASKED_KEY = '•'.repeat(18)

const SIGNATURE_KEYS: Record<PasskeyContentV1['algorithm'], string> = {
  [-7]: 'vault.entries.passkey.signatureStandard',
  [-49]: 'vault.entries.passkey.signaturePostQuantum',
}

export function PasskeyDetails({ name, passkey, description }: { name: string; passkey: PasskeyContentV1; description?: string }) {
  const { t } = useTranslation()
  const [keyShown, setKeyShown] = useState(false)
  const keyLabel = t('vault.entries.passkey.privateKey')
  return (
    <>
      <ReadCard>
        {description ? <ReadValueRow label={t('vault.entries.descriptionLabel')} value={description} multiline /> : null}
        <PasskeyIdentityRows passkey={passkey} />
        <ReadSecretRow label={keyLabel} value={passkey.privateKey} monospace
          copyValue={toCxfPasskeyJson(name, passkeyFields(passkey), passkey.notes ?? undefined)}
          copyLabel={t('vault.entries.passkey.copyPasskey')} onShownChange={setKeyShown} />
      </ReadCard>
      {keyShown ? (
        <DangerZone title={keyLabel} description={t('vault.entries.passkey.privateKeyWarning')}>{null}</DangerZone>
      ) : null}
    </>
  )
}

/** The same values while the rest of the Entry is edited: nothing here can change. */
export function PasskeyReadOnlyCard({ passkey }: { passkey: PasskeyContentV1 }) {
  const { t } = useTranslation()
  return (
    <ReadCard>
      <PasskeyIdentityRows passkey={passkey} />
      <ReadRow label={t('vault.entries.passkey.privateKey')}>
        <span className="block font-mono tracking-wide">{MASKED_KEY}</span>
      </ReadRow>
    </ReadCard>
  )
}

function PasskeyIdentityRows({ passkey }: { passkey: PasskeyContentV1 }) {
  const { t, i18n } = useTranslation()
  return (
    <>
      <ReadValueRow label={t('vault.entries.passkey.service')} value={passkey.rpId} />
      {passkey.username ? <ReadValueRow label={t('vault.entries.passkey.account')} value={passkey.username} /> : null}
      <ReadRow label={t('vault.entries.passkey.signature')}>{t(SIGNATURE_KEYS[passkey.algorithm])}</ReadRow>
      {passkey.createdAt ? (
        <ReadRow label={t('vault.entries.passkey.created')}>
          {new Intl.DateTimeFormat(i18n.language, { dateStyle: 'long' }).format(new Date(passkey.createdAt))}
        </ReadRow>
      ) : null}
    </>
  )
}
