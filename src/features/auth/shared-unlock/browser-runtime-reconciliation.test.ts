import { render, cleanup as unmount } from '@testing-library/react'
import { createElement } from 'react'
import { SecretKeyRequiredStep } from '../components/secret-key-required-step'
import { afterEach, expect, it, vi } from 'vitest'
import { createSharedUnlockSourceOffer, sealAccountPrivateKey, hashSharedUnlockKeyContext,
  hashSharedUnlockTranscript, randomBytes, toBase64Url, generateRecipientKeyPairHandle } from '@palladin/crypto'
import { coordinateSharedUnlockBrowser } from './browser-runtime'
import type { SharedUnlockBrowserRoute } from './browser-channel'
import { sharedUnlockOperationSchema, type SharedUnlockOperationMessage } from './browser-operation-message'
import type { SharedUnlockOperation } from './api-types'
import { sharedUnlockLinks } from './link-runtime'
import { sharedUnlockPreferences } from './preference-state-runtime'
import { useAuthStore } from '../stores/auth-store'
import fixtures from './fixtures/browser-session-api'
import { holdsMasterKey, masterKeyHandle } from '../../../test/test-keys'

vi.mock('../../../shared/lib/env', () => ({ env: { apiUrl: 'https://api.example.test', sharedUnlockExtensionId: '' } }))
vi.mock('../hooks/use-receive-secret-key', () => ({ useReceiveSecretKey: () => ({ state: { step: 'starting' } }) }))
const baseline = fixtures.responses.find(r => r.type === 'operation' && r.body.context?.direction === 'extension-to-web')!.body as SharedUnlockOperation
const apiUrl = 'https://api.example.test'
const previousId = '99999999-9999-4999-8999-999999999999'
const cleanup: (() => void)[] = []
afterEach(() => {
  unmount()
  for (const close of cleanup.splice(0)) close()
  useAuthStore.getState().logout(); localStorage.clear(); sharedUnlockPreferences.clear()
  vi.restoreAllMocks(); vi.unstubAllGlobals()
})

function browserRoute() {
  const { webOrigin, extensionId } = baseline.context
  const abort = new AbortController(), listeners = new Set<(message: SharedUnlockOperationMessage) => void>()
  const sent: SharedUnlockOperationMessage[] = []
  const route: SharedUnlockBrowserRoute = { apiUrl, webOrigin, extensionId, channelId: 'A'.repeat(43), documentBinding: baseline.context.documentBinding,
    signal: abort.signal, close: () => abort.abort(), assertCurrent: () => { if (abort.signal.aborted) throw new Error('closed') },
    verifyCurrent: async () => route.assertCurrent(), sendOperation: message => sent.push(message),
    onOperation: listener => { listeners.add(listener); return () => { listeners.delete(listener) } } }
  const emit = (message: SharedUnlockOperationMessage) => { for (const listener of listeners) listener(sharedUnlockOperationSchema.parse(message)) }
  return { route, emit, sent }
}

it.each([false, true])('resumes a stalled extension handoff on the Secret Key step after reinstall (tokenless=%s)', async tokenless => {
  vi.spyOn(Date, 'now').mockReturnValue(baseline.context.issuedAtMs)
  const tails = new Map<string, Promise<unknown>>()
  vi.stubGlobal('navigator', { locks: { request: (name: string, action: () => Promise<unknown>) => {
    const next = (tails.get(name) ?? Promise.resolve()).then(action); tails.set(name, next.catch(() => {})); return next
  } } })
  useAuthStore.getState().logout()
  if (!tokenless) useAuthStore.setState({ userId: baseline.context.accountId, accessToken: 'old-access', sessionId: 'old-session' })
  const scope = { apiUrl, accountId: baseline.context.accountId, webOrigin: baseline.context.webOrigin, extensionId: baseline.context.extensionId }
  const previous = { linkId: previousId, state: 'active' as const, revision: 2, epoch: 1, lastInvalidationSequence: 4, lastLogoutSequence: 0 }
  const target = { ...previous, linkId: previousId, epoch: baseline.context.linkEpoch, lastInvalidationSequence: 0 }
  await sharedUnlockLinks.adopt(scope, previousId); await sharedUnlockLinks.observe(scope, previous)
  const { route, emit, sent } = browserRoute()
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    const path = String(url)
    let body: unknown
    if (path.endsWith('/consume')) body = operation
    else if (path.endsWith('/commit')) body = { context: operation.context, authorizationId: '88888888-8888-4888-8888-888888888888', authorizationSequence: 5,
      session: { accessToken: 'new-own-access', sessionId: 'new-own-session', userId: scope.accountId, isOnboarded: true,
        emailVerified: true, waitlistDeveloperBenefitStartedAt: null, waitlistDeveloperBenefitEndsAt: null } }
    else if (path.endsWith('/' + previousId) || path.endsWith('/' + target.linkId)) {
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer new-own-access')
      body = target
    } else if (path.endsWith('/session-state')) body = { action: 'none', link: null }
    else if (path.endsWith('/shared-unlock')) body = { sharedUnlockEnabled: true, revision: baseline.context.preferenceRevision }
    else throw new Error('Unexpected API path')
    return new Response(JSON.stringify(body))
  })
  vi.stubGlobal('fetch', fetcher)
  const runtime = coordinateSharedUnlockBrowser(route); cleanup.push(() => { runtime.close(); route.close() })
  await vi.waitFor(() => expect(sent.some(message => message.payload.kind === 'state')).toBe(true))
  const peerId = 'C'.repeat(42) + 'A', generation = 'D'.repeat(42) + 'A', attemptId = 'E'.repeat(42) + 'A'
  emit({ attemptId: peerId, payload: { kind: 'state', stateId: peerId, accountId: scope.accountId, status: 'unlocked', generation,
    source: { organizationId: baseline.context.organizationId } } })
  // The initial preference read may already have superseded the first state.
  const initial = sent.filter(message => message.payload.kind === 'state').at(-1)!
  // The extension selected a link, but its source preparation stopped before an offer.
  emit({ attemptId: peerId, payload: { kind: 'link', accountId: scope.accountId, linkId: previousId, webStateId: initial.attemptId, extensionStateId: peerId } })
  await vi.waitFor(() => expect(sent.some(message => message.payload.kind === 'link-selected')).toBe(true))
  sent.length = 0
  render(createElement(SecretKeyRequiredStep, { accountId: scope.accountId, onBack: vi.fn(), onSecretKeyStored: vi.fn() }))
  await vi.waitFor(() => expect(sent.filter(message => message.payload.kind === 'state')).toHaveLength(1))
  const own = sent.filter(message => message.payload.kind === 'state').at(-1)!
  if (own.payload.kind !== 'state') throw new Error('Missing own state')
  expect(own.attemptId).not.toBe(initial.attemptId)
  expect(own.payload.status).toBe(tokenless ? 'signed-out' : 'locked')
  emit({ attemptId: peerId, payload: { kind: 'link', accountId: scope.accountId, linkId: baseline.context.linkId, webStateId: own.attemptId, extensionStateId: peerId } })
  await vi.waitFor(() => expect(sent.some(message => message.payload.kind === 'link-selected')).toBe(true))
  expect((await sharedUnlockLinks.read(scope))?.linkId).toBe(previousId)
  expect(sent.find(message => message.payload.kind === 'link-selected')?.payload).toMatchObject({ linkId: previousId })
  emit({ attemptId: peerId, payload: { kind: 'link', accountId: scope.accountId, linkId: previousId, webStateId: own.attemptId, extensionStateId: peerId } })
  await vi.waitFor(() => expect(sent.filter(message => message.payload.kind === 'link-selected')).toHaveLength(2))
  emit({ attemptId, payload: { kind: 'prepare', accountId: scope.accountId, organizationId: baseline.context.organizationId,
    linkId: target.linkId, linkEpoch: target.epoch, preferenceRevision: baseline.context.preferenceRevision,
    webStateId: own.attemptId, extensionStateId: peerId } })
  await vi.waitFor(() => expect(sent.some(message => message.payload.kind === 'prepared')).toBe(true))
  emit({ attemptId, payload: { kind: 'source-offer' } })
  await vi.waitFor(() => expect(sent.some(message => message.payload.kind === 'receiver-offer')).toBe(true))
  const offer = sent.find(message => message.payload.kind === 'receiver-offer')!.payload
  if (offer.kind !== 'receiver-offer') throw new Error('Missing receiver offer')
  const source = await createSharedUnlockSourceOffer({ recipientPublicKey: offer.publicKey, assertCurrent: () => {} }); cleanup.push(() => source.dispose())
  const masterKey = await randomBytes(32), member = await generateRecipientKeyPairHandle()
  cleanup.push(() => { masterKey.fill(0); member.privateKey.free() })
  const keyContext = { ...baseline.keyContext, publicKey: toBase64Url(member.publicKey), encryptedPrivateKey: toBase64Url(sealAccountPrivateKey(member.privateKey, masterKeyHandle(masterKey), 'master-key')) }
  const context = { ...baseline.context, linkId: target.linkId, webGeneration: own.payload.generation, extensionGeneration: generation, keyContextDigest: await hashSharedUnlockKeyContext(keyContext) }
  const operation: SharedUnlockOperation = { ...baseline, context, keyContext, recipientPublicKey: offer.publicKey, kemCiphertext: source.kemCiphertext,
    recipientProofPublicKey: offer.proofPublicKey, transcriptHash: await hashSharedUnlockTranscript(context, offer.publicKey, source.kemCiphertext) }
  const participant = source.bind(context, operation.transcriptHash); cleanup.push(() => participant.dispose())
  emit({ attemptId, payload: { kind: 'handoff', operation, envelope: await participant.seal(masterKeyHandle(masterKey)) } })
  await vi.waitFor(() => expect(useAuthStore.getState().isVaultLocked).toBe(false))
  expect(holdsMasterKey(useAuthStore.getState().masterKey, masterKey)).toBe(true)
  expect(useAuthStore.getState().privateKey!.matches(member.privateKey)).toBe(true)
  expect(useAuthStore.getState().accessToken).toBe('new-own-access')
  expect((await sharedUnlockLinks.read(scope))?.linkId).toBe(target.linkId)
  expect(sent.some(message => message.payload.kind === 'ack')).toBe(true)
})

it('does not select a different extension account while signed out and awaiting the phone', async () => {
  useAuthStore.getState().logout()
  vi.stubGlobal('navigator', { locks: { request: async (_name: string, action: () => Promise<unknown>) => action() } })
  const { webOrigin, extensionId, accountId, organizationId, linkId } = baseline.context
  const { route, emit, sent } = browserRoute()
  render(createElement(SecretKeyRequiredStep, { accountId: previousId, onBack: vi.fn(), onSecretKeyStored: vi.fn() }))
  const runtime = coordinateSharedUnlockBrowser(route); cleanup.push(() => { runtime.close(); route.close() })
  await vi.waitFor(() => expect(sent.some(message => message.payload.kind === 'state')).toBe(true))
  const peerId = 'C'.repeat(42) + 'A'
  emit({ attemptId: peerId, payload: { kind: 'state', stateId: peerId, accountId, status: 'unlocked',
      generation: 'D'.repeat(42) + 'A', source: { organizationId } } })
  emit({ attemptId: peerId, payload: { kind: 'link', accountId, linkId, webStateId: sent[0].attemptId, extensionStateId: peerId } })
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(sent.some(message => message.payload.kind === 'link-selected')).toBe(false)
  expect(await sharedUnlockLinks.read({ accountId, webOrigin, extensionId, apiUrl })).toBeNull()
  expect(useAuthStore.getState().isVaultLocked).toBe(true)
})
