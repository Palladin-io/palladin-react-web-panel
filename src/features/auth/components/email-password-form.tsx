import { useState, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { AuthStepShell } from '../../../shared/components/auth-step-shell'
import { Button, SUBTLE_BUTTON_SM_CLASS } from '../../../shared/components/button'
import { FieldError, FormInput } from '../../../shared/components/form-field'
import { useFocusAfterFailure } from '../../../shared/hooks/use-focus-after-failure'
import { parseAuthRedirect } from '../../../shared/lib/auth-redirect'

export interface EmailPasswordFormProps {
  redirectTo?: string
  /** Restores the values after the form remounts, e.g. while the sign-in retries. */
  initialEmail?: string
  initialPassword?: string
  isPending: boolean
  /** Why the last sign-in failed; the page also reports it in a toast. */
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
  const passwordRef = useFocusAfterFailure(errorMessage !== null, isPending)
  const hasError = errorMessage !== null
  const [attempted, setAttempted] = useState(false)
  const emailError = attempted && email.trim().length === 0 ? t('auth.issues.emailRequired') : null
  const passwordError = attempted && password.length === 0 ? t('auth.issues.masterPasswordRequired') : errorMessage

  return (
    <AuthStepShell
      title={t('login.title')}
      legal={legal}
      onSubmit={() => { if (canSubmit) onSubmit(email.trim(), password); else if (!isPending) setAttempted(true) }}
      actions={<Button type="submit" variant="accent" size="sm" disabled={isPending}>
        {isPending ? t('login.signingIn') : t('login.signIn')}
      </Button>}
      method={{ active: 'password', onChange: onUseQr }}
      secondary={<Link to="/register" search={{ redirect: parseAuthRedirect(redirectTo) }} className={SUBTLE_BUTTON_SM_CLASS}>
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
        error={hasError || emailError !== null}
        aria-invalid={hasError || emailError !== null}
        // A rejected pair has one shared reason, shown under the password.
        aria-describedby={emailError ? 'login-email-error' : hasError ? 'login-password-error' : undefined}
      />
      <FieldError id="login-email-error" message={emailError} />
      </div>
      <div>
        <FormInput
          ref={passwordRef}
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
          error={passwordError !== null}
          aria-invalid={passwordError !== null}
          aria-describedby={passwordError ? 'login-password-error' : undefined}
        />
        <FieldError id="login-password-error" message={passwordError} />
      </div>
    </AuthStepShell>
  )
}
