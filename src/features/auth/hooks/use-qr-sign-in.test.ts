import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  computeQrSignInSas, generateRecipientKeyPairHandle, parseQrSignInQr, sealQrSignInEnvelope, type QrSignInKeyPair,
  type QrSignInMaterial, type QrSignInQr, encodeBase64Url,
} from '@palladin/crypto'
import type { AccountResponse } from '../../../shared/api/account-api'
import { AuthRateLimitError } from '../api/auth-api'
import { useAuthStore } from '../stores/auth-store'
import { useQrSignIn } from './use-qr-sign-in'

const api = vi.hoisted(() => ({ start: vi.fn(), claim: vi.fn(), revoke: vi.fn(), getAccount: vi.fn() }))
const store = vi.hoisted(() => ({ calls: [] as Array<{ accountId: string; secret: Uint8Array }> }))
const clear = vi.hoisted(() => vi.fn())
const tracked = vi.hoisted(() => ({ keyPairs: [] as QrSignInKeyPair[], materials: [] as QrSignInMaterial[] }))

vi.mock('../api/auth-api', async (importOriginal) => ({
  ...await importOriginal<typeof import('../api/auth-api')>(),
  startQrSignIn: api.start,
  claimQrSignIn: api.claim,
  revokeUninstalledLoginSession: api.revoke,
}))
vi.mock('../../../shared/api/account-api', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../shared/api/account-api')>(),
  getAccount: api.getAccount,
}))
vi.mock('../../../shared/crypto/secret-key', () => ({
  storeDeviceSecretKey: async (accountId: string, secret: Uint8Array) => { store.calls.push({ accountId, secret: secret.slice() }) },
}))
vi.mock('../session/client-session', async (importOriginal) => ({
  ...await importOriginal<typeof import('../session/client-session')>(),
  clearClientSession: clear,
}))
vi.mock('../../../shared/crypto/qr-sign-in', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../shared/crypto/qr-sign-in')>()
  return {
    ...actual,
    createQrSignInKeyPair: async () => {
      const keyPair = await actual.createQrSignInKeyPair()
      tracked.keyPairs.push(keyPair)
      return keyPair
    },
    openQrSignInMaterial: async (...args: Parameters<typeof actual.openQrSignInMaterial>) => {
      const material = await actual.openQrSignInMaterial(...args)
      tracked.materials.push(material)
      return material
    },
  }
})

const accountId = '00112233-4455-6677-8899-aabbccddeeff'
const otherAccountId = '00112233-4455-6677-8899-aabbccddeef0'
const signInId = 'UVFRUVFRUVFRUVFRUVFRUQ'
const challenge = 'UlJSUlJSUlJSUlJSUlJSUlJSUlJSUlJSUlJSUlJSUlI'
const secret = new Uint8Array(32).fill(7)

function token(sub: string, label: string): string {
  const payload = btoa(JSON.stringify({ sub, email_verified: true })).replace(/=+$/, '')
  return `e30.${payload}.${label}`
}

function session(userId = accountId) {
  return { accessToken: token(userId, 'new'), sessionId: 'session-new', userId, isOnboarded: true, emailVerified: true }
}

let relayedKey = ''
let memberKey: Awaited<ReturnType<typeof generateRecipientKeyPairHandle>>

async function phoneApproves(scanned: QrSignInQr, phoneAccountId = accountId) {
  const recipientPublicKey = Uint8Array.from(atob(relayedKey.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
  return sealQrSignInEnvelope(
    { accountId: phoneAccountId, scanned, served: { challenge, recipientPublicKey }, sasConfirmed: true },
    { memberPrivateKey: memberKey.privateKey, memberKeyVersion: 3, memberKeySuiteId: 'palladin-xwing-v1', accountSecret: secret },
  )
}

function account(overrides: Partial<AccountResponse> = {}): AccountResponse {
  return {
    userId: accountId, email: 'user@example.test', displayName: 'User', avatarUrl: null, isOnboarded: true,
    memberPublicKey: encodeBase64Url(memberKey.publicKey), memberKeyVersion: 3, memberPublicKeySuiteId: 'palladin-xwing-v1',
    ...overrides,
  }
}

async function waitForQr(result: { current: ReturnType<typeof useQrSignIn> }): Promise<QrSignInQr> {
  await vi.waitFor(() => expect(result.current.state.step).toBe('waiting'))
  const state = result.current.state
  if (state.step !== 'waiting') throw new Error('not waiting')
  return parseQrSignInQr(state.qr)
}

async function poll() {
  await act(() => vi.advanceTimersByTimeAsync(2_100))
}

const zeroed = (bytes: Uint8Array) => bytes.every(byte => byte === 0)

describe('useQrSignIn', () => {
  beforeEach(async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    useAuthStore.getState().logout()
    memberKey = await generateRecipientKeyPairHandle()
    tracked.keyPairs.length = 0
    tracked.materials.length = 0
    store.calls.length = 0
    clear.mockImplementation(async () => { useAuthStore.getState().logout() })
    api.start.mockImplementation(async (recipientPublicKey: string) => {
      relayedKey = recipientPublicKey
      return { signInId, challenge, pollToken: 'poll', expiresAt: new Date(Date.now() + 300_000).toISOString() }
    })
    api.claim.mockResolvedValue({ state: 'pending' })
    api.revoke.mockResolvedValue(undefined)
    api.getAccount.mockImplementation(async () => account())
  })
  afterEach(() => { vi.useRealTimers(); vi.clearAllMocks() })

  it('shows the QR, compares the SAS of the bound account, then signs in with the phone-approved keys', async () => {
    const onSignedIn = vi.fn()
    const { result } = renderHook(() => useQrSignIn(onSignedIn))
    const scanned = await waitForQr(result)
    expect(scanned).toMatchObject({ signInId, challenge })

    api.claim.mockResolvedValueOnce({ state: 'bound', accountId })
    await poll()
    expect(result.current.state).toEqual({ step: 'compare', sas: computeQrSignInSas({ ...scanned, accountId }) })

    const envelope = await phoneApproves(scanned)
    api.claim.mockResolvedValueOnce({ state: 'approved', accountId, ...envelope, session: session() })
    await poll()
    await vi.waitFor(() => expect(onSignedIn).toHaveBeenCalledOnce())

    const auth = useAuthStore.getState()
    expect(auth.isVaultLocked).toBe(false)
    expect(auth.accessToken).toBe(session().accessToken)
    expect(auth.masterKey).toBeNull()
    expect(auth.privateKey!.matches(memberKey.privateKey)).toBe(true)
    expect(auth.memberKeySuiteId).toBe('palladin-xwing-v1')
    expect(store.calls).toEqual([{ accountId, secret }])
    expect(api.claim).toHaveBeenCalledWith(signInId, 'poll')
    expect(api.revoke).not.toHaveBeenCalled()
    expect(zeroed(tracked.keyPairs[0].privateKey)).toBe(true)
    // The opened Member key handle is the one the store now owns; the Secret Key buffer is wiped.
    expect(tracked.materials[0].memberPrivateKey).toBe(auth.privateKey)
    expect(zeroed(tracked.materials[0].accountSecret)).toBe(true)
  })

  it('expires locally after the request lifetime and stops polling', async () => {
    const { result } = renderHook(() => useQrSignIn(vi.fn()))
    await waitForQr(result)
    await act(() => vi.advanceTimersByTimeAsync(302_000))
    expect(result.current.state.step).toBe('expired')
    const calls = api.claim.mock.calls.length
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(api.claim).toHaveBeenCalledTimes(calls)
    expect(zeroed(tracked.keyPairs[0].privateKey)).toBe(true)
  })

  it.each([
    [{ state: 'ended', reason: 'rejected' }, 'rejected'],
    [{ state: 'ended', reason: 'expired' }, 'expired'],
    [{ state: 'ended', reason: 'consumed' }, 'failed'],
    [{ state: 'unknown' }, 'failed'],
  ])('maps the claim %j to %s', async (claim, step) => {
    const { result } = renderHook(() => useQrSignIn(vi.fn()))
    await waitForQr(result)
    api.claim.mockResolvedValueOnce(claim)
    await poll()
    expect(result.current.state.step).toBe(step)
    expect(zeroed(tracked.keyPairs[0].privateKey)).toBe(true)
  })

  it('fails on a network error', async () => {
    const { result } = renderHook(() => useQrSignIn(vi.fn()))
    await waitForQr(result)
    api.claim.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await poll()
    expect(result.current.state.step).toBe('failed')
  })

  it('backs off on 429 without ending the sign-in', async () => {
    const { result } = renderHook(() => useQrSignIn(vi.fn()))
    await waitForQr(result)
    api.claim.mockRejectedValueOnce(new AuthRateLimitError(10))
    await poll()
    const calls = api.claim.mock.calls.length
    await act(() => vi.advanceTimersByTimeAsync(6_000))
    expect(api.claim).toHaveBeenCalledTimes(calls)
    expect(result.current.state.step).toBe('waiting')
    await act(() => vi.advanceTimersByTimeAsync(6_000))
    expect(api.claim.mock.calls.length).toBeGreaterThan(calls)
  })

  it('refuses an approval for an account other than the bound one and revokes its session', async () => {
    const onSignedIn = vi.fn()
    const { result } = renderHook(() => useQrSignIn(onSignedIn))
    const scanned = await waitForQr(result)
    api.claim.mockResolvedValueOnce({ state: 'bound', accountId })
    await poll()
    const envelope = await phoneApproves(scanned, otherAccountId)
    const issued = session(otherAccountId)
    api.claim.mockResolvedValueOnce({ state: 'approved', accountId: otherAccountId, ...envelope, session: issued })
    await poll()
    await vi.waitFor(() => expect(result.current.state.step).toBe('failed'))
    expect(api.revoke).toHaveBeenCalledWith(issued.accessToken)
    expect(useAuthStore.getState().accessToken).toBeNull()
    expect(useAuthStore.getState().privateKey).toBeNull()
    expect(store.calls).toEqual([])
    expect(onSignedIn).not.toHaveBeenCalled()
  })

  it('revokes the issued session when the approved claim carries a field outside the contract', async () => {
    const onSignedIn = vi.fn()
    const { result } = renderHook(() => useQrSignIn(onSignedIn))
    const scanned = await waitForQr(result)
    api.claim.mockResolvedValueOnce({ state: 'bound', accountId })
    await poll()
    api.claim.mockResolvedValueOnce({ state: 'approved', accountId, ...await phoneApproves(scanned), algorithm: 'other', session: session() })
    await poll()
    await vi.waitFor(() => expect(result.current.state.step).toBe('failed'))
    expect(api.revoke).toHaveBeenCalledWith(session().accessToken)
    expect(tracked.materials).toEqual([])
    expect(useAuthStore.getState().accessToken).toBeNull()
    expect(store.calls).toEqual([])
    expect(onSignedIn).not.toHaveBeenCalled()
    expect(zeroed(tracked.keyPairs[0].privateKey)).toBe(true)
  })

  it('logs out and fails when the opened key is not the account member key', async () => {
    const onSignedIn = vi.fn()
    api.getAccount.mockImplementation(async () => account({ memberKeyVersion: 4 }))
    const { result } = renderHook(() => useQrSignIn(onSignedIn))
    const scanned = await waitForQr(result)
    api.claim.mockResolvedValueOnce({ state: 'bound', accountId })
    await poll()
    api.claim.mockResolvedValueOnce({ state: 'approved', accountId, ...await phoneApproves(scanned), session: session() })
    await poll()
    await vi.waitFor(() => expect(result.current.state.step).toBe('failed'))
    expect(clear).toHaveBeenCalled()
    expect(api.revoke).toHaveBeenCalledWith(session().accessToken)
    expect(useAuthStore.getState().accessToken).toBeNull()
    expect(useAuthStore.getState().privateKey).toBeNull()
    expect(store.calls).toEqual([])
    expect(onSignedIn).not.toHaveBeenCalled()
    // The core compares the opened key with the account before releasing any material.
    expect(tracked.materials).toEqual([])
  })

  it('clears its own installed session when cancelled while the account is read', async () => {
    const { result, unmount } = renderHook(() => useQrSignIn(vi.fn()))
    const scanned = await waitForQr(result)
    api.claim.mockResolvedValueOnce({ state: 'bound', accountId })
    await poll()
    let releaseAccount!: () => void
    api.getAccount.mockImplementationOnce(() => new Promise<AccountResponse>((resolve) => { releaseAccount = () => resolve(account()) }))
    api.claim.mockResolvedValueOnce({ state: 'approved', accountId, ...await phoneApproves(scanned), session: session() })
    await poll()
    await vi.waitFor(() => expect(useAuthStore.getState().sessionId).toBe('session-new'))
    unmount()
    releaseAccount()
    await vi.waitFor(() => expect(api.revoke).toHaveBeenCalledWith(session().accessToken))
    expect(clear).toHaveBeenCalled()
    expect(useAuthStore.getState().accessToken).toBeNull()
    expect(useAuthStore.getState().sessionId).toBeNull()
  })

  it('stops polling on unmount and on cancel', async () => {
    const mounted = renderHook(() => useQrSignIn(vi.fn()))
    await waitForQr(mounted.result)
    mounted.unmount()
    const afterUnmount = api.claim.mock.calls.length
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(api.claim).toHaveBeenCalledTimes(afterUnmount)
    expect(zeroed(tracked.keyPairs[0].privateKey)).toBe(true)

    const { result } = renderHook(() => useQrSignIn(vi.fn()))
    await waitForQr(result)
    act(() => result.current.cancel())
    const afterCancel = api.claim.mock.calls.length
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(api.claim).toHaveBeenCalledTimes(afterCancel)
    expect(zeroed(tracked.keyPairs[1].privateKey)).toBe(true)
  })

  it('unlocks a locked session of the bound account and revokes the replaced session', async () => {
    const previous = { ...session(), accessToken: token(accountId, 'old'), sessionId: 'session-old' }
    useAuthStore.getState().setTokens(previous)
    const onSignedIn = vi.fn()
    const { result } = renderHook(() => useQrSignIn(onSignedIn))
    const scanned = await waitForQr(result)
    expect(clear).not.toHaveBeenCalled()
    api.claim.mockResolvedValueOnce({ state: 'bound', accountId })
    await poll()
    api.claim.mockResolvedValueOnce({ state: 'approved', accountId, ...await phoneApproves(scanned), session: session() })
    await poll()
    await vi.waitFor(() => expect(onSignedIn).toHaveBeenCalledOnce())
    expect(useAuthStore.getState().sessionId).toBe('session-new')
    expect(useAuthStore.getState().isVaultLocked).toBe(false)
    expect(api.revoke).toHaveBeenCalledWith(previous.accessToken)
  })

  it('does not unlock a locked session with a phone of another account', async () => {
    useAuthStore.getState().setTokens({ ...session(otherAccountId), sessionId: 'session-old' })
    const { result } = renderHook(() => useQrSignIn(vi.fn()))
    await waitForQr(result)
    api.claim.mockResolvedValueOnce({ state: 'bound', accountId })
    await poll()
    expect(result.current.state.step).toBe('failed')
    expect(useAuthStore.getState().userId).toBe(otherAccountId)
  })
})
