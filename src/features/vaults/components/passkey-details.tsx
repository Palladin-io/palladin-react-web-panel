import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DangerZone } from '../../../shared/components/danger-zone'
import { ReadCard, ReadRow, ReadSecretRow, ReadValueRow } from '../../../shared/components/read-rows'
import type { PasskeyCredential } from '../types'

const MASKED_KEY = '•'.repeat(18)

const SIGNATURE_KEYS: Record<PasskeyCredential['algorithm'], string> = {
  [-7]: 'vault.entries.passkey.signatureStandard',
  [-49]: 'vault.entries.passkey.signaturePostQuantum',
}

export function PasskeyDetails({ passkey }: { passkey: PasskeyCredential }) {
  const { t } = useTranslation()
  const [keyShown, setKeyShown] = useState(false)
  const keyLabel = t('vault.entries.passkey.privateKey')
  return (
    <>
      <ReadCard>
        <PasskeyIdentityRows passkey={passkey} />
        <ReadSecretRow label={keyLabel} value={passkey.privateKey} monospace
          copyLabel={t('vault.entries.passkey.copyPrivateKey')} onShownChange={setKeyShown} />
      </ReadCard>
      {keyShown ? (
        <DangerZone title={keyLabel} description={t('vault.entries.passkey.privateKeyWarning')}>{null}</DangerZone>
      ) : null}
    </>
  )
}

/** The same values while the rest of the Entry is edited: nothing here can change. */
export function PasskeyReadOnlyCard({ passkey }: { passkey: PasskeyCredential }) {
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

function PasskeyIdentityRows({ passkey }: { passkey: PasskeyCredential }) {
  const { t, i18n } = useTranslation()
  return (
    <>
      <ReadValueRow label={t('vault.entries.passkey.service')} value={passkey.rpId} />
      <ReadValueRow label={t('vault.entries.passkey.account')} value={passkey.username} />
      <ReadRow label={t('vault.entries.passkey.signature')}>{t(SIGNATURE_KEYS[passkey.algorithm])}</ReadRow>
      <ReadRow label={t('vault.entries.passkey.created')}>
        {new Intl.DateTimeFormat(i18n.language, { dateStyle: 'long' }).format(new Date(passkey.createdAt))}
      </ReadRow>
    </>
  )
}
