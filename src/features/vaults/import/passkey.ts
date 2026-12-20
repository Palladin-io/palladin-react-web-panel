import type { PasskeyContentV1 } from '@palladin/crypto'
import { importPasskeyPrivateKey, type PasskeySkipReason } from '../../../shared/crypto/passkey-import'
import { ENTRY_TYPE_PASSKEY } from '../types'
import type { RawEntry } from './normalize'

/** A passkey as an import carries it: the stored content without notes and custom fields. */
export type ImportedPasskey = Omit<PasskeyContentV1, 'notes' | 'customFields'>

/** The passkey fields of stored content; notes and custom fields travel as for every Entry type. */
export function passkeyFields(content: PasskeyContentV1): ImportedPasskey {
  const fields: Partial<PasskeyContentV1> = { ...content }
  delete fields.notes
  delete fields.customFields
  return fields as ImportedPasskey
}

const BASE64URL = /^[A-Za-z0-9_-]+$/
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function optionalText(value: unknown): string | null {
  return text(value) ?? null
}

function base64Url(value: unknown): string | undefined {
  const candidate = text(value)
  return candidate && BASE64URL.test(candidate) ? candidate : undefined
}

/** RFC 3339 UTC instant, or null when the source has no readable date. */
function instant(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value * 1000).toISOString()
  const candidate = text(value)
  if (!candidate) return null
  const time = Date.parse(candidate)
  return Number.isNaN(time) ? null : new Date(time).toISOString()
}

function skipped(label: string | undefined, reason: PasskeySkipReason): RawEntry {
  return { type: ENTRY_TYPE_PASSKEY, label, unsupported: reason }
}

/** The account and service fields every source names; the key decides what is stored. */
function passkeyEntry(
  label: string | undefined,
  fields: Omit<ImportedPasskey, 'algorithm' | 'privateKey'>,
  encodedKey: unknown,
  notes?: string,
): RawEntry {
  const key = typeof encodedKey === 'string' ? importPasskeyPrivateKey(encodedKey.trim()) : 'passkeyInvalid'
  if (typeof key === 'string') return skipped(label, key)
  if (!fields.credentialId || !fields.rpId) return skipped(label, 'passkeyInvalid')
  return { type: ENTRY_TYPE_PASSKEY, label: label ?? fields.rpId, notes, passkey: { ...fields, ...key } }
}

/** A passkey from a Palladin JSON export: every field it stores. */
export function palladinPasskey(entry: Record<string, unknown>): RawEntry {
  const source = isObject(entry.passkey) ? entry.passkey : {}
  const label = text(entry.name)
  const extensions = isObject(source.fido2Extensions) ? source.fido2Extensions : undefined
  return passkeyEntry(label, {
    credentialId: base64Url(source.credentialId) ?? '',
    rpId: text(source.rpId) ?? '',
    rpName: optionalText(source.rpName),
    userHandle: base64Url(source.userHandle) ?? null,
    username: text(source.username) ?? '',
    userDisplayName: optionalText(source.userDisplayName),
    createdAt: instant(source.createdAt),
    ...(extensions ? { fido2Extensions: extensions } : {}),
  }, source.privateKey, text(entry.notes))
}

/** Bitwarden names its own credential IDs as GUIDs and others as `b64.` + base64url. */
function bitwardenCredentialId(value: unknown): string | undefined {
  const candidate = text(value)
  if (!candidate) return undefined
  if (candidate.startsWith('b64.')) return base64Url(candidate.slice(4))
  if (!GUID.test(candidate)) return undefined
  const bytes = Uint8Array.from(candidate.replaceAll('-', '').match(/../g)!, (pair) => parseInt(pair, 16))
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

/** Each passkey of a Bitwarden login becomes its own Entry named after the login. */
export function bitwardenPasskeys(label: string | undefined, raw: unknown): RawEntry[] {
  if (!Array.isArray(raw)) return []
  return raw.map((item): RawEntry => {
    if (!isObject(item)) return skipped(label, 'passkeyInvalid')
    if (text(item.keyAlgorithm) !== 'ECDSA' || text(item.keyCurve) !== 'P-256') return skipped(label, 'passkeyAlgorithm')
    // A synchronized passkey cannot keep a device counter; a used one would be rejected by the service.
    const counter = text(String(item.counter ?? '0'))
    if (counter !== '0') return skipped(label, 'passkeyCounter')
    return passkeyEntry(label, {
      credentialId: bitwardenCredentialId(item.credentialId) ?? '',
      rpId: text(item.rpId) ?? '',
      rpName: optionalText(item.rpName),
      userHandle: base64Url(item.userHandle) ?? null,
      username: text(item.userName) ?? '',
      userDisplayName: optionalText(item.userDisplayName),
      createdAt: instant(item.creationDate),
    }, item.keyValue)
  })
}

/** A CXF 1.0 passkey credential of an item. */
export function cxfPasskey(label: string | undefined, credential: Record<string, unknown>, createdAt: unknown): RawEntry {
  const extensions = isObject(credential.fido2Extensions) ? credential.fido2Extensions : undefined
  return passkeyEntry(label, {
    credentialId: base64Url(credential.credentialId) ?? '',
    rpId: text(credential.rpId) ?? '',
    rpName: null,
    userHandle: base64Url(credential.userHandle) ?? null,
    username: text(credential.username) ?? '',
    userDisplayName: optionalText(credential.userDisplayName),
    createdAt: instant(createdAt),
    ...(extensions ? { fido2Extensions: extensions } : {}),
  }, credential.key)
}
