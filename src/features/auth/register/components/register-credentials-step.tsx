import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from '@tanstack/react-router'
import { AuthLegalNotice } from '../../../../shared/components/auth-legal-notice'
import { AuthStepShell } from '../../../../shared/components/auth-step-shell'
import { Button, SUBTLE_BUTTON_SM_CLASS } from '../../../../shared/components/button'
import { FieldError, FormInput } from '../../../../shared/components/form-field'
import { PasswordStrengthZone } from '../../../../shared/components/password-strength-zone'
import { checkPasswordPwned } from '../../../../shared/lib/hibp'
import { parseAuthRedirect } from '../../../../shared/lib/auth-redirect'
import {
  evaluatePasswordStrength,
  isPasswordAcceptable,
} from '../../../../shared/lib/password-strength'

export interface RegisterCredentialsValues {
  email: string
  password: string
}

export interface RegisterCredentialsStepProps {
  redirectTo?: string
  initialEmail?: string
  initialPassword?: string
  onContinue: (values: RegisterCredentialsValues) => void
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function RegisterCredentialsStep({
  redirectTo,
  initialEmail,
  initialPassword,
  onContinue,
}: RegisterCredentialsStepProps) {
  const { t } = useTranslation()
  const [email, setEmail] = useState(initialEmail ?? '')
  const [password, setPassword] = useState(initialPassword ?? '')
  const [confirm, setConfirm] = useState(initialPassword ?? '')
  const [emailLeft, setEmailLeft] = useState(false)
  const [confirmLeft, setConfirmLeft] = useState(false)
  const [attempted, setAttempted] = useState(false)
  // Count of breach occurrences from HIBP: null = unknown/not-checked.
  const [pwnedCount, setPwnedCount] = useState<number | null>(null)

  const { score } = evaluatePasswordStrength(password)
  const emailValid = EMAIL_PATTERN.test(email.trim())
  const passwordsMatch = password.length > 0 && password === confirm
  const canSubmit = emailValid && isPasswordAcceptable(score) && passwordsMatch

  // Advisory breach lookup via HIBP k-anonymity. Debounced; only the SHA-1
  // 5-char prefix ever leaves the browser. Never blocks submission — a breached
  // password is warned about, and lookup failures are treated as "unknown".
  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      // Only probe once the password is worth checking; otherwise clear any
      // prior warning. Both branches run inside the debounced callback so no
      // state is set synchronously in the effect body.
      if (!isPasswordAcceptable(score)) {
        setPwnedCount(null)
        return
      }
      const result = await checkPasswordPwned(password, controller.signal)
      if (!controller.signal.aborted) {
        setPwnedCount(result?.pwned ? result.count : null)
      }
    }, 450)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [password, score])

  const emailError = !emailValid && (attempted || (emailLeft && email.length > 0)) ? t('register.emailInvalid') : null
  const passwordError = attempted && password.length === 0 ? t('auth.issues.masterPasswordRequired') : null
  const confirmError = confirm.length === 0
    ? attempted ? t('auth.issues.confirmPasswordRequired') : null
    : password !== confirm && (attempted || confirmLeft) ? t('register.passwordsDoNotMatch') : null

  return (
    <AuthStepShell
      feedback={password || attempted ? <PasswordStrengthZone password={password} score={score} breached={pwnedCount !== null} /> : null}
      title={t('register.title')}
      legal={<AuthLegalNotice />}
      onSubmit={() => { if (canSubmit) onContinue({ email: email.trim(), password }); else setAttempted(true) }}
      actions={<Button type="submit" variant="accent" size="sm">
        {t('register.continue')}
      </Button>}
      secondary={<Link to="/login" search={{ redirect: parseAuthRedirect(redirectTo) }} className={SUBTLE_BUTTON_SM_CLASS}>
        {t('register.signIn')}
      </Link>}
    >
      <div>
        <FormInput
          id="register-email"
          label={t('register.emailLabel')}
          type="email"
          autoFocus
          autoComplete="email"
          value={email}
          onChange={(e) => { setEmail(e.target.value); setEmailLeft(false) }}
          onBlur={() => setEmailLeft(true)}
          placeholder={t('register.emailPlaceholder')}
          error={emailError !== null}
          aria-invalid={emailError !== null}
          aria-describedby={emailError ? 'register-email-error' : undefined}
        />
        <FieldError id="register-email-error" message={emailError} />
      </div>

      <div>
        <FormInput
          id="register-password"
          label={t('register.passwordLabel')}
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={t('register.passwordPlaceholder')}
          error={passwordError !== null}
          aria-invalid={passwordError !== null}
          aria-describedby={passwordError ? 'register-password-error' : undefined}
        />
        <FieldError id="register-password-error" message={passwordError} />
      </div>

      <div>
        <FormInput
          id="register-password-confirm"
          label={t('register.confirmPasswordLabel')}
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => { setConfirm(e.target.value); setConfirmLeft(false) }}
          placeholder={t('register.confirmPasswordPlaceholder')}
          onBlur={() => setConfirmLeft(true)}
          error={confirmError !== null}
          aria-invalid={confirmError !== null}
          aria-describedby={confirmError ? 'register-password-confirm-error' : undefined}
        />
        <FieldError id="register-password-confirm-error" message={confirmError} />
      </div>
    </AuthStepShell>
  )
}
