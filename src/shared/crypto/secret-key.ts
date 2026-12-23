import {
  declineSharedAccountSecret,
  deleteAccountSecretFromDevice,
  DeviceWrapperError,
  encodeEmergencyKitQr,
  formatSecretKey,
  generateAccountSecret,
  loadAccountSecretFromDevice,
  parseEmergencyKitQr,
  parseSecretKey,
  SecretKeyError,
  storeAccountSecretOnDevice,
} from '@palladin/crypto'

export { DeviceWrapperError, SecretKeyError }

/**
 * The Secret Key (identity v2 Account Secret) is the one key this browser may
 * persist, and only as AES-GCM ciphertext under a non-extractable WebCrypto
 * key (identity-kdf v3 `browserNonExtractableWrapper`). It never reaches the
 * backend, logs or analytics. Sign-out keeps it, like a remembered account;
 * only removing the account from this browser or recovery replaces or deletes it.
 */
export const generateSecretKey = generateAccountSecret

// Best-effort storage under disk pressure is evicted silently, taking the wrapped Secret Key with it.
function requestPersistentStorage(): void {
  void navigator.storage?.persist?.().catch(() => undefined)
}

export async function loadDeviceSecretKey(accountId: string): Promise<Uint8Array | null> {
  const secretKey = await loadAccountSecretFromDevice(accountId)
  if (secretKey) requestPersistentStorage()
  return secretKey
}

export async function storeDeviceSecretKey(accountId: string, secretKey: Uint8Array): Promise<void> {
  await storeAccountSecretOnDevice(accountId, secretKey)
  requestPersistentStorage()
}

/** Explicit removal: a failed delete must surface instead of reporting success. */
export function deleteDeviceSecretKey(accountId: string): Promise<void> {
  return declineSharedAccountSecret(accountId)
}

/** Best effort cleanup after a failed recovery; storage errors are not actionable there. */
export async function forgetDeviceSecretKey(accountId: string): Promise<void> {
  try {
    await deleteAccountSecretFromDevice(accountId)
  } catch {
    // Nothing to delete when storage is unavailable.
  }
}

/** Accepts the typed `PSK2-…` form or the pasted kit QR text for `accountId` only. */
export function parseSecretKeyInput(accountId: string, input: string): Uint8Array {
  const value = input.trim()
  return value.startsWith('palladin-kit:') ? parseEmergencyKitQr(accountId, value) : parseSecretKey(accountId, value)
}

/** Display-only kit values; held in component memory for the kit screen and dropped with it. */
export interface EmergencyKitMaterial {
  email: string
  secretKey: string
  qrPayload: string
}

export function emergencyKitMaterial(accountId: string, email: string, secretKey: Uint8Array): EmergencyKitMaterial {
  return {
    email,
    secretKey: formatSecretKey(accountId, secretKey),
    qrPayload: encodeEmergencyKitQr(accountId, secretKey),
  }
}
