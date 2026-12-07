import { subscribeRealtimeHints } from '../../../shared/lib/realtime-hints'

/** Backstop for a lost SignalR hint; the hint itself only schedules an own Identity read. */
export const SHARED_UNLOCK_REPAIR_INTERVAL_MS = 5 * 60_000

export function subscribeSharedUnlockRefreshHints(request: () => void): () => void {
  return subscribeRealtimeHints(hint => {
    if (hint === 'shared-unlock' || hint === 'reconnected') request()
  })
}
