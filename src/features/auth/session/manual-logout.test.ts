import 'fake-indexeddb/auto'
import { createElement, type ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { env } from '../../../shared/lib/env'
import { useAuthStore } from '../stores/auth-store'
import { sharedUnlockLinks } from '../shared-unlock/link-runtime'
import { clearClientSession, logoutAndReload } from './client-session'
import { testKey, isFreed } from '../../../test/test-keys'
import { forgetDeviceSecretKey, loadDeviceSecretKey, storeDeviceSecretKey } from '../../../shared/crypto/secret-key'
import { useRemoveAccountFromBrowser } from '../hooks/use-secret-key'

vi.mock('../../../shared/lib/env', async importOriginal => ({
  ...await importOriginal<typeof import('../../../shared/lib/env')>(),
  env: { apiUrl: 'https://api.test', sharedUnlockExtensionId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
}))

const originalLocation = window.location
const originalLocks = navigator.locks
const accountId = '11111111-1111-4111-8111-111111111111'
const scope = { accountId, apiUrl: env.apiUrl, webOrigin: originalLocation.origin, extensionId: env.sharedUnlockExtensionId }
const linkId = '22222222-2222-4222-8222-222222222222'
let replace: ReturnType<typeof vi.fn>

beforeEach(async () => {
  vi.stubGlobal('fetch', vi.fn(async request => {
    if (request instanceof Request && request.url.endsWith('/api/browser/auth/logout')) return new Response(null, { status: 204 })
    throw new Error('offline synthetic transport')
  }))
  localStorage.clear()
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    request: async (_name: string, action: () => Promise<unknown>) => action(),
  } })
  replace = vi.fn()
  Object.defineProperty(window, 'location', { configurable: true, value: { origin: originalLocation.origin, replace } })
  useAuthStore.getState().setTokens({ accessToken: 'own-access', sessionId: 'own-refresh', userId: accountId, isOnboarded: true })
  useAuthStore.getState().unlockVault(testKey(1), testKey(3))
  await sharedUnlockLinks.adopt(scope, linkId)
})
afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  await sharedUnlockLinks.repair(scope)
  await forgetDeviceSecretKey(accountId)
  useAuthStore.getState().logout()
  Object.defineProperty(window, 'location', { configurable: true, value: originalLocation })
  Object.defineProperty(navigator, 'locks', { configurable: true, value: originalLocks })
})

describe('actual manual Web logout with a saved link', () => {
  it('persists a pending shared logout before reload while wiping keys immediately', async () => {
    const keys = useAuthStore.getState().masterKey!
    const logout = logoutAndReload()
    expect(isFreed(keys)).toBe(true)
    expect(useAuthStore.getState().userId).toBeNull()
    await logout
    expect((await sharedUnlockLinks.read(scope))!.pending).toMatchObject([{ action: 'logout' }])
    expect(replace).toHaveBeenCalledWith('/login')
  })
  it('does not convert generic auth failure cleanup into a shared logout', async () => {
    await clearClientSession()
    expect((await sharedUnlockLinks.read(scope))!.pending).toEqual([])
  })
  it('still wipes auth and saves closing when secondary cleanup throws synchronously', async () => {
    await logoutAndReload('/login', () => { throw new Error('secondary') })
    expect(useAuthStore.getState().masterKey).toBeNull()
    expect(useAuthStore.getState().userId).toBeNull()
    expect((await sharedUnlockLinks.read(scope))!.pending).toMatchObject([{ action: 'logout' }])
    expect(replace).toHaveBeenCalledWith('/login')
  })
  it('keeps local auth erased and does not reload when the closing record cannot be saved', async () => {
    const setItem = localStorage.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key.startsWith('palladin.shared-unlock.link.v1:')) throw new Error('disk')
      setItem(key, value)
    })
    await expect(logoutAndReload()).rejects.toThrow('disk')
    expect(useAuthStore.getState().userId).toBeNull()
    expect(useAuthStore.getState().masterKey).toBeNull()
    expect(replace).not.toHaveBeenCalled()
    await expect(sharedUnlockLinks.read(scope)).rejects.toThrow()
  })
})


it('delivers the actual manual Web logout with its captured own session before reload', async () => {
  const link = { linkId, revision: 7, epoch: 3, state: 'active', lastInvalidationSequence: 0, lastLogoutSequence: 0 }
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(JSON.stringify({ sharedUnlockEnabled: true, revision: 4 })))
    .mockResolvedValueOnce(new Response(JSON.stringify(link)))
    .mockResolvedValueOnce(new Response(JSON.stringify({ ...link, revision: 8, epoch: 4, state: 'locked', lastInvalidationSequence: 9, lastLogoutSequence: 9 })))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', fetcher)
  await logoutAndReload()
  expect(fetcher.mock.calls[2][0]).toBe(`${env.apiUrl}/api/account/shared-unlock/links/${linkId}/logout`)
  expect(fetcher.mock.calls[2][1]).toMatchObject({ headers: { authorization: 'Bearer own-access' }, credentials: 'omit', redirect: 'error' })
  expect(JSON.parse(String(fetcher.mock.calls[2][1]?.body))).toEqual({ expectedRevision: 7, expectedPreferenceRevision: 4 })
  expect((await sharedUnlockLinks.read(scope))!.pending).toEqual([])
  expect(useAuthStore.getState().userId).toBeNull(); expect(replace).toHaveBeenCalledWith('/login')
})


it('does not reload over a newer login while old shared logout delivery is pending', async () => {
  let finish!: () => void
  const old = logoutAndReload('/login', () => new Promise<void>(resolve => { finish = resolve }))
  useAuthStore.getState().setTokens({ userId: '33333333-3333-4333-8333-333333333333', accessToken: 'new-own-access', sessionId: 'new-own-refresh', isOnboarded: true })
  finish(); await old
  expect(replace).not.toHaveBeenCalled()
  expect(useAuthStore.getState().userId).toBe('33333333-3333-4333-8333-333333333333')
})

it('revokes the browser cookie session even without an extension link', async () => {
  await sharedUnlockLinks.repair(scope)
  let sent: unknown
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async request => {
    if (request instanceof Request) sent = await request.clone().json()
    return new Response(null, { status: 204 })
  })
  vi.stubGlobal('fetch', fetcher)
  await logoutAndReload()
  const request = fetcher.mock.calls.map(([request]) => request).find(request => request instanceof Request && request.url.endsWith('/api/browser/auth/logout')) as Request | undefined
  expect(request).toBeDefined()
  expect(request!.credentials).toBe('include')
  expect(sent).toEqual({ expectedSessionId: 'own-refresh' })
})

describe('Secret Key on sign-out', () => {
  const secretKey = new Uint8Array(32).fill(7)

  it('keeps this browser\'s Secret Key, so signing in here again needs only the password', async () => {
    await storeDeviceSecretKey(accountId, secretKey)
    await logoutAndReload()
    expect(useAuthStore.getState().userId).toBeNull()
    expect(replace).toHaveBeenCalledWith('/login')
    expect(await loadDeviceSecretKey(accountId)).toEqual(secretKey)
  })

  it('removing the account from this browser deletes the Secret Key and signs out', async () => {
    await storeDeviceSecretKey(accountId, secretKey)
    const client = new QueryClient()
    const { result } = renderHook(() => useRemoveAccountFromBrowser(), {
      wrapper: ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children),
    })
    await act(() => result.current.mutateAsync(accountId))
    expect(await loadDeviceSecretKey(accountId)).toBeNull()
    expect(useAuthStore.getState()).toMatchObject({ userId: null, masterKey: null })
    expect(replace).toHaveBeenCalledWith('/login')
  })
})
