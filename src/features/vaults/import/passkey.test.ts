import { describe, expect, it } from 'vitest'
import { ENTRY_TYPE_CREDENTIAL, ENTRY_TYPE_PASSKEY } from '../types'
import { toPalladinJson } from '../export'
import { parseText } from './detect'

const passkey = (overrides: Record<string, unknown> = {}) => ({
  credentialId: 'credential-1', keyAlgorithm: 'ECDSA', keyCurve: 'P-256', keyValue: 'fixture-key',
  rpId: 'example.com', userHandle: 'user-1', userName: 'alice', creationDate: '2026-03-14T09:00:00.000Z', ...overrides,
})
const bitwarden = (items: unknown[]) => JSON.stringify({ encrypted: false, folders: [], items })

describe('passkey import', () => {
  it('keeps the login and imports its passkey as a separate Entry', () => {
    const result = parseText(bitwarden([{ type: 1, name: 'Example',
      login: { username: 'alice', password: 'fixture-password', fido2Credentials: [passkey()] } }]))
    expect(result.entries.map(({ type, label }) => [type, label])).toEqual([
      [ENTRY_TYPE_CREDENTIAL, 'Example'], [ENTRY_TYPE_PASSKEY, 'Example'],
    ])
    expect(result.entries[1].passkey).toMatchObject({ rpId: 'example.com', username: 'alice', algorithm: -7 })
  })

  it('does not create an empty login for an item that holds only a passkey', () => {
    const result = parseText(bitwarden([{ type: 1, name: 'Example', login: { fido2Credentials: [passkey()] } }]))
    expect(result.entries.map(({ type }) => type)).toEqual([ENTRY_TYPE_PASSKEY])
  })

  it('names every passkey it skips', () => {
    const result = parseText(bitwarden([
      { type: 1, name: 'Old site', login: { fido2Credentials: [passkey({ keyAlgorithm: 'RSASSA-PKCS1-v1_5' })] } },
      { type: 1, name: 'Broken', login: { fido2Credentials: [passkey({ keyValue: '' })] } },
    ]))
    expect(result.entries).toEqual([])
    expect(result.skipped.passkeys).toEqual([
      { label: 'Old site', reason: 'passkeyAlgorithm' }, { label: 'Broken', reason: 'passkeyInvalid' },
    ])
  })

  it('round-trips through the Palladin JSON export', () => {
    const source = { credentialId: 'credential-1', rpId: 'example.com', userHandle: 'user-1', username: 'alice',
      algorithm: -49 as const, privateKey: 'fixture-key', createdAt: '2026-03-14T09:00:00.000Z' }
    const json = toPalladinJson([{ id: 'vault', name: 'Vault',
      entries: [{ name: 'Example', type: ENTRY_TYPE_PASSKEY, notes: 'note', passkey: source }] }])
    expect(parseText(json).entries).toEqual([expect.objectContaining({
      type: ENTRY_TYPE_PASSKEY, label: 'Example', notes: 'note', passkey: source,
    })])
  })
})
