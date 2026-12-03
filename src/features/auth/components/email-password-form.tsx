import { useState, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { AuthStepShell } from '../../../shared/components/auth-step-shell'
import { Button, GHOST_BUTTON_SM_CLASS } from '../../../shared/components/button'
import { FeedbackSlot, FormInput } from '../../../shared/components/form-field'
import { parseAuthRedirect } from '../../../shared/lib/auth-redirect'

export interface EmailPasswordFormProps {
  redirectTo?: string
  /** Restores the values after the form remounts, e.g. while the sign-in retries. */
  initialEmail?: string
  initialPassword?: string
  isPending: boolean
  errorMessage: string | null
  onSubmit: (email: string, password: string) => void
  onFieldChange: () => void
  onUseQr: () => void
  legal: ReactNode
}

/** E-mail + master-password sign-in step. `LoginPage` owns the step machine and the handshake. */
export function EmailPasswordForm({
  redirectTo,
  initialEmail = '',
  initialPassword = '',
  isPending,
  errorMessage,
  onSubmit,
  onFieldChange,
  onUseQr,
  legal,
}: EmailPasswordFormProps) {
  const { t } = useTranslation()
  const [email, setEmail] = useState(initialEmail)
  const [password, setPassword] = useState(initialPassword)
  const canSubmit = email.trim().length > 0 && password.length > 0 && !isPending
  const hasError = errorMessage !== null
  const [attempted, setAttempted] = useState(false)
  const emailMissing = attempted && email.trim().length === 0
  const passwordMissing = attempted && password.length === 0

  return (
    <AuthStepShell
      title={t('login.title')}
      legal={legal}
      onSubmit={() => { if (canSubmit) onSubmit(email.trim(), password); else if (!isPending) setAttempted(true) }}
      actions={<Button type="submit" variant="accent" size="sm" disabled={isPending}>
        {isPending ? t('login.signingIn') : t('login.signIn')}
      </Button>}
      method={{ active: 'password', onChange: onUseQr }}
      links={<Link to="/register" search={{ redirect: parseAuthRedirect(redirectTo) }} className={GHOST_BUTTON_SM_CLASS}>
        {t('login.createAccount')}
      </Link>}
    >
      <div>
      <FormInput
        id="login-email"
        label={t('login.emailLabel')}
        type="email"
        autoComplete="email"
        value={email}
        onChange={(e) => {
          setEmail(e.target.value)
          if (hasError) onFieldChange()
        }}
        placeholder={t('login.emailPlaceholder')}
        disabled={isPending}
        error={hasError || emailMissing}
      />
      <FeedbackSlot visible={emailMissing} color="red">{t('validation.required')}</FeedbackSlot>
      </div>
      <div>
        <FormInput
          id="login-password"
          label={t('login.passwordLabel')}
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value)
            if (hasError) onFieldChange()
          }}
          placeholder={t('login.passwordPlaceholder')}
          disabled={isPending}
          error={hasError || passwordMissing}
        />
        <FeedbackSlot visible={hasError || passwordMissing} color="red">
          {errorMessage ?? t('validation.required')}
        </FeedbackSlot>
      </div>
    </AuthStepShell>
  )
}
