import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAuthStore } from '../stores/auth-store'
import { coordinateSharedUnlockBrowser } from './browser-runtime'
import type { SharedUnlockBrowserRoute } from './browser-channel'
import type { SharedUnlockOperationMessage } from './browser-operation-message'
import { sharedUnlockPreferences } from './preference-state-runtime'
import { sharedUnlockPreferenceGate } from './preference-runtime'
import { adoptSharedUnlockSource, getSharedUnlockSourceSnapshot, prepareManualSharedUnlock } from './manual-source'
import type { AccountResponse } from '../../../shared/api/account-api'
import fixtures from './fixtures/browser-session-api'
import { sharedUnlockLinks } from './link-runtime'
import { revalidateBrowserSession } from '../session/browser-session'
import { env } from '../../../shared/lib/env'

vi.mock('../session/browser-session', async original => ({ ...await original<typeof import('../session/browser-session')>(), revalidateBrowserSession: vi.fn(async () => {}) }))
const secretKeys = vi.hoisted(() => ({ forget: vi.fn(async () => {}) }))
vi.mock('../../../shared/crypto/secret-key', async original => ({ ...await original<typeof import('../../../shared/crypto/secret-key')>(), forgetDeviceSecretKey: secretKeys.forget }))
vi.mock('../../../shared/lib/env', () => ({ env: { apiUrl: 'https://api.example.test', sharedUnlockExtensionId: '' } }))
const apiUrl = 'https://api.example.test', root = fixtures.operations[0].sourceAuthorization
const scope = { apiUrl, accountId: root.accountId }
let now = root.unlockedAtMs + 1
const cleanup: (() => void)[] = []
function start(webOrigin = 'https://web.test') {
  const abort = new AbortController(), listeners = new Set<(message: SharedUnlockOperationMessage) => void>()
  const sent: SharedUnlockOperationMessage[] = []
  const route: SharedUnlockBrowserRoute = { apiUrl, webOrigin, extensionId: 'a'.repeat(32),
    channelId: 'A'.repeat(43), documentBinding: 'own-document', signal: abort.signal,
    close: () => abort.abort(), assertCurrent: () => { if (abort.signal.aborted) throw new Error('retired') },
    verifyCurrent: async () => { route.assertCurrent() }, sendOperation: message => { sent.push(message) },
    onOperation: listener => { listeners.add(listener); return () => { listeners.delete(listener) } } }
  const runtime = coordinateSharedUnlockBrowser(route)
  cleanup.push(() => { runtime.close(); route.close(); expect(listeners.size).toBe(0) })
  return { sent, emit: (message: SharedUnlockOperationMessage) => { now += 1001; for (const listener of listeners) listener(message) }, hint: () => { now += 1001; for (const listener of listeners) listener({ attemptId: 'B'.repeat(42) + 'A', payload: { kind: 'preference-invalidated' } }) } }
}
beforeEach(() => {
  now = root.unlockedAtMs + 1
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  vi.stubGlobal('navigator', { locks: { request: async (_name: string, action: () => Promise<unknown>) => action() } })
  useAuthStore.setState({ userId: root.accountId, accessToken: 'own-access', sessionId: 'own-refresh' })
})
afterEach(() => {
  env.sharedUnlockExtensionId = ''
  for (const close of cleanup.splice(0)) close()
  useAuthStore.getState().logout(); localStorage.clear(); sharedUnlockPreferences.clear()
  vi.restoreAllMocks(); vi.unstubAllGlobals()
})

it('keeps a fresh own manual unlock after sharing returns 429, but applies a later shared lock', async () => {
  env.sharedUnlockExtensionId = 'a'.repeat(32)
  const linkId = '22222222-2222-4222-8222-222222222222'
  await sharedUnlockLinks.adopt({ ...scope, webOrigin: window.location.origin, extensionId: env.sharedUnlockExtensionId }, linkId)
  let barrier = 3
  const fetcher = vi.fn<typeof fetch>(async url => {
    if (String(url).endsWith('/authorizations')) return new Response('{}', { status: 429 })
    return new Response(JSON.stringify(String(url).endsWith('/session-state')
      ? { action: 'lock', link: { linkId, revision: barrier, epoch: barrier, state: 'locked', lastInvalidationSequence: barrier, lastLogoutSequence: 0 } }
      : { sharedUnlockEnabled: true, revision: 1 }))
  })
  vi.stubGlobal('fetch', fetcher)
  useAuthStore.getState().unlockVault(new Uint8Array(32).fill(3), new Uint8Array(32).fill(4))
  const own = useAuthStore.getState(), proof = new Uint8Array(32).fill(7)
  await prepareManualSharedUnlock({ userId: root.accountId, kdf: { credentialRevision: 1, privateKeyWrapRevision: 1 } } as AccountResponse, proof)
  expect(getSharedUnlockSourceSnapshot().authorization).toBeNull()
  expect(proof).toEqual(new Uint8Array(32))
  const f = start(window.location.origin)
  await vi.waitFor(() => expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/session-state'))).toBe(true))
  await new Promise(resolve => setTimeout(resolve, 20))
  expect(useAuthStore.getState()).toMatchObject({ isVaultLocked: false, masterKey: own.masterKey,
    privateKey: own.privateKey, unlockLimits: own.unlockLimits, cryptoSessionGeneration: own.cryptoSessionGeneration })
  barrier++
  f.emit({ attemptId: 'B'.repeat(42) + 'A', payload: { kind: 'link-invalidated' } })
  await vi.waitFor(() => expect(useAuthStore.getState().isVaultLocked).toBe(true))
  expect(useAuthStore.getState().masterKey).toBeNull()
})

it('repairs OFF and ON through the real Web coordinator without Settings, key replacement or renewed authority', async () => {
  useAuthStore.getState().unlockVault(new Uint8Array(32).fill(3), new Uint8Array(32).fill(4), root)
  const initial = useAuthStore.getState()
  adoptSharedUnlockSource(root, 'A'.repeat(43), { sharedUnlockEnabled: true, revision: 1 }, () => {
    if (useAuthStore.getState().cryptoSessionGeneration !== initial.cryptoSessionGeneration) throw new Error('changed')
  })
  const before = getSharedUnlockSourceSnapshot()
  let preference = { sharedUnlockEnabled: false, revision: 2 }
  const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify(preference)))
  vi.stubGlobal('fetch', fetcher)
  const f = start()
  const lastState = () => f.sent.filter(message => message.payload?.kind === 'state').at(-1)?.payload
  await vi.waitFor(() => expect(lastState()).toMatchObject({ status: 'unlocked', source: null }))
  expect(sharedUnlockPreferences.isDisabled(scope)).toBe(true)
  preference = { sharedUnlockEnabled: true, revision: 3 }; f.hint()
  await vi.waitFor(() => expect(lastState()).toMatchObject({ source: { organizationId: root.organizationId } }))
  const current = useAuthStore.getState(), authority = getSharedUnlockSourceSnapshot()
  expect(current.masterKey).toBe(initial.masterKey); expect(current.privateKey).toBe(initial.privateKey)
  expect(current.unlockLimits).toEqual(initial.unlockLimits); expect(current.cryptoSessionGeneration).toBe(initial.cryptoSessionGeneration)
  expect(authority.authorization).toEqual(before.authorization); expect(authority.sourceGeneration).toBe(before.sourceGeneration)
  expect(fetcher.mock.calls.every(([url, init]) => url === apiUrl + '/api/account/shared-unlock'
    && init?.method === 'GET' && new Headers(init.headers).get('authorization') === 'Bearer own-access')).toBe(true)
  expect(f.sent.some(message => message.payload?.kind === 'preference-invalidated')).toBe(false)
})

it('uses a locked own JWT and does not clear the failed-save pause when the account becomes ON', async () => {
  expect(useAuthStore.getState().isVaultLocked).toBe(true)
  const pause = sharedUnlockPreferenceGate.pause(scope); await pause.persisted
  const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ sharedUnlockEnabled: true, revision: 4 })))
  vi.stubGlobal('fetch', fetcher)
  start()
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce())
  expect(await sharedUnlockPreferenceGate.isAllowed(scope)).toBe(false)
  expect(useAuthStore.getState()).toMatchObject({ isVaultLocked: true, masterKey: null, privateKey: null, accessToken: 'own-access' })
  await sharedUnlockPreferenceGate.complete(scope, pause.id, () => {})
})

it('rejects a delayed own preference after the real auth store changes accounts', async () => {
  let finish!: (response: Response) => void
  const fetcher = vi.fn<typeof fetch>(() => new Promise(resolve => { finish = resolve }))
  vi.stubGlobal('fetch', fetcher)
  const observed = vi.fn(), unsubscribe = sharedUnlockPreferences.subscribe(observed); cleanup.push(unsubscribe)
  start(); await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce())
  useAuthStore.setState({ userId: '22222222-2222-4222-8222-222222222222', accessToken: 'next-access', sessionId: 'next-refresh' })
  finish(new Response(JSON.stringify({ sharedUnlockEnabled: false, revision: 99 })))
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(observed).not.toHaveBeenCalled(); expect(sharedUnlockPreferences.isDisabled(scope)).toBe(false)
  expect(useAuthStore.getState().accessToken).toBe('next-access')
})

it('connects explicit peer reconnect to the locked Web own JWT while preserving a failed preference save', async () => {
  const linkScope = { ...scope, webOrigin: 'https://web.test', extensionId: 'a'.repeat(32) }
  const linkId = '22222222-2222-4222-8222-222222222222'
  const revoked = { linkId, revision: 2, epoch: 2, state: 'revoked' as const, lastInvalidationSequence: 2, lastLogoutSequence: 0 }
  await sharedUnlockLinks.adopt(linkScope, linkId); await sharedUnlockLinks.observe(linkScope, revoked)
  await sharedUnlockPreferenceGate.pause(scope)
  const initial = useAuthStore.getState()
  const fetcher = vi.fn<typeof fetch>(async url => new Response(JSON.stringify(String(url).endsWith('/session-state') ? { action: 'none', link: null } : String(url).endsWith('/' + linkId)
    ? { ...revoked, state: 'locked', revision: 3, epoch: 3, lastInvalidationSequence: 3 }
    : { sharedUnlockEnabled: true, revision: 1 })))
  vi.stubGlobal('fetch', fetcher)
  const f = start(); await vi.waitFor(() => expect(fetcher).toHaveBeenCalled())
  f.emit({ attemptId: 'B'.repeat(42) + 'A', payload: { kind: 'link-reconnect', accountId: scope.accountId, linkId, reconnectRevision: 3 } })
  await vi.waitFor(() => expect(f.sent.some(message => message.payload?.kind === 'link-reconnect-ack')).toBe(true))
  expect((await sharedUnlockLinks.read(linkScope))?.disconnectId).toBeNull()
  expect(await sharedUnlockPreferenceGate.isAllowed(scope)).toBe(false)
  expect(useAuthStore.getState()).toMatchObject({ userId: initial.userId, accessToken: initial.accessToken,
    cryptoSessionGeneration: initial.cryptoSessionGeneration, isVaultLocked: true, masterKey: null })
  expect(fetcher.mock.calls.every(([url, init]) => new Headers(init?.headers).get('authorization') === 'Bearer own-access'
    && (String(url).endsWith('/session-state') ? init?.method === 'POST' && init.body === JSON.stringify({ linkId, expectedSessionId: 'own-refresh' }) : init?.method === 'GET'))).toBe(true)
})

it('a rootless Web can select only a staged receiver link after a reconnect hint, keeping the latch and keys untouched', async () => {
  useAuthStore.setState({ accessToken: null, sessionId: null })
  expect(await sharedUnlockPreferenceGate.isAllowed(scope)).toBe(true)
  const linkScope = { ...scope, webOrigin: 'https://web.test', extensionId: 'a'.repeat(32) }
  const linkId = '22222222-2222-4222-8222-222222222222'
  await sharedUnlockLinks.adopt(linkScope, linkId)
  const marker = await sharedUnlockLinks.observe(linkScope, { linkId, revision: 2, epoch: 2, state: 'revoked', lastInvalidationSequence: 2, lastLogoutSequence: 0 })
  const fetcher = vi.fn<typeof fetch>(); vi.stubGlobal('fetch', fetcher)
  const f = start()
  await vi.waitFor(() => expect(f.sent.some(message => message.payload?.kind === 'state')).toBe(true))
  const first = f.sent.filter(message => message.payload?.kind === 'state').at(-1)!.attemptId
  f.emit({ attemptId: 'B'.repeat(42) + 'A', payload: { kind: 'link-reconnect', accountId: scope.accountId, linkId, reconnectRevision: 3 } })
  await vi.waitFor(() => expect(f.sent.filter(message => message.payload?.kind === 'state').at(-1)!.attemptId).not.toBe(first))
  const own = f.sent.filter(message => message.payload?.kind === 'state').at(-1)!.attemptId, peerId = 'C'.repeat(42) + 'A'
  f.emit({ attemptId: peerId, payload: { kind: 'state', stateId: peerId, accountId: scope.accountId, status: 'unlocked',
    generation: 'D'.repeat(42) + 'A', source: { organizationId: root.organizationId } } })
  f.emit({ attemptId: peerId, payload: { kind: 'link', accountId: scope.accountId, linkId, webStateId: own, extensionStateId: peerId } })
  await vi.waitFor(() => expect(f.sent.some(message => message.payload?.kind === 'link-selected')).toBe(true))
  expect((await sharedUnlockLinks.read(linkScope))?.disconnectId).toBe(marker.disconnectId)
  expect(useAuthStore.getState()).toMatchObject({ accessToken: null, masterKey: null, isVaultLocked: true })
  expect(fetcher).not.toHaveBeenCalled()
})

it('uses own Identity to log out an already-locked Web without a RAM unlock root, keeping the Secret Key', async () => {
  const linkId = '22222222-2222-4222-8222-222222222222'
  await sharedUnlockLinks.adopt({ ...scope, webOrigin: 'https://web.test', extensionId: 'a'.repeat(32) }, linkId)
  const fetcher = vi.fn<typeof fetch>(async url => new Response(JSON.stringify(String(url).endsWith('/session-state')
    ? { action: 'logout', link: { linkId, revision: 3, epoch: 3, state: 'locked', lastInvalidationSequence: 3, lastLogoutSequence: 3 } }
    : { sharedUnlockEnabled: false, revision: 2 })))
  vi.stubGlobal('fetch', fetcher)
  expect(useAuthStore.getState().isVaultLocked).toBe(true)
  expect(getSharedUnlockSourceSnapshot().authorization).toBeNull()
  const f = start()
  await vi.waitFor(() => expect(useAuthStore.getState().userId).toBeNull())
  expect(useAuthStore.getState()).toMatchObject({ accessToken: null, sessionId: null, masterKey: null, privateKey: null })
  expect(secretKeys.forget).not.toHaveBeenCalled()
  expect(fetcher).toHaveBeenCalledWith(apiUrl + '/api/browser/account/shared-unlock/session-state', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ linkId, expectedSessionId: 'own-refresh' }),
    headers: expect.objectContaining({ authorization: 'Bearer own-access' }),
  }))
  expect(f.sent.some(message => message.payload?.kind === 'link-invalidated')).toBe(false)
})

it('does not apply a delayed closing read to a newer real Web login', async () => {
  const linkId = '22222222-2222-4222-8222-222222222222'
  await sharedUnlockLinks.adopt({ ...scope, webOrigin: 'https://web.test', extensionId: 'a'.repeat(32) }, linkId)
  let finish!: (response: Response) => void
  const fetcher = vi.fn<typeof fetch>(async url => String(url).endsWith('/session-state')
    ? new Promise(resolve => { finish = resolve }) : new Response(JSON.stringify({ sharedUnlockEnabled: true, revision: 1 })))
  vi.stubGlobal('fetch', fetcher); start()
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
  useAuthStore.setState({ userId: '99999999-9999-4999-8999-999999999999', accessToken: 'next-access', sessionId: 'next-refresh' })
  finish(new Response(JSON.stringify({ action: 'logout', link: null })))
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(useAuthStore.getState()).toMatchObject({ userId: '99999999-9999-4999-8999-999999999999', accessToken: 'next-access' })
})

it.each([false, true])('acknowledges the prior manual lock but applies a newer lock while authorization is pending=%s', async pending => {
  env.sharedUnlockExtensionId = 'a'.repeat(32)
  const linkId = '22222222-2222-4222-8222-222222222222'
  await sharedUnlockLinks.adopt({ ...scope, webOrigin: window.location.origin, extensionId: env.sharedUnlockExtensionId }, linkId)
  let authorize!: (response: Response) => void
  let barrier = root.sequence - 1
  const link = () => ({ linkId, revision: 3, epoch: 3, state: 'locked', lastInvalidationSequence: barrier, lastLogoutSequence: 0 })
  const fetcher = vi.fn<typeof fetch>(async url => {
    if (String(url).endsWith('/authorizations')) return new Promise(resolve => { authorize = resolve })
    return new Response(JSON.stringify(String(url).endsWith('/session-state') ? { action: 'lock', link: link() }
      : String(url).endsWith('/' + linkId) ? link() : { sharedUnlockEnabled: true, revision: 1 }))
  })
  vi.stubGlobal('fetch', fetcher)
  useAuthStore.getState().unlockVault(new Uint8Array(32).fill(3), new Uint8Array(32).fill(4))
  const own = useAuthStore.getState(), proof = new Uint8Array(32).fill(7)
  const preparing = prepareManualSharedUnlock({ userId: root.accountId, kdf: { credentialRevision: 1, privateKeyWrapRevision: 1 } } as AccountResponse, proof)
  await vi.waitFor(() => expect(authorize).toBeTypeOf('function'))
  const f = start(window.location.origin)
  await vi.waitFor(() => expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/session-state'))).toBe(true))
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(useAuthStore.getState()).toMatchObject({ isVaultLocked: false, masterKey: own.masterKey, cryptoSessionGeneration: own.cryptoSessionGeneration })
  if (!pending) {
    authorize(new Response(JSON.stringify(root))); await preparing
    expect(getSharedUnlockSourceSnapshot().authorization?.sequence).toBe(root.sequence)
  }
  barrier = root.sequence
  f.emit({ attemptId: 'B'.repeat(42) + 'A', payload: { kind: 'link-invalidated' } })
  await vi.waitFor(() => expect(useAuthStore.getState().isVaultLocked).toBe(true))
  expect(useAuthStore.getState().masterKey).toBeNull()
  expect(proof).toEqual(new Uint8Array(32))
  if (pending) {
    authorize(new Response(JSON.stringify(root))); await preparing
    expect(getSharedUnlockSourceSnapshot().authorization).toBeNull()
  }
})

it('applies own logout immediately even while a fresh manual authorization is pending', async () => {
  const linkId = '22222222-2222-4222-8222-222222222222'
  await sharedUnlockLinks.adopt({ ...scope, webOrigin: 'https://web.test', extensionId: 'a'.repeat(32) }, linkId)
  let authorize!: (response: Response) => void
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async url => {
    if (String(url).endsWith('/authorizations')) return new Promise(resolve => { authorize = resolve })
    return new Response(JSON.stringify(String(url).endsWith('/session-state') ? { action: 'logout', link: null }
      : { sharedUnlockEnabled: true, revision: 1 }))
  }))
  useAuthStore.getState().unlockVault(new Uint8Array(32).fill(3), new Uint8Array(32).fill(4))
  const proof = new Uint8Array(32).fill(7)
  const preparing = prepareManualSharedUnlock({ userId: root.accountId, kdf: { credentialRevision: 1, privateKeyWrapRevision: 1 } } as AccountResponse, proof)
  await vi.waitFor(() => expect(authorize).toBeTypeOf('function'))
  start()
  await vi.waitFor(() => expect(useAuthStore.getState().userId).toBeNull())
  expect(useAuthStore.getState()).toMatchObject({ masterKey: null, privateKey: null, accessToken: null, sessionId: null })
  expect(proof).toEqual(new Uint8Array(32))
  authorize(new Response(JSON.stringify(root))); await preparing
  expect(getSharedUnlockSourceSnapshot().authorization).toBeNull()
})

it.each(['source', 'receiver'] as const)('keeps the established Web link when a fresh extension proposes another ID (Web %s)', async direction => {
  const linkScope = { ...scope, webOrigin: 'https://web.test', extensionId: 'a'.repeat(32) }
  const previousId = '22222222-2222-4222-8222-222222222222'
  const nextId = '33333333-3333-4333-8333-333333333333'
  const previous = { linkId: previousId, revision: 2, epoch: 1, state: 'active', lastInvalidationSequence: 0, lastLogoutSequence: 0 } as const
  await sharedUnlockLinks.adopt(linkScope, previousId); await sharedUnlockLinks.observe(linkScope, previous)
  if (direction === 'source') {
    useAuthStore.getState().unlockVault(new Uint8Array(32).fill(3), new Uint8Array(32).fill(4), root)
    adoptSharedUnlockSource(root, 'A'.repeat(43), { sharedUnlockEnabled: true, revision: 1 }, () => {})
  } else useAuthStore.setState({ accessToken: null, sessionId: null })
  const fetcher = vi.fn<typeof fetch>(async url => {
    const path = String(url)
    if (path.endsWith('/session-state')) return new Response(JSON.stringify({ action: 'none', link: previous }))
    if (path.endsWith('/' + previousId)) return new Response(JSON.stringify(previous))
    if (path.endsWith('/' + nextId)) return new Response('{}', { status: 404 })
    if (path.endsWith('/links')) return new Response(JSON.stringify({ ...previous, linkId: nextId, revision: 1, epoch: 0, state: 'locked' }))
    if (path.endsWith('/activate')) return new Response(JSON.stringify(previous))
    return new Response(JSON.stringify({ sharedUnlockEnabled: true, revision: 1 }))
  })
  vi.stubGlobal('fetch', fetcher)
  const f = start()
  await vi.waitFor(() => expect(f.sent.some(message => message.payload.kind === 'state')).toBe(true))
  const own = f.sent.filter(message => message.payload.kind === 'state').at(-1)!.attemptId
  const peerId = 'C'.repeat(42) + 'A'
  f.emit({ attemptId: peerId, payload: { kind: 'state', stateId: peerId, accountId: scope.accountId,
    status: direction === 'source' ? 'locked' : 'unlocked', generation: 'D'.repeat(42) + 'A',
    source: direction === 'source' ? null : { organizationId: root.organizationId } } })
  f.emit({ attemptId: peerId, payload: { kind: 'link', accountId: scope.accountId, linkId: nextId, webStateId: own, extensionStateId: peerId } })
  await vi.waitFor(() => expect(f.sent.some(message => message.payload.kind === 'link-selected')).toBe(true))
  expect(f.sent.find(message => message.payload.kind === 'link-selected')?.payload).toMatchObject({ linkId: previousId })
  expect((await sharedUnlockLinks.read(linkScope))?.linkId).toBe(previousId)
  expect(f.sent.some(message => message.payload.kind === 'prepare')).toBe(false)
  // The extension must explicitly acknowledge the retained selection before use.
  f.emit({ attemptId: peerId, payload: { kind: 'link', accountId: scope.accountId, linkId: previousId, webStateId: own, extensionStateId: peerId } })
  if (direction === 'source') {
    await vi.waitFor(() => expect(f.sent.some(message => message.payload.kind === 'prepare' && message.payload.linkId === previousId)).toBe(true))
  } else {
    expect(useAuthStore.getState()).toMatchObject({ accessToken: null, masterKey: null, isVaultLocked: true })
    expect(fetcher).not.toHaveBeenCalled()
  }
})

it.each([[-1, 1], [3600, 0]] as const)('refreshes own session on a rejected source preparation only when its token expired (%s s)', async (offset, refreshes) => {
  vi.mocked(revalidateBrowserSession).mockClear()
  const accessToken = `h.${btoa(JSON.stringify({ exp: Math.floor(now / 1000) + offset }))}.s`
  useAuthStore.setState({ accessToken })
  useAuthStore.getState().unlockVault(new Uint8Array(32).fill(3), new Uint8Array(32).fill(4), root)
  const generation = useAuthStore.getState().cryptoSessionGeneration
  adoptSharedUnlockSource(root, 'A'.repeat(43), { sharedUnlockEnabled: true, revision: 1 }, () => {
    if (useAuthStore.getState().cryptoSessionGeneration !== generation) throw new Error('changed')
  })
  const fetcher = vi.fn<typeof fetch>(async () => new Response('{}', { status: 401 }))
  vi.stubGlobal('fetch', fetcher)
  const f = start(), peerId = 'C'.repeat(42) + 'A'
  const web = () => f.sent.filter(message => message.payload?.kind === 'state').at(-1)?.payload
  await vi.waitFor(() => expect(web()).toMatchObject({ source: { organizationId: root.organizationId } }))
  const state = web(); if (state?.kind !== 'state') throw new Error('missing state')
  f.emit({ attemptId: peerId, payload: { kind: 'state', stateId: peerId, accountId: root.accountId, status: 'locked', generation: 'D'.repeat(42) + 'A', source: null } })
  await new Promise(resolve => setTimeout(resolve, 0))
  const before = fetcher.mock.calls.length
  f.emit({ attemptId: peerId, payload: { kind: 'link', accountId: root.accountId, linkId: '22222222-2222-4222-8222-222222222222', webStateId: state.stateId, extensionStateId: peerId } })
  await vi.waitFor(() => expect(fetcher.mock.calls.length).toBeGreaterThan(before))
  await new Promise(resolve => setTimeout(resolve, 20))
  expect(revalidateBrowserSession).toHaveBeenCalledTimes(refreshes)
  expect(useAuthStore.getState().isVaultLocked).toBe(false)
})

it('advertises a fresh source state only after own session revalidation settles', async () => {
  useAuthStore.getState().unlockVault(new Uint8Array(32).fill(3), new Uint8Array(32).fill(4), root)
  const generation = useAuthStore.getState().cryptoSessionGeneration
  adoptSharedUnlockSource(root, 'A'.repeat(43), { sharedUnlockEnabled: true, revision: 1 }, () => {
    if (useAuthStore.getState().cryptoSessionGeneration !== generation) throw new Error('changed')
  })
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ sharedUnlockEnabled: true, revision: 1 }))))
  const f = start()
  const states = () => f.sent.flatMap(message => message.payload?.kind === 'state' ? [message.payload] : [])
  await vi.waitFor(() => expect(states().at(-1)).toMatchObject({ source: { organizationId: root.organizationId } }))
  const first = states().at(-1)!
  useAuthStore.setState({ sessionRevalidating: true })
  await vi.waitFor(() => expect(states().at(-1)).toMatchObject({ status: 'unlocked', source: null }))
  useAuthStore.setState({ sessionRevalidating: false, accessToken: 'rotated-access' })
  await vi.waitFor(() => expect(states().at(-1)).toMatchObject({ source: { organizationId: root.organizationId } }))
  expect(states().at(-1)!.stateId).not.toBe(first.stateId)
})
