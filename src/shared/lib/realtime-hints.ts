export type RealtimeHint = 'vault-sync' | 'agent-approved' | 'shared-unlock' | 'reconnected'

type RealtimeHintListener = (hint: RealtimeHint) => void

const listeners = new Set<RealtimeHintListener>()

/**
 * Value-free SignalR hints. They grant no authority: subscribers only schedule
 * reads of authoritative REST state, so a forged or lost hint changes nothing
 * beyond request timing.
 */
export function subscribeRealtimeHints(listener: RealtimeHintListener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function emitRealtimeHint(hint: RealtimeHint): void {
  for (const listener of [...listeners]) {
    // One failing subscriber must not suppress lock propagation to another.
    try { listener(hint) } catch { /* isolated */ }
  }
}
