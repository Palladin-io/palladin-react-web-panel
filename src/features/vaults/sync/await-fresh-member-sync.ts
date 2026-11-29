import { useMemberSyncStore } from './member-sync-store'

export const FRESH_MEMBER_SYNC_TIMEOUT_MS = 30_000

/**
 * Requests a member sync and resolves true only when a run that began after this call
 * completes successfully. A failed run, a run that began earlier or a timeout resolves
 * false, so callers never decide from cached or partially synchronized state.
 */
export function awaitFreshMemberSync(timeoutMs = FRESH_MEMBER_SYNC_TIMEOUT_MS): Promise<boolean> {
  const startRun = useMemberSyncStore.getState().syncRun
  return new Promise((resolve) => {
    let unsubscribe = () => {}
    const timer = window.setTimeout(() => finish(false), timeoutMs)
    function finish(fresh: boolean) {
      window.clearTimeout(timer)
      unsubscribe()
      resolve(fresh)
    }
    unsubscribe = useMemberSyncStore.subscribe((state) => {
      if (state.completedSyncRun > startRun) finish(true)
      else if (state.status === 'error' && state.syncRun > startRun) finish(false)
    })
    useMemberSyncStore.getState().retry()
  })
}
