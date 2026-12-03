import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { analytics } from '../../../shared/lib/analytics'
import { AuthStepShell } from '../../../shared/components/auth-step-shell'
import { useAuthStepProgress } from '../../../shared/hooks/use-auth-step-progress'
import { Button } from '../../../shared/components/button'
import { FeedbackSlot, FormInput } from '../../../shared/components/form-field'
import { PasswordStrengthZone } from '../../../shared/components/password-strength-zone'
import {
  evaluatePasswordStrength,
  isPasswordAcceptable,
} from '../../../shared/lib/password-strength'

export interface NewPasswordStepProps {
  isSubmitting: boolean
  /** Inline error surfaced after a failed recovery attempt (generic). */
  errorMessage: string | null
  onSubmit: (password: string) => void
  onBack: () => void
}

/**
 * Step 2 of the recovery wizard — collect the new master password and run
 * the crypto pipeline. Password-strength UX mirrors the onboarding step so
 * users see a consistent signal for what counts as "acceptable".
 */
export function NewPasswordStep({
  isSubmitting,
  errorMessage,
  onSubmit,
  onBack,
}: NewPasswordStepProps) {
  const { t } = useTranslation()
  const progress = useAuthStepProgress('recovery', 1)
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [attempted, setAttempted] = useState(false)

  useEffect(() => {
    analytics.capture('recovery', 'new-password-page-viewed')
  }, [])

  const { score } = evaluatePasswordStrength(password)
  const passwordsMatch = password.length > 0 && password === confirm
  const canSubmit = !isSubmitting && isPasswordAcceptable(score) && passwordsMatch
  const hasError = errorMessage !== null

  return (
    <AuthStepShell
      title={t('recovery.newPasswordTitle')}
      progress={progress}
      onSubmit={() => { if (canSubmit) onSubmit(password); else if (!isSubmitting) setAttempted(true) }}
      onBack={isSubmitting ? undefined : onBack}
      actions={<Button type="submit" variant="accent" size="sm" disabled={isSubmitting}>
          {isSubmitting ? t('recovery.recovering') : t('recovery.recover')}
        </Button>}
    >
      <div>
        <FormInput
          id="recovery-new-password"
          label={t('recovery.newPasswordLabel')}
          type="password"
          autoFocus
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={t('recovery.newPasswordPlaceholder')}
          disabled={isSubmitting}
        />
      </div>
      <PasswordStrengthZone password={password} score={score} attempted={attempted} />

      <div>
        <FormInput
          id="recovery-confirm-password"
          label={t('recovery.confirmPasswordLabel')}
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          placeholder={t('recovery.confirmPasswordPlaceholder')}
          disabled={isSubmitting}
          error={(confirm.length > 0 || attempted) && !passwordsMatch}
        />
        <FeedbackSlot visible={(confirm.length > 0 || attempted) && !passwordsMatch} color="red">
          {t('onboarding.passwordsDoNotMatch')}
        </FeedbackSlot>
      </div>

      {hasError ? <FeedbackSlot visible color="red">{errorMessage}</FeedbackSlot> : null}
    </AuthStepShell>
  )
}
