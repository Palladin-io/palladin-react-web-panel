import { useAuthStore } from '../stores/auth-store'

/** Visibility regain is a repair path only: SignalR hints deliver changes immediately and
 * the backend enforces the preference, so window focus (e.g. leaving DevTools) is ignored. */
export const VISIBILITY_REFRESH_MIN_INTERVAL_MS = 60_000

export function subscribeOwnSessionRefreshTriggers(changed: () => void, now: () => number = Date.now): () => void {
  let lastVisibilityRefresh = now()
  const remove = useAuthStore.subscribe((current, previous) => {
    if (current.userId !== previous.userId || current.cryptoSessionGeneration !== previous.cryptoSessionGeneration
      || current.accessToken !== previous.accessToken || current.sessionId !== previous.sessionId) changed()
  })
  const visible = () => {
    if (document.visibilityState !== 'visible' || now() - lastVisibilityRefresh < VISIBILITY_REFRESH_MIN_INTERVAL_MS) return
    lastVisibilityRefresh = now()
    changed()
  }
  window.addEventListener('online', changed)
  document.addEventListener('visibilitychange', visible)
  return () => { remove(); window.removeEventListener('online', changed); document.removeEventListener('visibilitychange', visible) }
}
