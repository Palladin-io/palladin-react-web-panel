import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Timer } from 'lucide-react'
import { Button } from '../../../shared/components/button'
import { FieldError } from '../../../shared/components/form-field'
import { PairingCard, PairingPanel, PairingStatusRow } from '../../../shared/components/pairing-card'
import { FormTextarea } from '../../../shared/components/form-textarea'
import { QrCode } from '../../../shared/components/qr-code'
import { useCountdown } from '../../../shared/hooks/use-countdown'
import { parseSecretKeyInput, SecretKeyError, storeDeviceSecretKey } from '../../../shared/crypto/secret-key'
import { wipe } from '@palladin/crypto'
import { enterSecretKeyStep } from '../shared-unlock/secret-key-step'
import { useReceiveSecretKey } from '../hooks/use-receive-secret-key'

const TRANSFER_ENDED_MESSAGE = {
  expired: 'secretKey.newBrowser.expired',
  unavailable: 'secretKey.unavailable',
  failed: 'secretKey.newBrowser.failed',
} as const

export interface SecretKeyRequiredStepProps {
  accountId: string
  /** The Secret Key is now in this browser's device wrapper; retry the sign-in. */
  onSecretKeyStored: () => void
  onBack: () => void
}

/**
 * Shown after the password on a browser without the Secret Key: approve from a
 * signed-in phone (QR + code comparison) or type the key from the Emergency Kit.
 */
export function SecretKeyRequiredStep({ accountId, onSecretKeyStored, onBack }: SecretKeyRequiredStepProps) {
  useEffect(() => enterSecretKeyStep(accountId), [accountId])
  const [mode, setMode] = useState<'phone' | 'kit'>('phone')
  return mode === 'phone'
    ? <ApproveWithPhone accountId={accountId} onReceived={onSecretKeyStored} onUseKit={() => setMode('kit')} onBack={onBack} />
    : <EnterFromKit accountId={accountId} onStored={onSecretKeyStored} onUsePhone={() => setMode('phone')} />
}

function ApproveWithPhone({ accountId, onReceived, onUseKit, onBack }: {
  accountId: string
  onReceived: () => void
  onUseKit: () => void
  onBack: () => void
}) {
  const { t } = useTranslation()
  const { state, restart } = useReceiveSecretKey(accountId, onReceived)
  const remaining = useCountdown(state.step === 'waiting' ? state.expiresAt : null)
  const ended = state.step === 'expired' || state.step === 'unavailable' || state.step === 'failed'

  return (
    <PairingCard
      title={t('secretKey.newBrowser.title')}
      error={ended ? t(TRANSFER_ENDED_MESSAGE[state.step]) : null}
      onBack={onBack}
      actions={ended ? <Button size="sm" variant="accent" onClick={() => void restart()}>{t('secretKey.newCode')}</Button> : undefined}
      secondary={<Button size="sm" variant="subtle" onClick={onUseKit}>{t('secretKey.newBrowser.useKit')}</Button>}
    >
      {state.step === 'waiting' || state.step === 'starting' ? (
        <PairingPanel>
          <div className="flex flex-col items-center gap-2 pb-3 pt-1">
            {state.step === 'waiting'
              ? <QrCode value={state.qr} size={208} alt={t('secretKey.newBrowser.qrAlt')} />
              : <div className="h-52 w-52 animate-pulse rounded-lg bg-[var(--cv-bg-subtle)]" role="status" aria-label={t('common.loading')} />}
            <p className="text-meta text-[var(--cv-t2)]">{t('qrSignIn.scan')}</p>
          </div>
          {state.step === 'waiting' ? (
            <div className="flex flex-col items-center gap-1 py-3">
              <span className="text-micro text-[var(--cv-t3)]">{t('qrSignIn.codeLabel')}</span>
              <p className="font-mono text-heading font-semibold tracking-wide text-[var(--cv-t1)]" data-testid="pairing-sas">{state.sas}</p>
              <p className="text-center text-meta text-[var(--cv-t2)]">{t('qrSignIn.compareWarning')}</p>
            </div>
          ) : null}
          <div>
            <PairingStatusRow status={t('secretKey.newBrowser.waiting')}
              trailing={remaining ? <><Timer size={12} /> {t('secretKey.expiresIn', { time: remaining })}</> : null} />
          </div>
        </PairingPanel>
      ) : null}
    </PairingCard>
  )
}

function EnterFromKit({ accountId, onStored, onUsePhone }: {
  accountId: string
  onStored: () => void
  onUsePhone: () => void
}) {
  const { t } = useTranslation()
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  // Not about the typed key, so it stays under the card.
  const [storageFailed, setStorageFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const submit = async () => {
    if (saving) return
    setStorageFailed(false)
    let secretKey: Uint8Array | null = null
    try {
      secretKey = parseSecretKeyInput(accountId, value)
    } catch (parseError) {
      setError(t(parseError instanceof SecretKeyError && parseError.code !== 'secret-key-malformed'
        ? 'secretKey.kit.errorMismatch' : 'secretKey.kit.errorMalformed'))
      return
    }
    setSaving(true)
    try {
      await storeDeviceSecretKey(accountId, secretKey)
      // Back during the write abandons this attempt; never resume the sign-in it started.
      if (!mounted.current) return
      setValue('')
      onStored()
    } catch {
      setStorageFailed(true)
    } finally {
      wipe(secretKey)
      setSaving(false)
    }
  }

  return (
    <PairingCard
      title={t('secretKey.kit.title')}
      error={storageFailed ? t('secretKey.kit.errorStorage') : null}
      onBack={onUsePhone}
      actions={<Button size="sm" variant="accent" disabled={saving}
        onClick={() => void submit()}>{t('common.continue')}</Button>}
    >
      <form className="ph-no-capture" onSubmit={(event) => { event.preventDefault(); void submit() }}>
        <FormTextarea
          id="secret-key-input"
          label={t('emergencyKit.secretKeyLabel')}
          monospace
          rows={3}
          autoComplete="off"
          spellCheck={false}
          hasError={error !== null}
          aria-invalid={error !== null}
          aria-describedby={error !== null ? 'secret-key-input-error' : undefined}
          value={value}
          placeholder="PSK2-"
          onChange={(event) => { setValue(event.target.value); if (error) setError(null) }}
        />
        <FieldError id="secret-key-input-error" message={error} />
      </form>
    </PairingCard>
  )
}
