import { useEffect, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Trans, useTranslation } from 'react-i18next'
import { AuthBrandHeader } from '../../../shared/components/auth-brand-header'
import { Icon } from '../../../shared/components/icon'
import { AuthRateLimitError } from '../api/auth-api'
import { usePasswordLogin } from '../hooks/use-password-login'
import { useAuthStore } from '../stores/auth-store'
import { EmailPasswordForm } from './email-password-form'
import { TotpChallengeStep } from './totp-challenge-step'
import { SecretKeyRequiredStep } from './secret-key-required-step'
import { QrSignInCard } from './qr-sign-in-card'
import { AccountRecreationRequiredError, SecretKeyRequiredError } from '../../../shared/crypto/identity-kdf'
import { parseAuthRedirect } from '../../../shared/lib/auth-redirect'

interface LoginPageProps {
  redirectTo?: string
}

export function LoginPage({ redirectTo = '/' }: LoginPageProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const destination = parseAuthRedirect(redirectTo) ?? '/'
  const { start, submitTotp, cancel, isPending: passwordPending } = usePasswordLogin()
  const authenticated = useAuthStore(state => Boolean(state.accessToken || state.sessionId))
  const locked = useAuthStore(state => state.isVaultLocked)
  const checking = useAuthStore(state => state.sessionRevalidating)
  const navigated = useRef(false)
  const [step, setStep] = useState<'credentials' | 'totp' | 'secretKey' | 'qr'>('credentials')
  // QR sign-in installs the session before the keys; its onSignedIn owns navigation.
  const manualPending = passwordPending || start.isPending || submitTotp.isPending || step === 'qr'

  useEffect(() => {
    // Manual login publishes keys before finishing source preparation. Its
    // success callback owns navigation until that mutation has settled.
    if (!authenticated || checking || manualPending || navigated.current) return
    navigated.current = true
    if (locked) void navigate({ to: '/unlock', search: { redirect: destination }, replace: true })
    else void navigate({ href: destination, replace: true })
  }, [authenticated, locked, checking, manualPending, navigate, destination])

  const finishManualLogin = () => {
    if (navigated.current) return
    navigated.current = true
    void navigate({ href: destination })
  }
  // Held only while this browser waits for its Secret Key, then the sign-in retries.
  const [pendingCredentials, setPendingCredentials] = useState<{ email: string; password: string; accountId: string } | null>(null)
  // The credential form remounts after the Secret Key step; it starts from these while the sign-in retries.
  const [retryCredentials, setRetryCredentials] = useState<{ email: string; password: string } | null>(null)
  const [challengeToken, setChallengeToken] = useState('')
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [totpError, setTotpError] = useState<string | null>(null)

  const handleCredentials = (email: string, password: string) => {
    setPasswordError(null)
    start.mutate(
      { email, password },
      {
        onSettled: () => setRetryCredentials(null),
        onSuccess: (result) => {
          if (result.kind === 'totp') {
            setChallengeToken(result.challengeToken)
            setTotpError(null)
            setStep('totp')
          } else {
            finishManualLogin()
          }
        },
        onError: (error) => {
          if (error instanceof SecretKeyRequiredError && error.accountId) {
            setPendingCredentials({ email, password, accountId: error.accountId })
            setStep('secretKey')
            return
          }
          setPasswordError(t(
            error instanceof AuthRateLimitError ? 'auth.errorRateLimited'
              : error instanceof AccountRecreationRequiredError ? 'auth.errorAccountRecreationRequired'
                : 'login.errorInvalid',
          ))
        },
      },
    )
  }

  const handleSecretKeyStored = () => {
    const credentials = pendingCredentials
    setPendingCredentials(null)
    setStep('credentials')
    if (!credentials) return
    setRetryCredentials({ email: credentials.email, password: credentials.password })
    handleCredentials(credentials.email, credentials.password)
  }

  const handleSecretKeyBack = () => {
    setPendingCredentials(null)
    setStep('credentials')
  }

  const handleTotp = (code: string) => {
    setTotpError(null)
    submitTotp.mutate(
      { challengeToken, code },
      {
        onSuccess: finishManualLogin,
        onError: (error) => setTotpError(
          t(error instanceof AuthRateLimitError
            ? 'auth.errorRateLimited'
            : 'totpChallenge.errorInvalid'),
        ),
      },
    )
  }

  const handleBackToCredentials = () => {
    cancel()
    setStep('credentials')
    setChallengeToken('')
    setTotpError(null)
  }

  if (step === 'qr') {
    return <QrSignInCard onSignedIn={finishManualLogin} onUsePassword={() => setStep('credentials')} />
  }

  if (step === 'secretKey' && pendingCredentials) {
    return (
      <SecretKeyRequiredStep
        accountId={pendingCredentials.accountId}
        onSecretKeyStored={handleSecretKeyStored}
        onBack={handleSecretKeyBack}
      />
    )
  }

  return (
    <div className="auth-surface auth-canvas-grain flex min-h-screen items-center justify-center">
      <div className="auth-logo-glow w-full max-w-[27.5rem] px-6">
        <div className="text-center">
          <AuthBrandHeader />

          {step === 'totp' ? (
            <TotpChallengeStep
              isPending={submitTotp.isPending}
              errorMessage={totpError}
              onSubmit={handleTotp}
              onBack={handleBackToCredentials}
              onFieldChange={() => setTotpError(null)}
            />
          ) : (
            <>
              <EmailPasswordForm
                redirectTo={destination}
                initialEmail={retryCredentials?.email}
                initialPassword={retryCredentials?.password}
                isPending={start.isPending}
                errorMessage={passwordError}
                onSubmit={handleCredentials}
                onFieldChange={() => setPasswordError(null)}
              />

              <div className="my-5 flex items-center gap-3">
                <span className="h-px flex-1 bg-[var(--cv-auth-divider)]" />
                <span className="text-micro text-[var(--cv-auth-muted)]">{t('login.or')}</span>
                <span className="h-px flex-1 bg-[var(--cv-auth-divider)]" />
              </div>

              <button
                type="button"
                onClick={() => { cancel(); setPasswordError(null); setStep('qr') }}
                className="auth-glass-button flex h-control w-full items-center justify-center gap-3 rounded-lg border
                  px-3.5 text-heading-sm font-medium"
              >
                <Icon name="qr_code_scanner" size={18} />
                <span>{t('login.signInWithQr')}</span>
              </button>

              <p className="mt-5 text-micro text-[var(--cv-auth-muted)]">
                <Trans
                  i18nKey="auth.legalFooter"
                  components={{
                    terms: (
                      <a
                        href="https://palladin.io/terms/"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline transition-colors hover:text-[var(--cv-t1)]"
                      />
                    ),
                    privacy: (
                      <a
                        href="https://palladin.io/privacy/"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline transition-colors hover:text-[var(--cv-t1)]"
                      />
                    ),
                  }}
                />
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
