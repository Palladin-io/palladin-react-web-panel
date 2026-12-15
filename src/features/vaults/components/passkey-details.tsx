import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { DangerZone } from '../../../shared/components/danger-zone'
import { ReadCard, ReadRow, ReadSecretRow, ReadValueRow } from '../../../shared/components/read-rows'
import { copySecretToClipboard } from '../../../shared/lib/clipboard'
import type { PasskeyCredential } from '../types'
import { ConfirmMasterPasswordDialog } from './confirm-master-password-dialog'

const MASKED_KEY = '•'.repeat(18)

const SIGNATURE_KEYS: Record<PasskeyCredential['algorithm'], string> = {
  [-7]: 'vault.entries.passkey.signatureStandard',
  [-49]: 'vault.entries.passkey.signaturePostQuantum',
}

/** Passkey values with the private key behind the master password; hiding it asks again. */
export function PasskeyDetails({ passkey }: { passkey: PasskeyCredential }) {
  const { t } = useTranslation()
  const [revealed, setRevealed] = useState(false)
  const [pending, setPending] = useState<'reveal' | 'copy' | null>(null)
  const keyLabel = t('vault.entries.passkey.privateKey')

  const confirmed = async () => {
    const copy = pending === 'copy'
    setPending(null)
    setRevealed(true)
    if (!copy) return
    if (await copySecretToClipboard(passkey.privateKey)) {
      toast.success(t('vault.entries.copiedSecret', { label: keyLabel }))
    } else toast.error(t('vault.entries.copyFailed'))
  }

  return (
    <>
      <ReadCard>
        <PasskeyIdentityRows passkey={passkey} />
        <ReadSecretRow label={keyLabel} value={passkey.privateKey} monospace
          display={(shown) => shown ? passkey.privateKey : MASKED_KEY}
          copyLabel={t('vault.entries.passkey.copyPrivateKey')}
          guard={{
            shown: revealed,
            onToggle: () => revealed ? setRevealed(false) : setPending('reveal'),
            onCopyHidden: () => setPending('copy'),
          }} />
      </ReadCard>
      {revealed ? (
        <DangerZone title={keyLabel} description={t('vault.entries.passkey.privateKeyWarning')}>{null}</DangerZone>
      ) : null}
      {pending ? (
        <ConfirmMasterPasswordDialog
          title={t(pending === 'copy' ? 'vault.entries.passkey.copyPrivateKey' : 'vault.entries.passkey.revealPrivateKey')}
          onConfirmed={() => { void confirmed() }}
          onClose={() => setPending(null)} />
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
