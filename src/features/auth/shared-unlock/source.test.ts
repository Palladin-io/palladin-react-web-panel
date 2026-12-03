import { sendSharedUnlockBrowserTransfer, type SharedUnlockOperationTransport } from "./browser-transfer";
import { sharedUnlockOperationSchema, type SharedUnlockOperationMessage } from "./browser-operation-message";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSharedUnlockRecipientOffer, createSharedUnlockIdentityProofSigner, randomBytes, encryptWithKey, hashSharedUnlockKeyContext, hashSharedUnlockTranscript, loadSodium, toBase64Url, type SharedUnlockEnvelope, encryptEntry, decryptEntry, ENTRY_TYPE_KEY, generateRecipientKeyPair } from '@palladin/crypto'
import { sealVaultKey, unsealVaultKey } from '../../../shared/crypto/vault-key'
import { useAuthStore } from '../stores/auth-store'
import { beginManualUnlockAttempt } from '../session/manual-unlock-attempt'
import { SharedUnlockApi } from './api'
import { beginSharedUnlockSource, type SharedUnlockSourceRoute } from './source'
import { recoverSharedUnlockKeys } from '../../../shared/crypto/shared-unlock-keys'
import type { SharedUnlockAuthorization, SharedUnlockOperation, SharedUnlockOperationInput, SharedUnlockPreference } from './api-types'
import fixtures from './fixtures/browser-session-api'

const holder = vi.hoisted(() => ({ snapshot: { authorization: null as SharedUnlockAuthorization | null,
  preference: null as SharedUnlockPreference | null, sourceGeneration: null as string | null } }))
vi.mock('./manual-source', () => ({ getSharedUnlockSourceSnapshot: () => ({ ...holder.snapshot,
  authorization: holder.snapshot.authorization ? { ...holder.snapshot.authorization } : null,
  preference: holder.snapshot.preference ? { ...holder.snapshot.preference } : null }) }))
vi.mock('../../../shared/lib/env', () => ({ env: { apiUrl: 'https://api.example.test' } }))
const apiUrl = 'https://api.example.test'
const baseline = fixtures.responses.find(r => r.type === 'operation' && r.body.context?.direction === 'web-to-extension')!.body as SharedUnlockOperation
const now = baseline.context.issuedAtMs
const cleanups: (() => void)[] = []
beforeAll(async () => { await loadSodium() })
beforeEach(() => { vi.spyOn(Date, 'now').mockReturnValue(now); useAuthStore.getState().logout() })
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); useAuthStore.getState().logout(); vi.restoreAllMocks(); vi.useRealTimers() })
const deferred = <T>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r }); return { promise, resolve } }

async function setup(options: { pause?: boolean; verifyRecipient?: () => Promise<void>; transform?: (operation: SharedUnlockOperation) => SharedUnlockOperation | Promise<SharedUnlockOperation> } = {}) {
  const original = baseline.context
  const masterKey = await randomBytes(32)
  const member = await generateRecipientKeyPair()
  useAuthStore.getState().setTokens({ accessToken: 'own-source-access', sessionId: 'own-source-refresh', userId: original.accountId, isOnboarded: true })
  useAuthStore.getState().unlockVault(masterKey, member.privateKey, original)
  holder.snapshot = { preference: { sharedUnlockEnabled: true, revision: original.preferenceRevision }, sourceGeneration: original.webGeneration,
    authorization: { authorizationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', sequence: 5,
      accountId: original.accountId, organizationId: original.organizationId,
      credentialRevision: baseline.keyContext.credentialRevision, privateKeyWrapRevision: baseline.keyContext.privateKeyWrapRevision,
      authorizationVersion: original.authorizationVersion, unlockedAtMs: original.unlockedAtMs, idleDeadlineMs: original.idleDeadlineMs,
      absoluteDeadlineMs: original.absoluteDeadlineMs, offlineDeadlineMs: original.offlineDeadlineMs } }
  const routeAbort = new AbortController()
  const route: SharedUnlockSourceRoute = { apiUrl, signal: routeAbort.signal, binding: {
    accountId: original.accountId, organizationId: original.organizationId, apiOrigin: apiUrl,
    webOrigin: original.webOrigin, extensionId: original.extensionId, documentBinding: original.documentBinding,
    webGeneration: original.webGeneration, extensionGeneration: original.extensionGeneration,
    linkId: original.linkId, linkEpoch: original.linkEpoch, preferenceRevision: original.preferenceRevision,
  }, assertCurrent: () => { if (routeAbort.signal.aborted) throw new Error('retired') } }
  const recipient = await createSharedUnlockRecipientOffer({ assertCurrent: () => {} })
  const signer = await createSharedUnlockIdentityProofSigner({ assertCurrent: () => {} })
  const keyContext = { ...baseline.keyContext, publicKey: toBase64Url(member.publicKey), encryptedPrivateKey: toBase64Url(await encryptWithKey(member.privateKey, masterKey)) }
  const pending = deferred<Response>()
  let operation: SharedUnlockOperation | null = null
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    expect(url).toBe(apiUrl + '/api/browser/account/shared-unlock/operations')
    expect(init).toMatchObject({ method: 'POST', credentials: 'include', redirect: 'error', cache: 'no-store' })
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer own-source-access')
    const input = JSON.parse(String(init?.body)) as SharedUnlockOperationInput & { expectedSessionId: string }
    expect(input.expectedSessionId).toBe('own-source-refresh')
    expect(input.authorizationId).toBe(holder.snapshot.authorization?.authorizationId)
    const context = { ...original, ...route.binding, keyContextDigest: await hashSharedUnlockKeyContext(keyContext),
      idleDeadlineMs: input.idleDeadlineMs, absoluteDeadlineMs: input.absoluteDeadlineMs, offlineDeadlineMs: input.offlineDeadlineMs }
    const created: SharedUnlockOperation = { ...baseline, context, keyContext, recipientPublicKey: input.recipientPublicKey,
      kemCiphertext: input.kemCiphertext, recipientProofPublicKey: input.recipientProofPublicKey,
      transcriptHash: await hashSharedUnlockTranscript(context, input.recipientPublicKey, input.kemCiphertext) }
    operation = options.transform ? await options.transform(created) : created
    return options.pause ? pending.promise : new Response(JSON.stringify(operation))
  })
  const source = await beginSharedUnlockSource(route, new SharedUnlockApi(fetcher, () => apiUrl))
  cleanups.push(source.cancel, () => { recipient.dispose(); signer.dispose(); masterKey.fill(0); member.privateKey.fill(0) })
  const input = { recipientPublicKey: recipient.publicKey, recipientProofPublicKey: signer.publicKey }
  const delivered = vi.fn<(packet: { operation: SharedUnlockOperation; envelope: SharedUnlockEnvelope }) => void>()
  const verifyRecipient = vi.fn(options.verifyRecipient ?? (async () => { route.assertCurrent() }))
  const run = async () => {
    const sent = await source.send({ ...input, verifyRecipient, send: delivered })
    const packet = delivered.mock.lastCall![0]
    expect(sent).toEqual({ operationId: packet.operation.context.operationId, webGeneration: route.binding.webGeneration,
      extensionGeneration: route.binding.extensionGeneration })
    return packet
  }
  return { source, route, recipient, signer, masterKey, member, fetcher, pending, operation: () => operation,
    input, routeAbort, run, delivered, verifyRecipient }
}

describe('Web one-shot source transaction with real crypto', () => {
  it("delivers the real source transaction through operation frames and decrypts its envelope", async () => {
    const f = await setup();
    let receive!: (message: SharedUnlockOperationMessage) => void;
    let recovered: Promise<void> | null = null;
    const messages: SharedUnlockOperationMessage[] = [];
    const transport: SharedUnlockOperationTransport = {
      signal: f.routeAbort.signal, assertCurrent: f.route.assertCurrent, verifyCurrent: async () => f.route.assertCurrent(),
      onOperation: listener => { receive = listener; return () => {}; },
      sendOperation: raw => {
        const message = sharedUnlockOperationSchema.parse(raw); messages.push(message);
        if (message.payload.kind === "source-offer") receive({ attemptId: message.attemptId,
          payload: { kind: "receiver-offer", publicKey: f.input.recipientPublicKey, proofPublicKey: f.input.recipientProofPublicKey } });
        if (message.payload.kind === "handoff") {
          const { operation, envelope } = message.payload;
          recovered = (async () => {
            const participant = f.recipient.bind(operation.context, operation.transcriptHash);
            try {
              const mk = await participant.open(envelope);
              try { expect(mk).toEqual(f.masterKey); } finally { mk.fill(0); }
            } finally { participant.dispose(); }
            receive({ attemptId: message.attemptId, payload: { kind: "ack", operationId: operation.context.operationId,
              webGeneration: operation.context.webGeneration, extensionGeneration: operation.context.extensionGeneration } });
          })();
          void recovered.catch(() => f.routeAbort.abort());
        }
      },
    };
    const result = await sendSharedUnlockBrowserTransfer(transport, "A".repeat(43), async () => f.source);
    await recovered;
    expect(result.acknowledged).toBe(true); expect(messages.map(m => m.payload.kind)).toEqual(["source-offer", "handoff"]);
    expect(JSON.stringify(messages)).not.toContain("own-source-");
  });

  it('creates an own authorized operation and an envelope that recovers the correct Member/Entry key', async () => {
    const f = await setup(); const before = useAuthStore.getState(); const limits = { ...before.unlockLimits! }
    const result = await f.run()
    expect(Object.keys(result).sort()).toEqual(['envelope', 'operation'])
    expect(JSON.stringify(result)).not.toContain('own-source-')
    const request = JSON.parse(String(f.fetcher.mock.lastCall![1]!.body))
    expect(request).toMatchObject({ idleDeadlineMs: limits.idleDeadlineMs, absoluteDeadlineMs: limits.absoluteDeadlineMs, offlineDeadlineMs: limits.offlineDeadlineMs })
    const receiver = f.recipient.bind(result.operation.context, result.operation.transcriptHash)
    const mk = await receiver.open(result.envelope)
    const keys = await recoverSharedUnlockKeys(mk, result.operation.keyContext, result.operation.context.accountId,
      result.operation.context.keyContextDigest, () => {})
    const wrapped = await sealVaultKey(f.member.privateKey); const vk = await unsealVaultKey(wrapped, f.member.privateKey)
    const entry = await encryptEntry({ type: ENTRY_TYPE_KEY, value: 'synthetic-source-test' }, vk); vk.fill(0)
    const receivedVk = await unsealVaultKey(wrapped, keys.privateKey)
    expect(await decryptEntry(entry, receivedVk)).toEqual({ type: ENTRY_TYPE_KEY, value: 'synthetic-source-test' })
    receivedVk.fill(0); keys.masterKey.fill(0); keys.privateKey.fill(0); receiver.dispose()
    expect(useAuthStore.getState().masterKey).toBe(before.masterKey); expect(useAuthStore.getState().unlockLimits).toEqual(limits)
    await expect(f.run()).rejects.toMatchObject({ code: 'conflict' })
    f.routeAbort.abort(); expect(useAuthStore.getState().isVaultLocked).toBe(false)
  })
  it.each(['accountId', 'organizationId', 'apiOrigin', 'webOrigin', 'extensionId', 'documentBinding', 'webGeneration',
    'extensionGeneration', 'linkId', 'linkEpoch', 'preferenceRevision', 'authorizationVersion', 'direction'] as const)('rejects substituted crypto scope %s', async field => {
    const f = await setup({ transform: op => ({ ...op, context: { ...op.context, [field]: typeof op.context[field] === 'number' ? Number(op.context[field]) + 1 : 'substituted' } }) })
    await expect(f.run()).rejects.toThrow(); expect(useAuthStore.getState().isVaultLocked).toBe(false)
  })
  it.each(['recipientPublicKey', 'kemCiphertext', 'recipientProofPublicKey', 'transcriptHash'] as const)('rejects substituted participant/transcript %s', async field => {
    const f = await setup({ transform: op => ({ ...op, [field]: toBase64Url(new Uint8Array(32).fill(7)) }) })
    await expect(f.run()).rejects.toThrow(); expect(useAuthStore.getState().isVaultLocked).toBe(false)
  })
  it('rejects a 32-byte v1 recipient key before Identity', async () => {
    const f = await setup()
    await expect(f.source.send({ ...f.input, recipientPublicKey: toBase64Url(new Uint8Array(32).fill(7)),
      verifyRecipient: f.verifyRecipient, send: f.delivered })).rejects.toMatchObject({ code: 'public-key' })
    expect(f.fetcher).not.toHaveBeenCalled(); expect(f.delivered).not.toHaveBeenCalled()
  })
  it('projects only public protocol fields even when Identity adds unrelated response fields', async () => {
    const f = await setup({ transform: op => ({ ...op, session: { accessToken: 'synthetic-extra-outer' },
      context: { ...op.context, sessionId: 'synthetic-extra-context' },
      keyContext: { ...op.keyContext, privateKey: 'synthetic-extra-descriptor' } }) })
    const packet = await f.run()
    expect(JSON.stringify(packet)).not.toContain('synthetic-extra-')
    expect(packet.operation.context).toEqual(packet.envelope.context)
    expect(Object.keys(packet.operation).sort()).toEqual(Object.keys(baseline).sort())
    expect(Object.keys(packet.operation.context).sort()).toEqual(Object.keys(baseline.context).sort())
    expect(Object.keys(packet.operation.keyContext).sort()).toEqual(Object.keys(baseline.keyContext).sort())
  })
  it('rejects a key descriptor changed outside its committed digest', async () => {
    const f = await setup({ transform: op => ({ ...op, keyContext: { ...op.keyContext, publicKey: toBase64Url(new Uint8Array(32).fill(7)) } }) })
    await expect(f.run()).rejects.toThrow(); expect(useAuthStore.getState().masterKey).not.toBeNull()
  })
  it('rejects a self-consistent substituted descriptor against the independently held own member key', async () => {
    const other = await generateRecipientKeyPair()
    const f = await setup({ transform: async op => {
      const keyContext = { ...op.keyContext, publicKey: toBase64Url(other.publicKey),
        encryptedPrivateKey: toBase64Url(await encryptWithKey(other.privateKey, f.masterKey)) }
      const context = { ...op.context, keyContextDigest: await hashSharedUnlockKeyContext(keyContext) }
      return { ...op, keyContext, context, transcriptHash: await hashSharedUnlockTranscript(context, op.recipientPublicKey, op.kemCiphertext) }
    } })
    try { await expect(f.run()).rejects.toThrow('Shared unlock own member key differs') }
    finally { other.privateKey.fill(0) }
    expect(useAuthStore.getState().isVaultLocked).toBe(false)
  })
  it('rejects a different locally held private key even if the descriptor decrypts successfully', async () => {
    const f = await setup(); useAuthStore.getState().privateKey!.fill(8)
    await expect(f.run()).rejects.toThrow('Shared unlock own member key differs')
  })
  it.each(['lock', 'logout', 'expire', 'manual', 'route', 'off', 'preference', 'root', 'refresh', 'cancel', 'deadline'] as const)('does not release an envelope after %s while Identity is pending', async action => {
    const f = await setup({ pause: true }); const pending = f.run(); const rejected = expect(pending).rejects.toThrow()
    await vi.waitFor(() => expect(f.operation()).not.toBeNull())
    if (action === 'lock') useAuthStore.getState().lockVault()
    if (action === 'logout') useAuthStore.getState().logout()
    if (action === 'expire') useAuthStore.getState().expireSession()
    if (action === 'manual') beginManualUnlockAttempt()
    if (action === 'route') f.routeAbort.abort()
    if (action === 'off') holder.snapshot.preference = { ...holder.snapshot.preference!, sharedUnlockEnabled: false }
    if (action === 'preference') holder.snapshot.preference = { ...holder.snapshot.preference!, revision: holder.snapshot.preference!.revision + 1 }
    if (action === 'root') holder.snapshot.authorization = null
    if (action === 'refresh') useAuthStore.setState({ sessionId: 'new-own-refresh' })
    if (action === 'cancel') f.source.cancel()
    if (action === 'deadline') vi.mocked(Date.now).mockReturnValue(holder.snapshot.authorization!.idleDeadlineMs)
    f.pending.resolve(new Response(JSON.stringify(f.operation()))); await rejected
    expect(f.fetcher).toHaveBeenCalledOnce()
  })
  it.each(['off', 'generation', 'account', 'organization', 'authorizationVersion', 'credentialRevision', 'privateKeyWrapRevision', 'expired'] as const)('rejects stale own %s authority before Identity', async reason => {
    const f = await setup()
    if (reason === 'off') holder.snapshot.preference = { ...holder.snapshot.preference!, sharedUnlockEnabled: false }
    if (reason === 'generation') holder.snapshot.sourceGeneration = 'different-channel-is-not-source-generation'
    if (reason === 'account') holder.snapshot.authorization = { ...holder.snapshot.authorization!, accountId: 'other-account' }
    if (reason === 'organization') holder.snapshot.authorization = { ...holder.snapshot.authorization!, organizationId: 'other-org' }
    if (reason === 'authorizationVersion' || reason === 'credentialRevision' || reason === 'privateKeyWrapRevision')
      holder.snapshot.authorization = { ...holder.snapshot.authorization!, [reason]: holder.snapshot.authorization![reason] + 1 }
    if (reason === 'expired') vi.mocked(Date.now).mockReturnValue(holder.snapshot.authorization!.idleDeadlineMs)
    await expect(f.run()).rejects.toThrow()
    expect(f.fetcher).not.toHaveBeenCalled()
  })
  it.each(['lock', 'route', 'failure'] as const)('does not send a prepared envelope after %s during final browser verification', async change => {
    const gate = deferred<void>(); const f = await setup({ verifyRecipient: () => gate.promise })
    const pending = f.run(); const rejected = expect(pending).rejects.toThrow()
    await vi.waitFor(() => expect(f.verifyRecipient).toHaveBeenCalledOnce())
    if (change === 'lock') useAuthStore.getState().lockVault()
    if (change === 'route') f.routeAbort.abort()
    if (change === 'failure') holder.snapshot.authorization = null
    gate.resolve(); await rejected; expect(f.delivered).not.toHaveBeenCalled()
  })
  it('does not retry when the browser send throws after accepting the packet', async () => {
    const f = await setup()
    f.delivered.mockImplementation(() => { throw new Error('send failed') })
    await expect(f.run()).rejects.toThrow('send failed')
    expect(f.delivered).toHaveBeenCalledOnce()
    await expect(f.run()).rejects.toMatchObject({ code: 'conflict' })
    expect(f.delivered).toHaveBeenCalledOnce(); expect(useAuthStore.getState().isVaultLocked).toBe(false)
  })
  it('disposes an unused source on its own 30-second deadline', async () => {
    vi.useFakeTimers(); const f = await setup(); await vi.advanceTimersByTimeAsync(30000)
    await expect(f.run()).rejects.toThrow(); expect(f.fetcher).not.toHaveBeenCalled()
  })
  it('cancels a stalled Identity request promptly without waiting for its ignored abort', async () => {
    const f = await setup({ pause: true }); const result = f.run(); const rejected = expect(result).rejects.toThrow()
    await vi.waitFor(() => expect(f.fetcher).toHaveBeenCalledOnce()); f.routeAbort.abort(); await rejected
  })
})
