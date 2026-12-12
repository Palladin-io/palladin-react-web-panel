import { KEY_WRAPPER_SUITE, type SecretKeyHandle } from '@palladin/crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore } from './auth-store'
import { holdsMasterKey, masterKeyHandle, memberKeyPair } from '../../../test/test-keys'

const now = 1800000000000
const prior = { accessToken: 'old-own-access', sessionId: 'old-own-refresh', userId: 'account-a', isOnboarded: true }
const received = { ...prior, accessToken: 'new-own-access', sessionId: 'new-own-refresh' }
const limits = { unlockedAtMs: now - 100000, idleDeadlineMs: now + 20000,
  absoluteDeadlineMs: now + 40000, offlineDeadlineMs: now + 30000 }
// Fresh Member key handles per test; pending() takes one, so a freed handle is never reused.
let memberKeys: SecretKeyHandle[] = []
const pending = () => ({
  expected: { ...useAuthStore.getState() }, accountId: prior.userId, session: received,
  keys: { masterKey: masterKeyHandle(new Uint8Array(32).fill(11)), privateKey: memberKeys.pop()!,
    memberKeySuiteId: KEY_WRAPPER_SUITE.active, memberKeyVersion: 2 }, limits,
})

beforeEach(async () => {
  memberKeys = await Promise.all(Array.from({ length: 4 }, async () => (await memberKeyPair()).privateKey))
  vi.useFakeTimers()
  vi.setSystemTime(now)
  useAuthStore.getState().logout()
  useAuthStore.getState().setTokens(prior)
})
afterEach(() => { vi.restoreAllMocks(); useAuthStore.getState().logout(); vi.useRealTimers() })

describe('own shared-unlock session publication', () => {
  it('publishes the received key handles and own tokens together, preserving original age and deadlines', () => {
    const input = pending()
    const observed: boolean[] = []
    const unsubscribe = useAuthStore.subscribe(state => {
      if (state.sessionId === received.sessionId) observed.push(!state.isVaultLocked && holdsMasterKey(state.masterKey, new Uint8Array(32).fill(11)) && state.privateKey === input.keys.privateKey)
    })
    try {
      const generation = useAuthStore.getState().installSharedUnlock(input)
      expect(observed).toEqual([true])
      expect(useAuthStore.getState()).toMatchObject({ ...received, isVaultLocked: false, unlockLimits: limits, cryptoSessionGeneration: generation })
      expect(useAuthStore.getState().masterKey).toBe(input.keys.masterKey)
      expect(useAuthStore.getState().privateKey).toBe(input.keys.privateKey)
      expect(Object.keys(JSON.parse(localStorage.getItem('palladin-auth')!).state).sort()).toEqual(
        ['emailVerified', 'isOnboarded', 'permissions', 'userId'])
      expect(JSON.parse(localStorage.getItem('palladin-auth')!).state).not.toHaveProperty('sessionId')
    } finally { unsubscribe() }
  })

  it('can log in an anonymous receiver, without inheriting prior account presentation', () => {
    useAuthStore.getState().logout()
    const input = pending()
    input.session = { ...received, isOnboarded: false }
    useAuthStore.getState().installSharedUnlock(input)
    expect(useAuthStore.getState()).toMatchObject({ userId: prior.userId, isOnboarded: false, isVaultLocked: false })
  })

  for (const change of ['lock', 'expire', 'logout', 'account', 'refresh', 'unlock'] as const) {
    it(`rejects a late installation after ${change}, preserving the newer state`, () => {
      const input = pending()
      const store = useAuthStore.getState()
      if (change === 'lock') store.lockVault()
      if (change === 'expire') store.expireSession()
      if (change === 'logout') store.logout()
      if (change === 'account') store.setTokens({ ...prior, userId: 'account-b' })
      if (change === 'refresh') store.setTokens({ ...prior, sessionId: 'rotated-own-refresh' })
      if (change === 'unlock') store.unlockVault(masterKeyHandle(new Uint8Array(32).fill(3)), memberKeys.pop()!)
      const current = useAuthStore.getState()
      expect(() => current.installSharedUnlock(input)).toThrow('cancelled')
      expect(useAuthStore.getState()).toBe(current)
    })
  }

  for (const field of ['idleDeadlineMs', 'absoluteDeadlineMs', 'offlineDeadlineMs'] as const) {
    it(`does not expose newly minted tokens or keys at the exact ${field}`, () => {
      const input = pending()
      input.limits = { ...limits, [field]: now }
      const current = useAuthStore.getState()
      expect(() => current.installSharedUnlock(input)).toThrow('expired')
      expect(useAuthStore.getState()).toBe(current)
    })
  }

  it('rejects a different selected account and a commit for a different account', () => {
    for (const variant of ['selected', 'commit']) {
      const input = pending()
      if (variant === 'selected') input.accountId = 'account-b'
      else input.session = { ...received, userId: 'account-b' }
      expect(() => useAuthStore.getState().installSharedUnlock(input)).toThrow('cancelled')
      expect(useAuthStore.getState()).toMatchObject({ ...prior, isVaultLocked: true, masterKey: null })
    }
  })

  it('does not renew or wipe the live keys on a duplicate installation', () => {
    const input = pending()
    useAuthStore.getState().installSharedUnlock(input)
    const current = useAuthStore.getState()
    expect(() => current.installSharedUnlock({ ...input, keys: { masterKey: current.masterKey!, privateKey: current.privateKey! } })).toThrow('cancelled')
    expect(useAuthStore.getState()).toBe(current)
    expect(holdsMasterKey(current.masterKey, new Uint8Array(32).fill(11))).toBe(true)
  })

  it('wipes published copies and restores the previous own locked session if persistence fails', () => {
    const input = pending()
    let exposedKey: SecretKeyHandle | null = null
    const unsubscribe = useAuthStore.subscribe(state => { if (state.masterKey) exposedKey = state.masterKey })
    const realSet = localStorage.setItem
    const writes = vi.spyOn(localStorage, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (key === 'palladin-auth' && useAuthStore.getState().sessionId === received.sessionId) throw new Error('storage unavailable')
      return realSet.call(this, key, value)
    })
    try {
      expect(() => useAuthStore.getState().installSharedUnlock(input)).toThrow('storage unavailable')
      expect(() => exposedKey!.kind).toThrow()
      expect(useAuthStore.getState()).toMatchObject({ ...prior, isVaultLocked: true, masterKey: null, privateKey: null, unlockLimits: null })
      expect(JSON.parse(localStorage.getItem('palladin-auth')!).state).not.toHaveProperty('sessionId')
      expect(writes).toHaveBeenCalledTimes(2)
    } finally { unsubscribe() }
  })

  it('erases installed keys and restores the prior session when a subscriber throws', () => {
    let exposedKey: SecretKeyHandle | null = null
    const unsubscribe = useAuthStore.subscribe(state => {
      if (!state.masterKey) return
      exposedKey = state.masterKey
      throw new Error('observer failed')
    })
    try {
      expect(() => useAuthStore.getState().installSharedUnlock(pending())).toThrow('observer failed')
      expect(() => exposedKey!.kind).toThrow()
      expect(useAuthStore.getState()).toMatchObject({ ...prior, masterKey: null, privateKey: null, isVaultLocked: true })
    } finally { unsubscribe() }
  })

  it('locks its owned crypto state if a throwing observer has already replaced tokens', () => {
    let exposedKey: SecretKeyHandle | null = null
    let reacted = false
    const unsubscribe = useAuthStore.subscribe(state => {
      if (reacted || state.sessionId !== received.sessionId || !state.masterKey) return
      reacted = true
      exposedKey = state.masterKey
      state.setTokens({ ...received, sessionId: 'rotated-during-notification' })
      throw new Error('observer failed after rotation')
    })
    try {
      expect(() => useAuthStore.getState().installSharedUnlock(pending())).toThrow('observer failed after rotation')
      expect(() => exposedKey!.kind).toThrow()
      expect(useAuthStore.getState()).toMatchObject({ sessionId: 'rotated-during-notification',
        masterKey: null, privateKey: null, unlockLimits: null, isVaultLocked: true })
    } finally { unsubscribe() }
  })

  for (const action of ['lockVault', 'expireSession', 'logout', 'other-login'] as const) {
    it(`respects ${action} from a synchronous session observer`, () => {
      const input = pending()
      let reacted = false
      let exposedKey: SecretKeyHandle | null = null
      const unsubscribe = useAuthStore.subscribe(state => {
        if (reacted || state.sessionId !== received.sessionId) return
        reacted = true; exposedKey = state.masterKey
        if (action === 'other-login') {
          state.logout()
          useAuthStore.getState().setTokens({ ...prior, userId: 'account-b', sessionId: 'other-own-refresh' })
        } else state[action]()
      })
      try {
        expect(() => useAuthStore.getState().installSharedUnlock(input)).toThrow('cancelled')
        expect(() => exposedKey!.kind).toThrow()
        const current = useAuthStore.getState()
        expect(current).toMatchObject({ isVaultLocked: true, masterKey: null, privateKey: null })
        expect(current.sessionId).toBe(action === 'logout' ? null : action === 'other-login' ? 'other-own-refresh' : prior.sessionId)
        if (action === 'expireSession') expect(current.accessToken).toBeNull()
      } finally { unsubscribe() }
    })
  }
})
