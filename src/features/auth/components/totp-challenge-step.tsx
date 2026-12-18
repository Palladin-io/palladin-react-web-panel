import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AuthStepShell, AuthTextLink } from '../../../shared/components/auth-step-shell'
import { Button } from '../../../shared/components/button'
import { FieldError, FormInput } from '../../../shared/components/form-field'
import { useFocusAfterFailure } from '../../../shared/hooks/use-focus-after-failure'

export interface TotpChallengeStepProps {
  isPending: boolean
  /** Why the last verification failed; the page also reports it in a toast. */
  errorMessage: string | null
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
  errorMessage,
  onSubmit,
  onBack,
  onFieldChange,
}: TotpChallengeStepProps) {
  const { t } = useTranslation()
  const [useRecoveryCode, setUseRecoveryCode] = useState(false)
  const [code, setCode] = useState('')
  const [attempted, setAttempted] = useState(false)
  const hasError = errorMessage !== null
  const codeRef = useFocusAfterFailure(hasError, isPending)

  const trimmed = code.trim()
  const codeError = attempted && !trimmed ? t('auth.issues.codeRequired')
    : errorMessage ?? (attempted ? t('totpChallenge.errorInvalid') : null)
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
    setAttempted(false)
    if (hasError) onFieldChange()
  }

  return (
    <AuthStepShell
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
          error={codeError !== null}
          aria-invalid={codeError !== null}
          aria-describedby={codeError ? 'totp-code-error' : undefined}
        />
        <FieldError id="totp-code-error" message={codeError} />
      </div>
    </AuthStepShell>
  )
}
