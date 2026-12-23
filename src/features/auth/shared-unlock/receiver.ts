import { queryClient } from '../../../shared/api/query-client'
import { deviceSecretKeyStatus } from '../device-secret-key-status'
import { combineAbortSignals } from '../../../shared/lib/combine-abort-signals'
import type { SharedUnlockContext } from '@palladin/crypto'
import { releaseKey } from '../../../shared/crypto/key-lifetime'
import { SharedUnlockAuthorizationRetiredError } from './expiry-store'
import { createSharedUnlockReceiverCrypto } from '../../../shared/crypto/shared-unlock-receiver'
import type { SharedUnlockKeys } from '../../../shared/crypto/shared-unlock-keys'
import { env } from '../../../shared/lib/env'
import { ABSOLUTE_TIMEOUT_MS, sessionDeadline, unlockLimits } from '../lib/session-limits'
import { captureClientSessionGeneration, clientSessionGenerationMatches } from '../session/client-session'
import { captureManualUnlockFence } from '../session/manual-unlock-attempt'
import { useAuthStore } from '../stores/auth-store'
import { SharedUnlockApi, SharedUnlockApiError } from './api'
import type { SharedUnlockAuthorization, SharedUnlockCommit, SharedUnlockOperation } from './api-types'
import { notifySharedUnlockCompleted } from './completion-toast'

/** Independently established browser/document + selected account/local-link authority.
 * The browser adapter must invalidate assertCurrent on OFF/revoke/navigation/peer loss.
 * Do not build this object from the operation or encrypted envelope being checked. */
export interface SharedUnlockReceiverRoute {
  readonly apiUrl: string
  readonly binding: Pick<SharedUnlockContext, 'accountId' | 'organizationId' | 'apiOrigin' | 'webOrigin'
    | 'extensionId' | 'documentBinding' | 'webGeneration' | 'extensionGeneration' | 'linkId' | 'linkEpoch' | 'preferenceRevision'>
  assertCurrent(): void
  confirmLocalLink?(session: { apiUrl: string; userId: string; accessToken: string; sessionId: string },
    authorizationSequence: number, signal: AbortSignal, assertOwnCurrent: () => void): Promise<void>
  /** Adapter holds local denial locks until this synchronous callback returns. */
  publishWithLocalGuards(sequence: number, deadlineMs: number, hardDeadlineMs: number,
    publish: (deadlineMs: number) => void): Promise<void>
  assertFreshAuthorization?(sequence: number, deadlineMs: number, hardDeadlineMs: number): Promise<void | number>
}

/** Internal completion metadata for inherited authority/UI; not a wire ACK. */
export interface SharedUnlockReceived {
  readonly operationId: string
  readonly authorizationId: string
  readonly authorizationSequence: number
  readonly cryptoSessionGeneration: number
}

/** Protocol session-api.md: ACK identifies only operation and exact generations. */
export interface SharedUnlockAcknowledgement {
  readonly operationId: string
  readonly webGeneration: string
  readonly extensionGeneration: string
}

export type SharedUnlockInstalled = (authorization: SharedUnlockAuthorization, generation: string, assertOwnCurrent: () => void) => void;

export async function beginSharedUnlockReceiver(route: SharedUnlockReceiverRoute,
  api = new SharedUnlockApi((...args) => fetch(...args), () => env.apiUrl), onInstalled?: SharedUnlockInstalled) {
  const apiUrl = route.apiUrl
  const binding = { ...route.binding }
  let previous: ReturnType<typeof useAuthStore.getState> | null = useAuthStore.getState()
  const clientGeneration = captureClientSessionGeneration()
  const manualCurrent = captureManualUnlockFence()
  const abort = new AbortController()
  let closed = false
  let started = false
  let completed = false
  let installedGeneration: number | null = null
  let issued: SharedUnlockCommit | null = null
  let keys: SharedUnlockKeys | null = null
  let cryptoReceiver: Awaited<ReturnType<typeof createSharedUnlockReceiverCrypto>> | null = null
  let cleanup: Promise<void> | null = null
  let releaseListeners = () => {}
  const deadline = Date.now() + 30000
  const reject = () => { throw new SharedUnlockApiError('cancelled') }
  const assertCurrent = () => {
    if (closed || abort.signal.aborted || !clientSessionGenerationMatches(clientGeneration)
      || !manualCurrent() || env.apiUrl !== apiUrl || Date.now() >= deadline) reject()
    const initial = previous
    if (!initial) throw new SharedUnlockApiError('cancelled')
    route.assertCurrent()
    const current = useAuthStore.getState()
    if (installedGeneration === null) {
      if (!current.isVaultLocked || current.masterKey || current.privateKey
        || current.cryptoSessionGeneration !== initial.cryptoSessionGeneration
        || current.userId !== initial.userId || current.accessToken !== initial.accessToken
        || current.sessionId !== initial.sessionId
        || (current.userId !== null && current.userId !== binding.accountId)) reject()
    } else if (current.cryptoSessionGeneration !== installedGeneration || current.isVaultLocked
      || current.userId !== binding.accountId || !current.unlockLimits
      || Date.now() >= sessionDeadline(current.unlockLimits)) reject()
    // Reentrant route observers cannot invalidate local generations unnoticed.
    if (closed || abort.signal.aborted || env.apiUrl !== apiUrl || Date.now() >= deadline
      || !clientSessionGenerationMatches(clientGeneration) || !manualCurrent()) reject()
  }
  const assertBinding = (context: SharedUnlockContext) => {
    assertCurrent()
    if (context.direction !== 'extension-to-web' || context.apiOrigin !== new URL(apiUrl).origin) reject()
    for (const key of Object.keys(binding) as (keyof typeof binding)[]) if (context[key] !== binding[key]) reject()
  }
  const revoke = () => {
    if (issued && !completed && !cleanup) cleanup = api.revokeIssuedSession(apiUrl, issued.session)
    return cleanup ?? Promise.resolve()
  }
  const cancel = () => {
    if (completed) { abort.abort(); return }
    closed = true
    previous = null
    releaseListeners()
    abort.abort()
    cryptoReceiver?.dispose()
    if (keys) { releaseKey(keys.masterKey); releaseKey(keys.privateKey) }
    void revoke()
  }
  const timeout = setTimeout(cancel, 30000)
  const unsubscribe = useAuthStore.subscribe((current, before) => {
    // The install action advances crypto generation itself; its final guard
    // distinguishes our publication from synchronous lock/logout/new login.
    if (completed && (current.cryptoSessionGeneration !== installedGeneration || current.isVaultLocked
      || current.userId !== binding.accountId)) abort.abort()
    else if (current.isVaultLocked && current.cryptoSessionGeneration !== before.cryptoSessionGeneration) cancel()
  })
  releaseListeners = () => { clearTimeout(timeout); unsubscribe() }
  const wait = <T>(promise: Promise<T>): Promise<T> => new Promise((resolve, rejectWait) => {
    const cancelled = () => rejectWait(new SharedUnlockApiError('cancelled'))
    if (abort.signal.aborted) cancelled()
    else abort.signal.addEventListener('abort', cancelled, { once: true })
    promise.then(resolve, rejectWait).finally(() => abort.signal.removeEventListener('abort', cancelled))
  })
  try {
    assertCurrent()
    cryptoReceiver = await createSharedUnlockReceiverCrypto(assertCurrent, { allowHttpOrigins: [new URL(apiUrl).origin, binding.webOrigin] })
    assertCurrent()
  } catch (error) { cancel(); clearTimeout(timeout); unsubscribe(); throw error }
  const receiver = cryptoReceiver
  return {
    publicKey: receiver.publicKey,
    proofPublicKey: receiver.proofPublicKey,
    cancel,
    async receive(input: {
      /** Offered on the verified browser channel; Identity consume supplies key authority. */
      operation: SharedUnlockOperation
      /** Source KEM ciphertext from the handoff on the same verified browser route. */
      kemCiphertext: string
      envelope(signal: AbortSignal): Promise<unknown>
      /** Synchronous browser send after the final local/route check; no raw session. */
      device?: (result: SharedUnlockAcknowledgement, receipt: string) => Promise<string>
      acknowledge(result: SharedUnlockAcknowledgement): void
    }): Promise<SharedUnlockReceived> {
      if (started) throw new SharedUnlockApiError('conflict')
      const initial = previous
      if (!initial) throw new SharedUnlockApiError('cancelled')
      started = true
      try {
        assertCurrent()
        const offered = { ...input.operation, context: { ...input.operation.context } }
        assertBinding(offered.context)
        const signature = await receiver.consumeProof(offered, input.kemCiphertext)
        assertCurrent()
        const consumed = await wait(api.consume(apiUrl, offered.context.operationId, signature, abort.signal))
        assertBinding(consumed.context)
        await receiver.acceptIdentity(consumed)
        assertCurrent()
        const envelope = await wait(input.envelope(abort.signal))
        assertCurrent()
        keys = await receiver.open(envelope)
        assertCurrent()
        const commitSignature = await wait(receiver.commitProof())
        assertCurrent()
        const commit = await wait(api.commit(apiUrl, consumed.context.operationId, commitSignature, abort.signal, response => {
          issued = response
          if (closed) void revoke().then(() => { if (issued === response) issued = null })
        }, initial.sessionId))
        assertCurrent()
        await receiver.verifyCommit(commit.context)
        assertBinding(commit.context)
        // Web's own absolute ceiling is terminal for this root. A generic failure
        // would reconnect the channel and repeat the same denied handoff.
        if (Date.now() >= commit.context.unlockedAtMs + ABSOLUTE_TIMEOUT_MS) throw new SharedUnlockAuthorizationRetiredError()
        const effective = unlockLimits(Date.now(), commit.context)
        const persistedDeadline = await wait(route.assertFreshAuthorization?.(commit.authorizationSequence, sessionDeadline(effective), Math.min(effective.absoluteDeadlineMs, effective.offlineDeadlineMs)) ?? Promise.resolve())
        const installedLimits = { ...effective, idleDeadlineMs: Math.min(effective.idleDeadlineMs, persistedDeadline ?? Infinity) }
        assertCurrent()
        await wait(route.confirmLocalLink?.({ apiUrl, userId: commit.session.userId, accessToken: commit.session.accessToken,
          sessionId: commit.session.sessionId }, commit.authorizationSequence, abort.signal, assertCurrent) ?? Promise.resolve())
        assertCurrent()
        const receivedKeys = keys
        await wait(route.publishWithLocalGuards(commit.authorizationSequence, sessionDeadline(installedLimits),
          Math.min(installedLimits.absoluteDeadlineMs, installedLimits.offlineDeadlineMs), deadlineMs => {
            // No await from the final durable reads through publication and its
            // generation checks. A later closing write is a separate operation.
            assertCurrent()
            const limits = { ...installedLimits, idleDeadlineMs: Math.min(installedLimits.idleDeadlineMs, deadlineMs) }
            if (Date.now() >= sessionDeadline(limits)) reject()
            installedGeneration = useAuthStore.getState().installSharedUnlock({
              expected: initial, accountId: binding.accountId, session: commit.session, keys: receivedKeys, limits,
            })
            // The store now owns the key handles.
            keys = null
            assertCurrent()
            completed = true
          }))
        if (installedGeneration === null || !completed) reject()
        const result: SharedUnlockReceived = { operationId: commit.context.operationId,
          authorizationId: commit.authorizationId, authorizationSequence: commit.authorizationSequence,
          cryptoSessionGeneration: installedGeneration! }
        // Verified own receiver root remains usable independently of the Port.
        const ownInstalled = useAuthStore.getState();
        const assertOwnCurrent = () => {
          const current = useAuthStore.getState();
          if (current.cryptoSessionGeneration !== installedGeneration || current.userId !== binding.accountId
            || current.isVaultLocked || current.masterKey !== ownInstalled.masterKey || current.privateKey !== ownInstalled.privateKey
            || !current.unlockLimits || Date.now() >= sessionDeadline(current.unlockLimits)) throw new SharedUnlockApiError('cancelled');
        }
        try {
          onInstalled?.({ authorizationId: commit.authorizationId, sequence: commit.authorizationSequence,
            accountId: binding.accountId, organizationId: binding.organizationId,
            credentialRevision: consumed.keyContext.credentialRevision, privateKeyWrapRevision: consumed.keyContext.privateKeyWrapRevision,
            authorizationVersion: commit.context.authorizationVersion, unlockedAtMs: commit.context.unlockedAtMs,
            idleDeadlineMs: commit.context.idleDeadlineMs, absoluteDeadlineMs: commit.context.absoluteDeadlineMs,
            offlineDeadlineMs: commit.context.offlineDeadlineMs }, binding.webGeneration, assertOwnCurrent);
        } catch { /* Failed sharing adoption does not revoke a completed own session. */ }
        try { assertOwnCurrent(); notifySharedUnlockCompleted() }
        catch { /* Presentation failure or a newer local session cannot undo completion. */ }
        // Local installation + final authority check complete the handoff. ACK
        // only stops peer pending UI; losing it cannot revoke a valid session.
        const ack = { operationId: result.operationId, webGeneration: binding.webGeneration,
          extensionGeneration: binding.extensionGeneration }
        try {
          const receipt = input.device && binding.apiOrigin.startsWith('https://') && binding.webOrigin.startsWith('https://')
            ? await receiver.deviceReceipt(binding.accountId) : null
          if (input.device && receipt) {
            assertOwnCurrent()
            const packet = await input.device(ack, receipt)
            assertCurrent()
            assertOwnCurrent()
            const session = { apiUrl, userId: binding.accountId, sessionId: commit.session.sessionId,
              accessToken: commit.session.accessToken }
            const signal = combineAbortSignals([abort.signal, AbortSignal.timeout(4000)])
            const [preference, state] = await Promise.all([
              api.readPreference(session, signal), api.readSessionState(session, binding.linkId, signal),
            ])
            const link = state.link
            if (!preference.sharedUnlockEnabled || preference.revision !== binding.preferenceRevision
              || state.action !== 'none' || !link || link.state !== 'active' || link.linkId !== binding.linkId
              || link.epoch !== binding.linkEpoch || link.lastInvalidationSequence >= commit.authorizationSequence) reject()
            await receiver.installDevice(packet, binding.accountId, assertOwnCurrent, signal)
            void queryClient.invalidateQueries({ queryKey: deviceSecretKeyStatus(binding.accountId).queryKey, exact: true })
          } else input.acknowledge(ack)
        } catch { /* Device enrollment is optional; the committed session is independent. */ }
        return result
      } finally {
        if (keys) { releaseKey(keys.masterKey); releaseKey(keys.privateKey); keys = null }
        receiver.dispose()
        clearTimeout(timeout)
        unsubscribe()
        if (!completed) {
          cancel()
          const ownIssued = issued as SharedUnlockCommit | null
          if (installedGeneration !== null && ownIssued) {
            // Compare only our newly published lineage. Never undo another login,
            // logout or manual key generation. The old snapshot was locked.
            try {
              useAuthStore.setState(current => {
                if (!clientSessionGenerationMatches(clientGeneration)
                  || (current.cryptoSessionGeneration !== installedGeneration && !current.isVaultLocked)
                  || current.sessionId !== ownIssued.session.sessionId
                  || current.userId !== binding.accountId) return current
                releaseKey(current.masterKey)
                releaseKey(current.privateKey)
                return { ...initial, accessToken: current.accessToken === null ? null : initial.accessToken,
                  cryptoSessionGeneration: current.cryptoSessionGeneration + 1,
                  masterKey: null, privateKey: null, unlockLimits: null, isVaultLocked: true }
              })
            } catch { /* state/key cleanup precedes synchronous observers or persistence */ }
          }
          await revoke()
        }
        // A completed/cancelled receiver must not retain old or issued bearer
        // tokens after it leaves the active operation, even if its handle lives.
        previous = null
        issued = null
      }
    },
  }
}
