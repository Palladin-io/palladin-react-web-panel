import type { SecretKeyHandle } from '@palladin/crypto'

/** Ends a key handle's lifetime (zeroed in the core). Releasing a freed handle is a no-op, so lock and logout never throw. */
export function releaseKey(key: SecretKeyHandle | null | undefined): void {
  try { key?.free() } catch { /* already freed */ }
}
