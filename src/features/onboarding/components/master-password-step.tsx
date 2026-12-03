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

export interface MasterPasswordStepProps {
  onContinue: (password: string) => void
  initialPassword?: string
}

export function MasterPasswordStep({ onContinue, initialPassword }: MasterPasswordStepProps) {
  const { t } = useTranslation()
  const progress = useAuthStepProgress('setup', 0)
  const [password, setPassword] = useState(initialPassword ?? '')
  const [confirm, setConfirm] = useState(initialPassword ?? '')
  const [attempted, setAttempted] = useState(false)

  useEffect(() => {
    analytics.capture('onboarding', 'setup-page-viewed')
  }, [])

  const { score } = evaluatePasswordStrength(password)
  const passwordsMatch = password.length > 0 && password === confirm
  const canSubmit = isPasswordAcceptable(score) && passwordsMatch

  return (
    <AuthStepShell
      title={t('onboarding.masterPasswordTitle')}
      progress={progress}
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
      <PasswordStrengthZone password={password} score={score} attempted={attempted} />

      <div>
        <FormInput
          id="master-password-confirm"
          label={t('onboarding.confirmPasswordLabel')}
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          placeholder={t('onboarding.confirmPasswordPlaceholder')}
          error={(confirm.length > 0 || attempted) && !passwordsMatch}
        />
        <FeedbackSlot visible={(confirm.length > 0 || attempted) && !passwordsMatch} color="red">
          {t('onboarding.passwordsDoNotMatch')}
        </FeedbackSlot>
      </div>
    </AuthStepShell>
  )
}
