import {
  parseExtensionConnectMessage,
  sealExtensionConnectMaterial,
  wipe,
  type ExtensionConnectEnvelope,
  type ExtensionConnectPanelAuthority,
  type SecretKeyHandle,
} from '@palladin/crypto'
import { loadDeviceSecretKey } from './secret-key'

export { EXTENSION_CONNECT_PROTOCOL } from '@palladin/crypto'
export type { ExtensionConnectEnvelope, ExtensionConnectPanelAuthority }

export type ExtensionConnectInbound = 'request' | 'unavailable' | 'ack'

/** Port messages come from another trust domain: exact contract fields only, checked in the core. */
export function isExtensionConnectMessage(type: ExtensionConnectInbound, message: unknown): boolean {
  try {
    parseExtensionConnectMessage(type, message)
    return true
  } catch {
    return false
  }
}

/**
 * Seals `masterKey || accountSecret` to the extension's one-time key after the core checks that
 * Identity's grant context repeats the panel's own configuration and session (`authority`).
 * The MasterKey stays a borrowed handle; the Secret Key bytes are wiped here.
 */
export async function sealExtensionConnectOffer(
  authority: ExtensionConnectPanelAuthority,
  request: unknown,
  issued: unknown,
  masterKey: SecretKeyHandle,
): Promise<ExtensionConnectEnvelope> {
  const accountSecret = await loadDeviceSecretKey(authority.accountId)
  if (!accountSecret) throw new Error('Secret Key unavailable on this browser')
  try {
    return await sealExtensionConnectMaterial({ authority, request, issued, masterKey, accountSecret })
  } finally {
    wipe(accountSecret)
  }
}
