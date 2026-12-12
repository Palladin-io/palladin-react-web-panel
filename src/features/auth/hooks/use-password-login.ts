import { useCallback, useEffect, useRef, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import {
  assertCurrentIdentityProfile,
  CURRENT_IDENTITY_PROFILE,
  deriveAccountIdentity,
  SecretKeyRequiredError,
  type IdentityKdfOutputs,
} from '../../../shared/crypto/identity-kdf'
import { loadDeviceSecretKey } from '../../../shared/crypto/secret-key'
import { decodeBase64Url, encodeBase64Url, openAccountPrivateKeyHandle, wipe, type SecretKeyHandle } from '@palladin/crypto'
import { releaseKey } from '../../../shared/crypto/key-lifetime'
import { getAccount, memberKeySuiteOf, type AccountResponse } from '../../../shared/api/account-api'
import type { AuthResponse } from '../../../shared/api/types'
import {
  revokeUninstalledLoginSession,
  fetchLoginKdf,
  isTotpRequired,
  passwordLogin,
  totpLogin,
  type LoginKdfBootstrap,
} from '../api/auth-api'
import { useAuthStore } from '../stores/auth-store'
import { clearClientSession } from '../session/client-session'
import { prepareManualSharedUnlock } from '../shared-unlock/manual-source'
import { beginManualUnlockAttempt } from '../session/manual-unlock-attempt'
import { duringManualLoginCleanup } from '../../../shared/lib/manual-login-cleanup'

interface PendingV2Unlock {
  /** Owned until the store takes it; null once handed off. */
  masterKey: SecretKeyHandle | null
  authCredential: Uint8Array
  challengeToken: string
  bootstrap: LoginKdfBootstrap
  attempt: ReturnType<typeof beginManualUnlockAttempt>
}

/** The authenticated account must still be the exact profile the anonymous bootstrap ran. */
function assertAuthenticatedAccountProfile(
  account: AccountResponse,
  bootstrap: LoginKdfBootstrap,
): void {
  if (!account.kdf
    || account.userId !== bootstrap.accountId
    || account.kdf.securityVersion !== bootstrap.securityVersion
    || account.kdf.minimumSecurityVersion > CURRENT_IDENTITY_PROFILE.securityVersion
    || account.kdf.profileId !== bootstrap.profileId
    || account.kdf.kdfSalt !== bootstrap.kdfSalt) {
    throw new Error('security-version-downgrade')
  }
  assertCurrentIdentityProfile(account.kdf)
}

/** On success the auth store owns `masterKey`; on failure the caller still does. */
async function unlockWithMasterKey(
  response: AuthResponse,
  masterKey: SecretKeyHandle,
  authCredential: Uint8Array,
  attempt: ReturnType<typeof beginManualUnlockAttempt>,
  bootstrap: LoginKdfBootstrap,
): Promise<AccountResponse> {
  attempt.assertCurrent()
  useAuthStore.getState().setTokens(response)
  try {
    const account = await getAccount()
    attempt.assertCurrent()
    if (!account.encryptedPrivateKey) throw new Error('Account key material is missing')
    assertAuthenticatedAccountProfile(account, bootstrap)

    const encryptedPrivateKey = decodeBase64Url(account.encryptedPrivateKey, 4096)
    let privateKey: SecretKeyHandle | null = null
    try {
      privateKey = openAccountPrivateKeyHandle(encryptedPrivateKey, masterKey, 'master-key')
      attempt.assertCurrent()
      useAuthStore.getState().unlockVault(masterKey, privateKey, undefined, memberKeySuiteOf(account),
        account.memberKeyVersion ?? null)
      privateKey = null
      await prepareManualSharedUnlock(account, authCredential)
      return account
    } finally {
      wipe(encryptedPrivateKey)
      releaseKey(privateKey)
    }
  } catch (error) {
    if (attempt.isCurrent()) await clearClientSession()
    throw error
  }
}

export type LoginStartResult =
  | { kind: 'done' }
  | { kind: 'totp'; challengeToken: string }

const MANUAL_LOGIN_DEADLINE_MS = 5 * 60_000
interface PasswordCredentials { email: string; password: string }
interface PasswordStart extends PasswordCredentials {
  attempt: ReturnType<typeof beginManualUnlockAttempt>
  cleanup: Promise<void>
}

export function usePasswordLogin() {
  const pendingV2 = useRef<PendingV2Unlock | null>(null)
  const pendingTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)
  const activeAttempt = useRef<ReturnType<typeof beginManualUnlockAttempt> | null>(null)
  const [manualPending, setManualPending] = useState(false)

  const clearPendingV2 = useCallback(() => {
    if (pendingTimeout.current) clearTimeout(pendingTimeout.current)
    pendingTimeout.current = null
    if (!pendingV2.current) return
    releaseKey(pendingV2.current.masterKey)
    wipe(pendingV2.current.authCredential)
    pendingV2.current = null
  }, [])

  const finish = useCallback((attempt: ReturnType<typeof beginManualUnlockAttempt>) => {
    attempt.cancel()
    if (activeAttempt.current !== attempt) return
    activeAttempt.current = null
    clearPendingV2()
    setManualPending(false)
  }, [clearPendingV2])
  const cancel = useCallback(() => {
    if (activeAttempt.current) finish(activeAttempt.current)
  }, [finish])

  useEffect(() => {
    const unsubscribe = useAuthStore.subscribe((state, previous) => {
      if (state.isVaultLocked && state.cryptoSessionGeneration !== previous.cryptoSessionGeneration) cancel()
    })
    return () => { unsubscribe(); cancel() }
  }, [cancel])

  // The public mutation adapters acquire ownership synchronously on submission,
  // before TanStack schedules mutationFn or profile cleanup yields. TOTP keeps
  // this same owner between requests; an older completion cannot release it.
  const begin = (credentials: PasswordCredentials): PasswordStart => {
    cancel()
    const cleanup = duringManualLoginCleanup(clearClientSession)
    // An offline-paused mutation may await later; retain the original rejection
    // for it without producing an unhandled cleanup rejection in the meantime.
    void cleanup.catch(() => {})
    const guard = beginManualUnlockAttempt({ blockNewSharedUnlock: true })
    const deadline = Date.now() + MANUAL_LOGIN_DEADLINE_MS
    const attempt = {
      ...guard,
      isCurrent: () => guard.isCurrent() && Date.now() < deadline,
      assertCurrent: () => {
        if (!guard.isCurrent() || Date.now() >= deadline) {
          finish(attempt)
          throw new Error('Unlock attempt cancelled')
        }
      },
    }
    activeAttempt.current = attempt
    pendingTimeout.current = setTimeout(() => finish(attempt), MANUAL_LOGIN_DEADLINE_MS)
    setManualPending(true)
    return { ...credentials, attempt, cleanup }
  }

  const start = useMutation({
    mutationFn: async ({ email, password, attempt, cleanup }: PasswordStart): Promise<LoginStartResult> => {
      let issued: AuthResponse | undefined
      let installed = false
      let accountSecret: Uint8Array | null = null
      let identity: IdentityKdfOutputs | undefined
      let masterKeyOwned = true
      try {
        await cleanup
        attempt.assertCurrent()
        const bootstrap = await fetchLoginKdf(email)
        attempt.assertCurrent()
        assertCurrentIdentityProfile(bootstrap)
        accountSecret = await loadDeviceSecretKey(bootstrap.accountId)
        if (!accountSecret) throw new SecretKeyRequiredError(bootstrap.accountId)
        identity = await deriveAccountIdentity({ password, accountId: bootstrap.accountId, kdf: bootstrap, accountSecret })
        attempt.assertCurrent()
        const response = await passwordLogin({
          email,
          securityVersion: bootstrap.securityVersion,
          kdfProfileId: bootstrap.profileId,
          authCredential: encodeBase64Url(identity.authCredential),
        })
        if (!isTotpRequired(response)) issued = response
        attempt.assertCurrent()
        if (isTotpRequired(response)) {
          pendingV2.current = {
            masterKey: identity.masterKey,
            authCredential: new Uint8Array(identity.authCredential),
            challengeToken: response.challengeToken,
            bootstrap,
            attempt,
          }
          masterKeyOwned = false
          return { kind: 'totp', challengeToken: response.challengeToken }
        }
        await unlockWithMasterKey(response, identity.masterKey, identity.authCredential, attempt, bootstrap)
        masterKeyOwned = false
        installed = true
        return { kind: 'done' }
      } finally {
        if (accountSecret) wipe(accountSecret)
        if (identity) { wipe(identity.authCredential); if (masterKeyOwned) releaseKey(identity.masterKey) }
        if (pendingV2.current?.attempt !== attempt) finish(attempt)
        if (issued && !installed) await revokeUninstalledLoginSession(issued.accessToken)
      }
    },
  })

  const submitTotp = useMutation({
    mutationFn: async ({ challengeToken, code }: { challengeToken: string; code: string }): Promise<void> => {
      const pending = pendingV2.current
      if (!pending || pending.challengeToken !== challengeToken) throw new Error('Missing pending login state')
      pending.attempt.assertCurrent()
      const response = await totpLogin({ challengeToken, code: code.trim() })
      let installed = false
      try {
        if (pending !== pendingV2.current) throw new Error('Expired pending login state')
        pending.attempt.assertCurrent()
        if (!pending.masterKey) throw new Error('Expired pending login state')
        await unlockWithMasterKey(response, pending.masterKey, pending.authCredential, pending.attempt, pending.bootstrap)
        pending.masterKey = null
        installed = true
      } finally {
        finish(pending.attempt)
        if (!installed) await revokeUninstalledLoginSession(response.accessToken)
      }
    },
  })

  return {
    start: {
      ...start,
      mutate: (input: PasswordCredentials, options?: Parameters<typeof start.mutate>[1]) => start.mutate(begin(input), options),
      mutateAsync: (input: PasswordCredentials, options?: Parameters<typeof start.mutateAsync>[1]) => start.mutateAsync(begin(input), options),
    },
    submitTotp, cancel, isPending: manualPending,
  }
}
