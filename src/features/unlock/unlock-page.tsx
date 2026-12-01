import { useEffect, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { AuthBrandHeader } from '../../shared/components/auth-brand-header'
import { AuthSubmitButton } from '../../shared/components/auth-submit-button'
import { Icon } from '../../shared/components/icon'
import { QrSignInCard } from '../auth/components/qr-sign-in-card'
import { FeedbackSlot, FormInput } from '../../shared/components/form-field'
import { analytics } from '../../shared/lib/analytics'
import { logoutAndReload, SecretKeyRequiredStep, useAuthStore } from '../auth'
import { AccountRecreationRequiredError, SecretKeyRequiredError } from '../../shared/crypto/identity-kdf'
import { clearPushTokenOnLogout } from '../notifications'
import { ACCOUNT_QUERY_KEY, getAccount } from '../../shared/api/account-api'
import { EmergencyKitStep, OnboardingWizard } from '../onboarding'
import type { EmergencyKitMaterial } from '../../shared/crypto/secret-key'
import { IncorrectMasterPasswordError, useUnlock } from './use-unlock'

/**
 * Entry point for any vault-locked state. Decides what to show:
 * - Account not set up yet (no key material on server) → OnboardingWizard
 * - Account set up → unlock form
 *
 * Navigates away automatically once isVaultLocked becomes false (set by
 * either the wizard's unlockVault call or the unlock form's success handler).
 */
interface UnlockPageProps {
  redirectTo?: string
}

export function UnlockPage({ redirectTo = '/' }: UnlockPageProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const isVaultLocked = useAuthStore((s) => s.isVaultLocked)
  // Latched so the account refetch after setup cannot unmount the kit step.
  const [kit, setKit] = useState<EmergencyKitMaterial | null>(null)

  const account = useQuery({
    queryKey: ACCOUNT_QUERY_KEY,
    queryFn: getAccount,
    staleTime: 5 * 60 * 1000,
  })

  const needsSetup = Boolean(account.data) && (!account.data?.salt || !account.data?.encryptedPrivateKey)

  // Leave /unlock as soon as the vault is unlocked, regardless of whether
  // it was the wizard or the unlock form that did it. First setup unlocks
  // before its Emergency Kit is ready, so the wizard holds the page until then.
  useEffect(() => {
    if (!isVaultLocked && !kit && !needsSetup) {
      navigate({ href: redirectTo })
    }
  }, [isVaultLocked, kit, needsSetup, navigate, redirectTo])

  useEffect(() => {
    analytics.capture('unlock', 'page-viewed')
  }, [])

  if (kit) {
    return <EmergencyKitStep kit={kit} onContinue={() => setKit(null)} />
  }

  if (account.isPending) {
    return (
      <div className="auth-surface auth-canvas-grain flex min-h-screen items-center justify-center">
        <p className="text-ui text-[var(--cv-auth-muted)]">{t('common.loading')}</p>
      </div>
    )
  }

  // Fail closed: a transport/auth/server failure must never be interpreted as
  // an account that has not configured key material. Rendering onboarding in
  // that state could invite an existing user to overwrite their setup.
  if (account.isError) {
    return (
      <AccountLoadError
        isRetrying={account.isFetching}
        onRetry={() => void account.refetch()}
      />
    )
  }

  // Account has no key material → user needs to set up their master password.
  // Check for salt + encryptedPrivateKey: these are the fields useUnlock
  // actually needs; isOnboarded alone doesn't guarantee they're present.
  // Render the wizard full-screen here (no sidebar — /unlock renders without layout chrome).
  if (needsSetup) {
    return <OnboardingWizard onKitReady={setKit} />
  }

  return <UnlockForm redirectTo={redirectTo} />
}

function AccountLoadError({
  isRetrying,
  onRetry,
}: {
  isRetrying: boolean
  onRetry: () => void
}) {
  const { t } = useTranslation()

  const handleLogout = () => {
    void logoutAndReload('/login', clearPushTokenOnLogout)
  }

  return (
    <div className="auth-surface auth-canvas-grain flex min-h-screen items-center justify-center">
      <div className="w-full max-w-[27.5rem] px-6 text-center">
        <h1 className="mb-2 text-display font-bold leading-tight text-[var(--cv-t1)]">
          {t('unlock.accountLoadErrorTitle')}
        </h1>
        <p className="mb-7 text-heading-sm text-[var(--cv-auth-muted)]">
          {t('unlock.accountLoadErrorDescription')}
        </p>
        <button
          type="button"
          className="flex h-control w-full items-center justify-center rounded-lg bg-[var(--cv-primary)] px-4 text-ui font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
          disabled={isRetrying}
          onClick={onRetry}
        >
          {isRetrying ? t('common.loading') : t('unlock.retry')}
        </button>
        <button
          type="button"
          className="mt-3 text-ui text-[var(--cv-auth-muted)] transition-colors hover:text-[var(--cv-t1)]"
          onClick={handleLogout}
        >
          {t('common.logout')}
        </button>
      </div>
    </div>
  )
}

function UnlockForm({ redirectTo }: { redirectTo: string }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const unlock = useUnlock()
  const [password, setPassword] = useState('')
  const [hasError, setHasError] = useState(false)
  const [secretKeyAccountId, setSecretKeyAccountId] = useState<string | null>(null)
  const [qrUnlock, setQrUnlock] = useState(false)

  // Same logout flow as the app shell: best-effort push-token cleanup, clear
  // session, redirect to login. The only escape hatch from a locked vault when
  // the master password is lost or the wrong account is signed in.
  const handleLogout = () => {
    void logoutAndReload('/login', clearPushTokenOnLogout)
  }

  const isPending = unlock.isPending

  const submitUnlock = () => {
    setHasError(false)
    unlock.mutate({ password }, {
      onSuccess: () => {
        analytics.capture('unlock', 'vault-unlocked')
        navigate({ href: redirectTo })
      },
      onError: (err) => {
        if (err instanceof SecretKeyRequiredError) {
          setSecretKeyAccountId(err.accountId ?? null)
          return
        }
        analytics.capture('unlock', 'unlock-failed')
        if (err instanceof IncorrectMasterPasswordError) {
          setHasError(true)
        } else if (err instanceof AccountRecreationRequiredError) {
          toast.error(t('auth.errorAccountRecreationRequired'))
        } else {
          toast.error(t('unlock.errorGeneric'))
        }
      },
    })
  }

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (isPending || password.length === 0) return
    submitUnlock()
  }

  if (secretKeyAccountId) {
    return (
      <SecretKeyRequiredStep
        accountId={secretKeyAccountId}
        onSecretKeyStored={() => { setSecretKeyAccountId(null); submitUnlock() }}
        onBack={() => setSecretKeyAccountId(null)}
      />
    )
  }

  if (qrUnlock) {
    return (
      <QrSignInCard
        purpose="unlock"
        onSignedIn={() => {
          analytics.capture('unlock', 'vault-unlocked')
          navigate({ href: redirectTo })
        }}
        onUsePassword={() => setQrUnlock(false)}
      />
    )
  }

  return (
    <div className="auth-surface auth-canvas-grain flex min-h-screen items-center justify-center">
      <div className="auth-logo-glow w-full max-w-[27.5rem] px-6">
        <div className="text-center">
          <AuthBrandHeader />
          <h2 className="sr-only">{t('unlock.title')}</h2>
          <p className="mb-7 text-heading-sm text-[var(--cv-auth-muted)]">
            {t('unlock.subtitle')}
          </p>
        </div>

        <form className="flex flex-col" onSubmit={handleSubmit}>
          <div>
            <FormInput
              id="unlock-password"
              label={t('unlock.passwordLabel')}
              type="password"
              autoFocus
              autoComplete="current-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value)
                if (hasError) setHasError(false)
              }}
              placeholder={t('unlock.passwordPlaceholder')}
              disabled={isPending}
              aria-invalid={hasError}
              aria-describedby={hasError ? 'unlock-password-error' : undefined}
              borderClass={
                hasError
                  ? 'border-[var(--cv-primary)] focus:border-[var(--cv-primary)]'
                  : 'border-[var(--cv-input-border)] focus:border-[var(--cv-t1)]'
              }
            />
            <FeedbackSlot visible={hasError} color="red">
              <span id="unlock-password-error">{t('unlock.errorIncorrect')}</span>
            </FeedbackSlot>
          </div>

          <AuthSubmitButton className="mt-4" disabled={isPending || password.length === 0}>
            {isPending ? t('unlock.unlocking') : t('unlock.button')}
          </AuthSubmitButton>

          <div className="my-5 flex items-center gap-3">
            <span className="h-px flex-1 bg-[var(--cv-auth-divider)]" />
            <span className="text-micro text-[var(--cv-auth-muted)]">{t('login.or')}</span>
            <span className="h-px flex-1 bg-[var(--cv-auth-divider)]" />
          </div>

          <button
            type="button"
            onClick={() => setQrUnlock(true)}
            disabled={isPending}
            className="auth-glass-button flex h-control w-full items-center justify-center gap-3 rounded-lg border
              px-3.5 text-heading-sm font-medium disabled:cursor-not-allowed"
          >
            <Icon name="qr_code_scanner" size={18} />
            <span>{t('unlock.withQr')}</span>
          </button>

          <div className="mt-6 flex flex-col items-center gap-3 text-ui">
            <Link
              to="/recovery"
              className="text-[var(--cv-auth-muted)] transition-colors hover:text-[var(--cv-t1)]"
            >
              {t('unlock.forgotPassword')}
            </Link>
            <button
              type="button"
              onClick={handleLogout}
              className="text-[var(--cv-auth-muted)] transition-colors hover:text-[var(--cv-t1)]"
            >
              {t('common.logout')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
