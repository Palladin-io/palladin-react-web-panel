import { useEffect, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { AuthStepShell, AUTH_TEXT_LINK_CLASSES } from '../../shared/components/auth-step-shell'
import { Button } from '../../shared/components/button'
import { QrSignInCard } from '../auth/components/qr-sign-in-card'
import { FieldError, FormInput } from '../../shared/components/form-field'
import { useFocusAfterFailure } from '../../shared/hooks/use-focus-after-failure'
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
    return <AuthStepShell title={t('unlock.title')} message={t('common.loading')} />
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
    <AuthStepShell
      title={t('unlock.accountLoadErrorTitle')}
      message={t('unlock.accountLoadErrorDescription')}
      actions={<Button variant="accent" size="sm" disabled={isRetrying} onClick={onRetry}>
        {isRetrying ? t('common.loading') : t('unlock.retry')}
      </Button>}
      secondary={<Button variant="subtle" size="sm" onClick={handleLogout}>{t('common.logout')}</Button>}
    />
  )
}

function UnlockForm({ redirectTo }: { redirectTo: string }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const unlock = useUnlock()
  const [password, setPassword] = useState('')
  const [failure, setFailure] = useState<'incorrect' | 'technical' | null>(null)
  const [missing, setMissing] = useState(false)
  const [secretKeyAccountId, setSecretKeyAccountId] = useState<string | null>(null)
  const [qrUnlock, setQrUnlock] = useState(false)

  // Same logout flow as the app shell: best-effort push-token cleanup, clear
  // session, redirect to login. The only escape hatch from a locked vault when
  // the master password is lost or the wrong account is signed in.
  const handleLogout = () => {
    void logoutAndReload('/login', clearPushTokenOnLogout)
  }

  const isPending = unlock.isPending
  const passwordError = missing ? t('auth.issues.masterPasswordRequired')
    : failure === 'incorrect' ? t('unlock.errorIncorrect') : null
  const passwordRef = useFocusAfterFailure(failure !== null, isPending)

  const submitUnlock = () => {
    setFailure(null)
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
        setFailure(err instanceof IncorrectMasterPasswordError ? 'incorrect' : 'technical')
        if (err instanceof IncorrectMasterPasswordError) {
          toast.error(t('unlock.errorIncorrect'))
        } else if (err instanceof AccountRecreationRequiredError) {
          toast.error(t('auth.errorAccountRecreationRequired'))
        } else {
          toast.error(t('unlock.errorGeneric'))
        }
      },
    })
  }

  const handleSubmit = () => {
    if (isPending) return
    if (password.length === 0) { setMissing(true); return }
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
    <AuthStepShell
      below={<Link to="/recovery" className={AUTH_TEXT_LINK_CLASSES}>{t('unlock.forgotPassword')}</Link>}
      title={t('unlock.title')}
      onSubmit={handleSubmit}
      actions={<Button type="submit" variant="accent" size="sm" disabled={isPending}>
        {isPending ? t('unlock.unlocking') : t('unlock.button')}
      </Button>}
      method={{ active: 'password', unlock: true, onChange: () => setQrUnlock(true) }}
      secondary={<Button variant="subtle" size="sm" onClick={handleLogout}>{t('common.logout')}</Button>}
    >
      <div>
        <FormInput
          ref={passwordRef}
          id="unlock-password"
          label={t('unlock.passwordLabel')}
          type="password"
          autoFocus
          autoComplete="current-password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value)
            setMissing(false)
            setFailure(null)
          }}
          placeholder={t('unlock.passwordPlaceholder')}
          disabled={isPending}
          aria-invalid={passwordError !== null}
          aria-describedby={passwordError ? 'unlock-password-error' : undefined}
          error={passwordError !== null}
        />
        <FieldError id="unlock-password-error" message={passwordError} />
      </div>
    </AuthStepShell>
  )
}
