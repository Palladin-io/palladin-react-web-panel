import { SecretKeyHandle, wipe, type KeyInput } from '@palladin/crypto'

/**
 * Ends a key's lifetime: a core handle is freed (zeroed in the core), transitional bytes are wiped.
 * Releasing an already freed handle is a no-op, so lock and logout paths never throw.
 */
export function releaseKey(key: KeyInput | null | undefined): void {
  if (key instanceof SecretKeyHandle) {
    try { key.free() } catch { /* already freed */ }
  } else if (key) {
    wipe(key)
  }
}
