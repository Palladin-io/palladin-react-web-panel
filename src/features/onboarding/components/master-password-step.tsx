import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { analytics } from '../../../shared/lib/analytics'
import { AUTH_STEP_ERROR_ID, AuthStepShell } from '../../../shared/components/auth-step-shell'
import { Button } from '../../../shared/components/button'
import { FormInput } from '../../../shared/components/form-field'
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
  const [attempted, setAttempted] = useState(false)

  useEffect(() => {
    analytics.capture('onboarding', 'setup-page-viewed')
  }, [])

  const { score } = evaluatePasswordStrength(password)
  const passwordsMatch = password.length > 0 && password === confirm
  const canSubmit = isPasswordAcceptable(score) && passwordsMatch

  const mismatch = (confirm.length > 0 || attempted) && !passwordsMatch

  const issues = mismatch ? [t('onboarding.passwordsDoNotMatch')] : []

  return (
    <AuthStepShell
      feedback={password || attempted ? <PasswordStrengthZone password={password} score={score} issues={issues} /> : null}
      issues={password || attempted ? [] : issues}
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
        />
      </div>

      <div>
        <FormInput
          id="master-password-confirm"
          label={t('onboarding.confirmPasswordLabel')}
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          placeholder={t('onboarding.confirmPasswordPlaceholder')}
          error={mismatch}
          aria-invalid={mismatch}
          aria-describedby={mismatch ? AUTH_STEP_ERROR_ID : undefined}
        />
      </div>
    </AuthStepShell>
  )
}
