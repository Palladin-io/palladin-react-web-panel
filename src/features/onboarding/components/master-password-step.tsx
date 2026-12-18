import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { analytics } from '../../../shared/lib/analytics'
import { AuthStepShell } from '../../../shared/components/auth-step-shell'
import { Button } from '../../../shared/components/button'
import { FieldError, FormInput } from '../../../shared/components/form-field'
import { PasswordStrengthZone } from '../../../shared/components/password-strength-zone'
import {
  evaluatePasswordStrength,
  isPasswordAcceptable,
} from '../../../shared/lib/password-strength'

export interface MasterPasswordStepProps {
  onContinue: (password: string) => void
  initialPassword?: string
}

export function MasterPasswordStep({ onContinue, initialPassword }: MasterPasswordStepProps) {
  const { t } = useTranslation()
  const [password, setPassword] = useState(initialPassword ?? '')
  const [confirm, setConfirm] = useState(initialPassword ?? '')
  const [confirmLeft, setConfirmLeft] = useState(false)
  const [attempted, setAttempted] = useState(false)

  useEffect(() => {
    analytics.capture('onboarding', 'setup-page-viewed')
  }, [])

  const { score } = evaluatePasswordStrength(password)
  const passwordsMatch = password.length > 0 && password === confirm
  const canSubmit = isPasswordAcceptable(score) && passwordsMatch

  const passwordError = attempted && password.length === 0 ? t('auth.issues.masterPasswordRequired') : null
  const confirmError = confirm.length === 0
    ? attempted ? t('auth.issues.confirmPasswordRequired') : null
    : password !== confirm && (attempted || confirmLeft) ? t('onboarding.passwordsDoNotMatch') : null

  return (
    <AuthStepShell
      feedback={password || attempted ? <PasswordStrengthZone password={password} score={score} /> : null}
      title={t('onboarding.masterPasswordTitle')}
      onSubmit={() => { if (canSubmit) onContinue(password); else setAttempted(true) }}
      actions={<Button type="submit" variant="accent" size="sm">
        {t('onboarding.masterPasswordButton')}
      </Button>}
    >
      <div>
        <FormInput
          id="master-password"
          label={t('onboarding.masterPasswordLabel')}
          type="password"
          autoFocus
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={t('onboarding.masterPasswordPlaceholder')}
          error={passwordError !== null}
          aria-invalid={passwordError !== null}
          aria-describedby={passwordError ? 'master-password-error' : undefined}
        />
        <FieldError id="master-password-error" message={passwordError} />
      </div>

      <div>
        <FormInput
          id="master-password-confirm"
          label={t('onboarding.confirmPasswordLabel')}
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => { setConfirm(e.target.value); setConfirmLeft(false) }}
          placeholder={t('onboarding.confirmPasswordPlaceholder')}
          onBlur={() => setConfirmLeft(true)}
          error={confirmError !== null}
          aria-invalid={confirmError !== null}
          aria-describedby={confirmError ? 'master-password-confirm-error' : undefined}
        />
        <FieldError id="master-password-confirm-error" message={confirmError} />
      </div>
    </AuthStepShell>
  )
}
