import { secretKeyStep } from './secret-key-step'
import { withSharedUnlockPublicationLocks } from './storage-lock'
import { SharedUnlockReconnectStaging } from './reconnect-staging'
import { sharedUnlockPreferences } from './preference-state-runtime'
import { startSharedUnlockPreferenceMonitor, type SharedUnlockPreferenceMonitorClient } from './preference-monitor'
import { startSharedUnlockReconnectMonitor } from './reconnect-monitor'
import { subscribeOwnSessionRefreshTriggers } from './own-session-refresh-triggers'
import { sharedUnlockPreferenceGate } from "./preference-runtime"
import { sharedUnlockExpiry } from './expiry-runtime'
import { randomBytes, wipe, encodeBase64Url } from '@palladin/crypto'
import { env } from '../../../shared/lib/env'
import { sessionDeadline } from '../lib/session-limits'
import { useAuthStore } from '../stores/auth-store'
import { revalidateBrowserSession } from '../session/browser-session'
import { parseJwtPayload } from '../../../shared/lib/jwt'
import { clearClientSession } from '../session/client-session'
import { startSharedUnlockLinkMonitor } from './link-monitor'
import { SharedUnlockApi, SharedUnlockApiError } from './api'
import { startSharedUnlockBrowserCoordinator } from './browser-coordinator'
import type { SharedUnlockBrowserRoute } from './browser-channel'
import { sharedUnlockLinks as links } from './link-runtime'
import { acceptSharedUnlockPreference, adoptSharedUnlockSource, getSharedUnlockClosingWitness, getSharedUnlockManualLockCheckpoints, getSharedUnlockSourceSnapshot, isManualSharedUnlockPreparing, subscribeSharedUnlockSource } from './manual-source'
import { beginSharedUnlockSource } from './source'
import { beginSharedUnlockReceiver } from './receiver'

export function coordinateSharedUnlockBrowser(route: SharedUnlockBrowserRoute) {
  const api = new SharedUnlockApi((...args) => fetch(...args), () => env.apiUrl)
  const scope = (accountId: string) => ({ accountId, apiUrl: route.apiUrl, webOrigin: route.webOrigin, extensionId: route.extensionId })
  const staging = new SharedUnlockReconnectStaging(route, accountId => coordinator.cancelPending(accountId))
  const admissible = async (accountId: string, linkId: string, receiving = false, linkEpoch?: number) => {
    route.assertCurrent()
    if (sharedUnlockPreferences.isDisabled(scope(accountId)) || !await sharedUnlockPreferenceGate.isAllowed(scope(accountId))) throw new Error("Shared unlock is locally paused")
    route.assertCurrent()
    const marker = await links.adopt(scope(accountId), linkId)
    route.assertCurrent()
    if (marker.pending.length || ((marker.disconnectId || marker.observed?.state === 'revoked') && !(receiving && staging.canStage(marker, linkEpoch)))) throw new Error('Shared unlock local link unavailable')
    return marker
  }
  const nonce = async () => { const bytes = await randomBytes(32); try { return encodeBase64Url(bytes) } finally { wipe(bytes) } }
  const subscribe = (changed: () => void) => {
    const unwatch = useAuthStore.subscribe((own, before) => {
      if (own.sessionRevalidating !== before.sessionRevalidating || own.cryptoSessionGeneration !== before.cryptoSessionGeneration || own.userId !== before.userId
        || own.accessToken !== before.accessToken || own.sessionId !== before.sessionId) changed()
    })
    const unsubscribe = subscribeSharedUnlockSource(changed)
    return () => { unwatch(); unsubscribe() }
  }
  const monitor = startSharedUnlockLinkMonitor(route, {
    nonce, subscribe,
    capture: () => {
      const own = useAuthStore.getState(), root = getSharedUnlockClosingWitness()
      const manualLockCheckpoints = getSharedUnlockManualLockCheckpoints()
      if (!own.userId || !own.accessToken || !own.sessionId) return null
      const abort = new AbortController()
      const check = () => {
        const current = useAuthStore.getState(), authority = getSharedUnlockClosingWitness()
        if (abort.signal.aborted || current.cryptoSessionGeneration !== own.cryptoSessionGeneration || current.isVaultLocked !== own.isVaultLocked
          || current.userId !== own.userId || current.accessToken !== own.accessToken || current.sessionId !== own.sessionId
          || authority?.authorizationId !== root?.authorizationId || authority?.sourceGeneration !== root?.sourceGeneration
          || getSharedUnlockManualLockCheckpoints() !== manualLockCheckpoints) throw new Error('Shared link own root changed')
      }
      const unwatch = subscribe(() => { try { check() } catch { abort.abort() } })
      return { session: { apiUrl: route.apiUrl, userId: own.userId, accessToken: own.accessToken, sessionId: own.sessionId },
        sequence: root?.sequence, manualLockCheckpoints, signal: abort.signal, assertCurrent: check, dispose: () => { unwatch(); abort.abort() } }
    },
    closeSession: async action => {
      if (action === 'logout') await clearClientSession()
      else if (!useAuthStore.getState().isVaultLocked) {
        // Only defer until the manual attempt captures its authenticated closing
        // boundary. Once captured, the monitor must apply every newer lock.
        if (!getSharedUnlockClosingWitness() && getSharedUnlockManualLockCheckpoints() === null && isManualSharedUnlockPreparing()) return
        useAuthStore.getState().lockVault()
      }
    },
  }, links, api)
  const coordinator = startSharedUnlockBrowserCoordinator(route, {
    role: 'web',
    nonce,
    readState: async () => {
      const own = useAuthStore.getState()
      if (!own.isVaultLocked && own.unlockLimits && Date.now() >= sessionDeadline(own.unlockLimits)) own.expireSession()
      const current = useAuthStore.getState(), state = getSharedUnlockSourceSnapshot()
      const status = current.isVaultLocked ? (current.userId ? 'locked' : 'signed-out') : 'unlocked'
      // Withheld during revalidation so its completion publishes a fresh source state.
      const source = status === 'unlocked' && !current.sessionRevalidating && current.userId && !sharedUnlockPreferences.isDisabled(scope(current.userId)) && await sharedUnlockPreferenceGate.isAllowed(scope(current.userId)) && state.authorization?.accountId === current.userId && state.sourceGeneration && state.preference?.sharedUnlockEnabled
        ? { organizationId: state.authorization.organizationId, generation: state.sourceGeneration, sequence: state.authorization.sequence } : null
      return { accountId: current.userId, status, source }
    },
    subscribe: changed => {
      const unsubscribe = subscribe(changed)
      // The manual attempt fenced the previous handoff. Its missing-key result
      // otherwise leaves the same locked/signed-out state deduplicated indefinitely.
      const unsubscribeStep = secretKeyStep.subscribe(step => {
        const own = useAuthStore.getState()
        if (step && own.isVaultLocked && (!own.userId || own.userId === step.accountId)) coordinator.cancelPending(step.accountId)
      })
      return () => { unsubscribeStep(); unsubscribe() }
    },
    selectLink: async (accountId, proposed, direction) => {
      const step = secretKeyStep.getState()
      if (direction === 'receiver' && step && step.accountId !== accountId) throw new Error('Different sign-in account')
      if (!proposed) throw new Error('Extension must select the profile link')
      const existing = await links.read(scope(accountId))
      return (await admissible(accountId, existing?.linkId ?? proposed, direction === 'receiver')).linkId
    },
    prepareSource: async (accountId, organizationId, linkId, signal, assertAttempt) => {
      const assertCurrent = () => { assertAttempt(); sharedUnlockPreferenceGate.assertAllowed(scope(accountId)); sharedUnlockPreferences.assertNotDisabled(scope(accountId)) }
      const own = useAuthStore.getState(), state = getSharedUnlockSourceSnapshot()
      if (own.sessionRevalidating || !own.accessToken || !own.sessionId || own.userId !== accountId || own.isVaultLocked
        || state.authorization?.accountId !== accountId || state.authorization.organizationId !== organizationId || !state.sourceGeneration) throw new Error('Shared unlock source unavailable')
      const wait = <T>(promise: Promise<T>): Promise<T> => new Promise((resolve, reject) => {
        const cancelled = () => reject(new Error('Shared unlock preparation cancelled'));
        if (signal.aborted) cancelled(); else signal.addEventListener('abort', cancelled, { once: true });
        promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancelled));
      });
      const session = { apiUrl: route.apiUrl, userId: accountId, accessToken: own.accessToken, sessionId: own.sessionId }
      const root = state.authorization, generation = state.sourceGeneration
      const check = () => {
        assertCurrent()
        const current = useAuthStore.getState(), authority = getSharedUnlockSourceSnapshot()
        if (current.sessionRevalidating || signal.aborted || current.cryptoSessionGeneration !== own.cryptoSessionGeneration || current.isVaultLocked
          || current.accessToken !== session.accessToken || current.sessionId !== session.sessionId || current.userId !== accountId
          || !current.unlockLimits || Date.now() >= sessionDeadline(current.unlockLimits)
          || authority.authorization?.authorizationId !== root.authorizationId || authority.sourceGeneration !== generation) throw new Error('Shared unlock source changed')
      }
      check(); await wait(route.verifyCurrent()); check()
      const preference = await wait(api.readPreference(session, signal)).catch((error: unknown) => {
        // Rotation republishes own state and starts a fresh attempt. A token that
        // is not expired gets no refresh, so a persistent 401 cannot loop.
        const expiresAt = parseJwtPayload(session.accessToken).exp
        if (error instanceof SharedUnlockApiError && error.code === 'unauthorized'
          && typeof expiresAt === 'number' && Date.now() >= expiresAt * 1000) void revalidateBrowserSession()
        throw error
      }); check()
      acceptSharedUnlockPreference(preference, generation)
      if (!preference.sharedUnlockEnabled) throw new Error('Shared unlock is disabled')
      const marker = await wait(admissible(accountId, linkId)); check()
      let link
      try { link = await wait(api.readLink(session, linkId, signal)) }
      catch (error) {
        if (!(error instanceof SharedUnlockApiError) || error.code !== 'not-found' || marker.observed) throw error
        await wait(admissible(accountId, linkId)); check()
        link = await wait(api.createLink(session, linkId, preference.revision, signal))
      }
      check(); await wait(links.observe(scope(accountId), link)); await wait(admissible(accountId, linkId)); check()
      const active = await wait(api.activate(session, linkId, { authorizationId: root.authorizationId, sourceGeneration: generation,
        expectedRevision: link.revision, expectedPreferenceRevision: preference.revision }, signal))
      check(); await wait(links.observe(scope(accountId), active)); await wait(route.verifyCurrent()); check()
      const latest = await wait(admissible(accountId, linkId)); check()
      if (latest.observed?.revision !== active.revision) throw new Error('Shared unlock link changed')
      return { linkEpoch: active.epoch, preferenceRevision: preference.revision }
    },
    checkReceiver: async (binding, signal) => {
      if (useAuthStore.getState().sessionRevalidating) throw new Error('Browser session is being revalidated')
      const marker = await admissible(binding.accountId, binding.linkId, true, binding.linkEpoch)
      if (signal.aborted || (marker.observed && binding.linkEpoch < marker.observed.epoch)) throw new Error('Shared unlock receiver selection expired')
    },
    source: (binding, signal, assertCurrent) => beginSharedUnlockSource({ apiUrl: route.apiUrl, binding, signal,
      assertCurrent: () => { assertCurrent(); sharedUnlockPreferenceGate.assertAllowed(scope(binding.accountId)); sharedUnlockPreferences.assertNotDisabled(scope(binding.accountId)) } }, api),
    receiver: async (binding, signal, assertCurrent) => {
      const step = secretKeyStep.getState()
      if (step && step.accountId !== binding.accountId) throw new Error('Different sign-in account')
      const marker = await admissible(binding.accountId, binding.linkId, true, binding.linkEpoch); assertCurrent()
      const localLink = staging.capture(marker, binding, links, api)
      return beginSharedUnlockReceiver({ apiUrl: route.apiUrl, binding,
        confirmLocalLink: localLink.confirm,
        // One local publication transaction, after the fresh own Identity read.
        // All writers take their corresponding lock; never perform network IO here.
        publishWithLocalGuards: (sequence, deadlineMs, hardDeadlineMs, publish) =>
          withSharedUnlockPublicationLocks(lease =>
            sharedUnlockPreferenceGate.withAllowed(scope(binding.accountId), () =>
              links.withInstallable(scope(binding.accountId), binding.linkId, binding.linkEpoch, sequence, () =>
                sharedUnlockExpiry.withCheckpoint(scope(binding.accountId), sequence, deadlineMs, hardDeadlineMs, publish, lease), lease), lease)),
        assertFreshAuthorization: (sequence, deadlineMs, hardDeadlineMs) => sharedUnlockExpiry.checkpoint(scope(binding.accountId), sequence, deadlineMs, hardDeadlineMs),
        assertCurrent: () => {
          if (signal.aborted || (secretKeyStep.getState() !== step && (useAuthStore.getState().isVaultLocked || secretKeyStep.getState() !== null)) || useAuthStore.getState().sessionRevalidating) throw new Error('Shared unlock attempt cancelled')
          assertCurrent(); localLink.assertCurrent()
          sharedUnlockPreferenceGate.assertAllowed(scope(binding.accountId))
          sharedUnlockPreferences.assertNotDisabled(scope(binding.accountId))
        } }, api,
      (authorization, generation, assertOwnCurrent) => adoptSharedUnlockSource(authorization, generation,
        { sharedUnlockEnabled: true, revision: binding.preferenceRevision }, () => {
          assertOwnCurrent(); if (env.apiUrl !== route.apiUrl) throw new Error('Shared unlock own environment changed')
        }))
    },
  })
  const unsubscribeGate = sharedUnlockPreferenceGate.subscribe(changed => {
    if (changed.apiUrl === route.apiUrl) coordinator.cancelPending(changed.accountId)
  })
  const unsubscribePreferences = sharedUnlockPreferences.subscribe(change => {
    if (change.scope.apiUrl !== route.apiUrl) return
    try {
      const current = getSharedUnlockSourceSnapshot()
      if (change.preference && current.authorization?.accountId === change.scope.accountId && current.sourceGeneration) {
        acceptSharedUnlockPreference(change.preference, current.sourceGeneration)
      }
    } finally {
      coordinator.cancelPending(change.scope.accountId,
        change.preference?.sharedUnlockEnabled ? change.preference.revision : undefined)
    }
  })
  const preferenceClient: SharedUnlockPreferenceMonitorClient = {
    nonce,
    subscribe: changed => subscribeOwnSessionRefreshTriggers(changed),
    capture: () => {
      const { userId, accessToken, sessionId, cryptoSessionGeneration } = useAuthStore.getState()
      if (!userId || !accessToken || !sessionId) return null
      const abort = new AbortController()
      const check = () => {
        const current = useAuthStore.getState()
        if (abort.signal.aborted || current.userId !== userId || current.cryptoSessionGeneration !== cryptoSessionGeneration
          || current.accessToken !== accessToken || current.sessionId !== sessionId || env.apiUrl !== route.apiUrl) throw new Error('Own preference session changed')
      }
      const unsubscribe = useAuthStore.subscribe(() => { try { check() } catch { abort.abort() } })
      return { session: { apiUrl: route.apiUrl, userId, accessToken, sessionId },
        signal: abort.signal, assertCurrent: check, dispose: () => { unsubscribe(); abort.abort() } }
    },
  }
  const preferenceMonitor = startSharedUnlockPreferenceMonitor(route, preferenceClient, sharedUnlockPreferences, api)
  const reconnectMonitor = startSharedUnlockReconnectMonitor(route, preferenceClient, links, api, accountId => coordinator.cancelPending(accountId), staging)
  return { close: () => { unsubscribeGate(); unsubscribePreferences(); preferenceMonitor.close(); reconnectMonitor.close(); coordinator.close(); monitor.close() } }
}
