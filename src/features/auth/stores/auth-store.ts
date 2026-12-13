import { publishBrowserSessionNotice } from '../session/browser-session-notice'
import { sharedUnlockExpiry } from '../shared-unlock/expiry-runtime'
import { env } from '../../../shared/lib/env'
import type { AuthResponse } from '../../../shared/api/types'
import type { SharedUnlockKeys } from '../../../shared/crypto/shared-unlock-keys'
import { IDLE_TIMEOUT_MS, sessionDeadline, unlockLimits, type SessionUnlockLimits } from '../lib/session-limits'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { parseJwtPayload } from '../../../shared/lib/jwt'
import { KEY_WRAPPER_SUITE, type MemberKeyAuthority, type SecretKeyHandle } from '@palladin/crypto'
import { releaseKey } from '../../../shared/crypto/key-lifetime'
import { isWaitlistDeveloperBenefitActive } from '../lib/waitlist-developer-benefit'

interface AuthState {
  sessionRevalidating: boolean
  accessToken: string | null
  sessionId: string | null
  userId: string | null
  isOnboarded: boolean
  /**
   * Whether the account's email is verified. OAuth accounts are always
   * verified; password accounts start unverified until they consume the
   * verification link. Feeds the hard email-verification gate's `beforeLoad`
   * fast path (see `_authenticated.tsx`) — a `false` here redirects to
   * `/verify-email`. Persisted so a reload has an immediate signal before the
   * server-authoritative account query resolves.
   */
  emailVerified: boolean
  /** Active waitlist Developer benefit window. Never persisted. */
  waitlistDeveloperBenefitStartedAt: string | null
  waitlistDeveloperBenefitEndsAt: string | null
  permissions: number

  /**
   * Vault lock state. True whenever we do not currently hold the in-memory
   * master key + private key. A fresh login always starts locked; onboarding
   * and unlock both flip this to false by calling `unlockVault`.
   */
  isVaultLocked: boolean
  /** Master Key as a core handle owned by this store; freed on lock, expiry and logout. Never persisted. */
  masterKey: SecretKeyHandle | null
  /** Member private key as a core handle owned by this store; freed with the Master Key. */
  privateKey: SecretKeyHandle | null
  /** Suite of `privateKey` as published by the authenticated account. Never persisted. */
  memberKeySuiteId: string | null
  /** Version of the Member key from authenticated account state; the authority for opening Member wrappers. */
  memberKeyVersion: number | null
  /** Non-secret cache namespace changed for every unlocked crypto session. */
  cryptoSessionGeneration: number
  unlockLimits: SessionUnlockLimits | null
  recordActivity: (at: number) => void

  setTokens: (data: AuthResponse & { permissions?: number }, restored?: boolean) => void
  /** Own Identity response + independently verified keys; one synchronous publication. */
  installSharedUnlock: (input: {
    expected: { userId: string | null; accessToken: string | null; sessionId: string | null; cryptoSessionGeneration: number }
    accountId: string
    session: AuthResponse
    keys: SharedUnlockKeys
    limits: SessionUnlockLimits
  }) => number
  markOnboarded: () => void
  /** Flip to verified after the user consumes their verification link. */
  markEmailVerified: () => void
  /** Apply an active verified waitlist benefit to this in-memory session. */
  setWaitlistDeveloperBenefit: (
    startedAt: string | null | undefined,
    endsAt: string | null | undefined,
  ) => void
  /**
   * Takes ownership of both handles; callers must not free them afterwards. `masterKey` is null
   * after a QR sign-in, which delivers only the Member private key.
   */
  unlockVault: (
    masterKey: SecretKeyHandle | null,
    privateKey: SecretKeyHandle,
    inheritedLimits?: SessionUnlockLimits,
    memberKeySuiteId?: string,
    memberKeyVersion?: number | null,
  ) => void
  lockVault: () => void
  /** Session timeout: wipes crypto keys AND the access token, so a walked-away tab holds neither. */
  expireSession: () => void
  logout: () => void
}

const initialState = {
  sessionRevalidating: false,
  accessToken: null,
  sessionId: null,
  userId: null,
  isOnboarded: false,
  emailVerified: false,
  waitlistDeveloperBenefitStartedAt: null,
  waitlistDeveloperBenefitEndsAt: null,
  permissions: 0,
  isVaultLocked: true,
  masterKey: null,
  privateKey: null,
  memberKeySuiteId: null,
  memberKeyVersion: null,
  cryptoSessionGeneration: 0,
  unlockLimits: null,
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      ...initialState,

      setTokens: (data, restored = false) => {
        const previousSession = get().sessionId
        set((state) => tokenState(state, data))
        if (!restored && previousSession !== data.sessionId && get().sessionId === data.sessionId) {
          publishBrowserSessionNotice('replace', data.sessionId)
        }
      },

      installSharedUnlock: ({ expected, accountId, session, keys, limits }) => {
        const previous = get()
        let owned: SharedUnlockKeys | null = null
        let installedGeneration: number | null = null
        try {
          set((state) => {
            // The captured receiver session is independent of the peer payload.
            // A new login, refresh, manual unlock, lock or logout wins this race.
            if (!state.isVaultLocked || state.masterKey || state.privateKey
              || state.cryptoSessionGeneration !== expected.cryptoSessionGeneration
              || state.userId !== expected.userId || state.accessToken !== expected.accessToken
              || state.sessionId !== expected.sessionId
              || (state.userId !== null && state.userId !== accountId)
              || session.userId !== accountId) throw new Error('Shared unlock installation cancelled')
            const inherited = unlockLimits(Date.now(), limits)
            const tokens = tokenState(state, session)
            owned = keys
            installedGeneration = state.cryptoSessionGeneration + 1
            // recoverSharedUnlockKeys binds the key to the Identity public key of the committed suite.
            return { ...tokens, ...owned, unlockLimits: inherited, isVaultLocked: false,
              cryptoSessionGeneration: installedGeneration }
          })
          const current = get()
          if (current.cryptoSessionGeneration !== installedGeneration || current.isVaultLocked) {
            throw new Error('Shared unlock installation cancelled')
          }
          publishBrowserSessionNotice('shared', session.sessionId)
          return installedGeneration!
        } catch (error) {
          if (owned) {
            const allocated = owned as SharedUnlockKeys
            releaseKey(allocated.masterKey)
            releaseKey(allocated.privateKey)
            const current = get()
            // Persistence or a synchronous subscriber can fail after set() has
            // published. Roll back only this new lineage; never undo logout or
            // overwrite another login/unlock. An intervening expiry stays expired.
            if (current.userId === session.userId && current.sessionId === session.sessionId
              && (current.cryptoSessionGeneration === installedGeneration || current.isVaultLocked)) {
              try {
                set({ ...previous, accessToken: current.accessToken === null ? null : previous.accessToken,
                  cryptoSessionGeneration: current.cryptoSessionGeneration + 1,
                  masterKey: null, privateKey: null, memberKeySuiteId: null, memberKeyVersion: null, unlockLimits: null, isVaultLocked: true })
              } catch { /* set updates memory before storage/subscriber errors; owned keys are already erased. */ }
            } else if (current.masterKey === allocated.masterKey || current.privateKey === allocated.privateKey) {
              // A reentrant observer may rotate tokens before throwing. Keep
              // that newer token state, but never leave our erased key copies
              // published as an unlocked crypto session.
              try { current.lockVault() } catch { /* memory is locked before notification/persistence */ }
            }
          }
          throw error
        }
      },

      markOnboarded: () => set({ isOnboarded: true }),

      markEmailVerified: () => set({ emailVerified: true }),

      setWaitlistDeveloperBenefit: (startedAt, endsAt) =>
        set(() => {
          const benefit = activeBenefitPeriod(startedAt, endsAt)
          return {
            waitlistDeveloperBenefitStartedAt: benefit.startedAt,
            waitlistDeveloperBenefitEndsAt: benefit.endsAt,
          }
        }),

      unlockVault: (masterKey, privateKey, inheritedLimits, memberKeySuiteId = KEY_WRAPPER_SUITE.active, memberKeyVersion = null) =>
        set((state) => {
          const limits = unlockLimits(Date.now(), inheritedLimits)
          if (state.masterKey !== masterKey) releaseKey(state.masterKey)
          if (state.privateKey !== privateKey) releaseKey(state.privateKey)
          return {
            unlockLimits: limits,
            masterKey,
            privateKey,
            memberKeySuiteId,
            memberKeyVersion,
            isVaultLocked: false,
            cryptoSessionGeneration: (state.cryptoSessionGeneration ?? 0) + 1,
          }
        }),

      recordActivity: (at) => set((state) => {
        const limits = state.unlockLimits
        const now = Date.now()
        if (!Number.isSafeInteger(at) || state.isVaultLocked || !limits || at > now || at < limits.unlockedAtMs
          || now >= sessionDeadline(limits)) return state
        return { unlockLimits: { ...limits, idleDeadlineMs: Math.min(
          Math.max(limits.idleDeadlineMs, at + IDLE_TIMEOUT_MS), limits.absoluteDeadlineMs, limits.offlineDeadlineMs,
        ) } }
      }),

      lockVault: () =>
        set((state) => {
          if (state.masterKey && state.userId) sharedUnlockExpiry.retire({ accountId: state.userId, apiUrl: env.apiUrl })
          releaseKey(state.masterKey)
          releaseKey(state.privateKey)
          return { masterKey: null, privateKey: null, memberKeySuiteId: null, memberKeyVersion: null, unlockLimits: null, isVaultLocked: true,
            cryptoSessionGeneration: state.cryptoSessionGeneration + 1 }
        }),

      expireSession: () =>
        set((state) => {
          releaseKey(state.masterKey)
          releaseKey(state.privateKey)
          return { masterKey: null, privateKey: null, memberKeySuiteId: null, memberKeyVersion: null, unlockLimits: null, isVaultLocked: true, accessToken: null,
            cryptoSessionGeneration: state.cryptoSessionGeneration + 1 }
        }),

      logout: () => set((state) => {
        releaseKey(state.masterKey)
        releaseKey(state.privateKey)
        return {
          ...initialState,
          cryptoSessionGeneration: (state.cryptoSessionGeneration ?? 0) + 1,
        }
      }),
    }),
    {
      name: 'palladin-auth',
      merge: (persisted, current) => {
        const saved = typeof persisted === 'object' && persisted !== null ? persisted as Partial<AuthState> : {}
        return {
          ...current,
          userId: typeof saved.userId === 'string' ? saved.userId : null,
          isOnboarded: saved.isOnboarded === true,
          emailVerified: saved.emailVerified === true,
          permissions: typeof saved.permissions === 'number' ? saved.permissions : 0,
        }
      },
      // Only non-secret presentation hints persist; session authority stays in memory.
      partialize: (state) => ({
        userId: state.userId,
        isOnboarded: state.isOnboarded,
        emailVerified: state.emailVerified,
        permissions: state.permissions,
      }),
    },
  ),
)

function activeBenefitPeriod(
  startedAt: string | null | undefined,
  endsAt: string | null | undefined,
): { startedAt: string | null; endsAt: string | null } {
  if (typeof startedAt !== 'string' || typeof endsAt !== 'string') {
    return { startedAt: null, endsAt: null }
  }

  if (!isWaitlistDeveloperBenefitActive(startedAt, endsAt)) {
    return { startedAt: null, endsAt: null }
  }

  return { startedAt, endsAt }
}

/**
 * The Member key authority for a captured session key handle: the suite and version the
 * authenticated account publishes for it. Throws when the vault locked or the key changed since.
 */
export function memberKeyFor(privateKey: SecretKeyHandle): MemberKeyAuthority {
  const state = useAuthStore.getState()
  if (!state.privateKey || state.privateKey !== privateKey) throw new Error('Vault was locked')
  if (state.memberKeyVersion === null) throw new Error('Member key version is unknown')
  return { privateKey, keySuiteId: state.memberKeySuiteId ?? KEY_WRAPPER_SUITE.active, keyVersion: state.memberKeyVersion }
}

/**
 * Aborts once the unlocked session that owns `privateKey` ends (lock, expiry, logout or a replacing
 * unlock), so work it started cannot publish after that boundary. The caller releases the subscription.
 */
export function unlockSessionSignal(privateKey: SecretKeyHandle): { signal: AbortSignal; release: () => void } {
  const controller = new AbortController()
  const abortWhenEnded = (state: AuthState) => {
    if (state.privateKey !== privateKey) controller.abort(new Error('Vault was locked'))
  }
  abortWhenEnded(useAuthStore.getState())
  const release = useAuthStore.subscribe(abortWhenEnded)
  return { signal: controller.signal, release }
}

export function getIsAuthenticated() {
  // Memory state is populated only by a successful browser-session bootstrap.
  const { accessToken, sessionId } = useAuthStore.getState()
  return accessToken !== null || sessionId !== null
}

function tokenState(state: AuthState, data: AuthResponse & { permissions?: number }) {
  const jwtPayload = parseJwtPayload(data.accessToken)
  const rawPerm = jwtPayload['permissions']
  const permissions =
    typeof rawPerm === 'number'
      ? rawPerm
      : typeof rawPerm === 'string'
        ? parseInt(rawPerm, 10)
        : (data.permissions ?? 0)

  // Prefer the JWT `email_verified` claim; fall back to the response
  // body. Like isOnboarded, this never regresses true→false: a stale
  // refresh claim must not resurrect the banner for a verified user.
  const claimVerified = jwtPayload['email_verified']
  const emailVerified =
    (state.userId === data.userId && state.emailVerified) ||
    claimVerified === true ||
    data.emailVerified === true

  const sameUser = state.userId === data.userId
  const responseOmittedBenefit =
    data.waitlistDeveloperBenefitStartedAt === undefined &&
    data.waitlistDeveloperBenefitEndsAt === undefined
  const benefit = responseOmittedBenefit && sameUser
    ? {
        startedAt: state.waitlistDeveloperBenefitStartedAt,
        endsAt: state.waitlistDeveloperBenefitEndsAt,
      }
    : activeBenefitPeriod(
        data.waitlistDeveloperBenefitStartedAt,
        data.waitlistDeveloperBenefitEndsAt,
      )

  return {
    accessToken: data.accessToken,
    sessionId: data.sessionId,
    userId: data.userId,
    // Never regress isOnboarded from true to false. The JWT claim can
    // return false during a token refresh (backend omission or stale
    // claim), which would break the lock-redirect logic and cause the
    // wizard to appear for already-onboarded users.
    isOnboarded: (sameUser && state.isOnboarded) || data.isOnboarded,
    emailVerified,
    waitlistDeveloperBenefitStartedAt: benefit.startedAt,
    waitlistDeveloperBenefitEndsAt: benefit.endsAt,
    permissions,
    // isVaultLocked is intentionally NOT set here — see lockVault().
  }
}
