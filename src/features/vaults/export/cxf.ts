import { parseOtpauthUri } from '@palladin/crypto'
import { ENTRY_TYPE_CREDENTIAL, ENTRY_TYPE_PASSKEY, isTotpField } from '../types'
import type { ExportEntry, ExportVault } from './serializers'

/** CXF 1.0 carries logins and passkeys; every other Entry type is left out of this file. */
export function isCxfEntry(entry: Pick<ExportEntry, 'type'>): boolean {
  return entry.type === ENTRY_TYPE_CREDENTIAL || entry.type === ENTRY_TYPE_PASSKEY
}

/** CXF has no versions and requires a unique item id, so only the current revision is written. */
function isCurrentCxfEntry(entry: ExportEntry): boolean {
  return isCxfEntry(entry) && !entry.historical
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

function textId(value: string): string {
  return base64Url(new TextEncoder().encode(value))
}

function field(value: string, fieldType: 'string' | 'concealed-string' = 'string') {
  return { fieldType, value }
}

function seconds(instant: string | null | undefined): number | undefined {
  const time = instant ? Date.parse(instant) : Number.NaN
  return Number.isNaN(time) ? undefined : Math.floor(time / 1000)
}

function loginCredentials(entry: ExportEntry): unknown[] {
  const credentials: unknown[] = []
  if (entry.username || entry.password) {
    credentials.push({
      type: 'basic-auth',
      ...(entry.username ? { username: field(entry.username) } : {}),
      ...(entry.password ? { password: field(entry.password, 'concealed-string') } : {}),
    })
  }
  // A login's authenticator is either the native TOTP or a TOTP custom field set up in the panel.
  const totps = [
    ...(entry.totp ? [parseOtpauthUri(entry.totp)] : []),
    ...(entry.customFields ?? []).flatMap((field) => isTotpField(field) ? [field.value] : []),
  ]
  for (const totp of totps) {
    if (!totp) continue
    credentials.push({
      type: 'totp', secret: totp.secret, period: totp.period, digits: totp.digits,
      algorithm: totp.algorithm.toLowerCase(), ...(totp.issuer ? { issuer: totp.issuer } : {}),
    })
  }
  return credentials
}

function passkeyCredential(entry: ExportEntry): unknown {
  const passkey = entry.passkey!
  return {
    type: 'passkey', credentialId: passkey.credentialId, rpId: passkey.rpId, username: passkey.username,
    userDisplayName: passkey.userDisplayName ?? passkey.username, userHandle: passkey.userHandle ?? '',
    key: passkey.privateKey, ...(passkey.fido2Extensions ? { fido2Extensions: passkey.fido2Extensions } : {}),
  }
}

/** FIDO CXF 1.0 JSON of the logins and passkeys in `vaults`, one item per Entry. */
export function toCxfJson(vaults: ExportVault[], now = new Date()): string {
  const items = vaults.flatMap((vault) => vault.entries.filter(isCurrentCxfEntry).map((entry) => {
    const credentials = entry.type === ENTRY_TYPE_PASSKEY ? [passkeyCredential(entry)] : loginCredentials(entry)
    if (entry.notes) credentials.push({ type: 'note', content: field(entry.notes) })
    const url = entry.type === ENTRY_TYPE_PASSKEY ? `https://${entry.passkey!.rpId}` : entry.url
    const createdAt = seconds(entry.passkey?.createdAt)
    return {
      id: textId(entry.id ?? `${vault.id}:${entry.name}`),
      ...(createdAt === undefined ? {} : { creationAt: createdAt }),
      title: entry.name,
      ...(url ? { scope: { urls: [url], androidApps: [] } } : {}),
      credentials,
    }
  }))
  return JSON.stringify({
    version: { major: 1, minor: 0 },
    exporterRpId: 'palladin.io',
    exporterDisplayName: 'Palladin',
    timestamp: Math.floor(now.getTime() / 1000),
    accounts: [{ id: textId('palladin'), username: '', email: '', collections: [], items }],
  }, null, 2)
}

/** One passkey as a CXF 1.0 file: what its copy button puts on the clipboard, importable like a CXF export. */
export function toCxfPasskeyJson(name: string, passkey: NonNullable<ExportEntry['passkey']>, notes?: string): string {
  return toCxfJson([{ id: 'passkey', name: '', entries: [
    { id: passkey.credentialId, name, type: ENTRY_TYPE_PASSKEY, passkey, ...(notes ? { notes } : {}) },
  ] }])
}
