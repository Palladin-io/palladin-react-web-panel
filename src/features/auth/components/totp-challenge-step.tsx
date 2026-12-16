import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AUTH_STEP_ERROR_ID, AuthStepShell, AuthTextLink } from '../../../shared/components/auth-step-shell'
import { Button } from '../../../shared/components/button'
import { FormInput } from '../../../shared/components/form-field'
import { useFocusAfterFailure } from '../../../shared/hooks/use-focus-after-failure'

export interface TotpChallengeStepProps {
  isPending: boolean
  /** The last verification failed; the page reports why in a toast. */
  hasError: boolean
  onSubmit: (code: string) => void
  onBack: () => void
  onFieldChange: () => void
}

const TOTP_CODE_LENGTH = 6

/**
 * Second login factor. Collects a 6-digit TOTP code, with a fallback to a
 * one-time recovery code. Both are submitted to the same endpoint; the server
 * accepts either. The parent keeps the master password in memory so it can
 * derive the master key once this step clears.
 */
export function TotpChallengeStep({
  isPending,
  hasError,
  onSubmit,
  onBack,
  onFieldChange,
}: TotpChallengeStepProps) {
  const { t } = useTranslation()
  const [useRecoveryCode, setUseRecoveryCode] = useState(false)
  const [code, setCode] = useState('')
  const [attempted, setAttempted] = useState(false)
  const codeRef = useFocusAfterFailure(hasError, isPending)

  const trimmed = code.trim()
  const canSubmit =
    !isPending &&
    (useRecoveryCode ? trimmed.length > 0 : /^\d{6}$/.test(trimmed))

  const handleChange = (raw: string) => {
    // TOTP codes are digits only; recovery codes may contain letters/dashes.
    const next = useRecoveryCode ? raw : raw.replace(/\D/g, '').slice(0, TOTP_CODE_LENGTH)
    setCode(next)
    setAttempted(false)
    if (hasError) onFieldChange()
  }

  const toggleMethod = () => {
    setUseRecoveryCode((prev) => !prev)
    setCode('')
    if (hasError) onFieldChange()
  }

  return (
    <AuthStepShell
      issues={attempted && !trimmed ? [t('auth.issues.codeRequired')] : []}
      error={attempted && trimmed ? t('totpChallenge.errorInvalid') : null}
      title={t('totpChallenge.title')}
      onSubmit={() => { if (canSubmit) onSubmit(trimmed); else if (!isPending) setAttempted(true) }}
      onBack={isPending ? undefined : onBack}
      actions={<Button type="submit" variant="accent" size="sm" disabled={isPending}>
        {isPending ? t('totpChallenge.verifying') : t('totpChallenge.verify')}
      </Button>}
      links={<AuthTextLink onClick={toggleMethod}>
        {useRecoveryCode ? t('totpChallenge.useAuthenticator') : t('totpChallenge.useRecoveryCode')}
      </AuthTextLink>}
    >
      <div>
        <FormInput
          ref={codeRef}
          id="totp-code"
          label={useRecoveryCode ? t('totpChallenge.recoveryLabel') : t('totpChallenge.codeLabel')}
          type="text"
          inputMode={useRecoveryCode ? 'text' : 'numeric'}
          autoComplete="one-time-code"
          autoFocus
          monospace
          value={code}
          onChange={(e) => handleChange(e.target.value)}
          placeholder={useRecoveryCode ? t('totpChallenge.recoveryPlaceholder') : t('totpChallenge.codePlaceholder')}
          disabled={isPending}
          error={hasError || attempted}
          aria-invalid={hasError || attempted}
          aria-describedby={attempted ? AUTH_STEP_ERROR_ID : undefined}
        />
      </div>
    </AuthStepShell>
  )
}
