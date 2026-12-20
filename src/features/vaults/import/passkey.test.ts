import { createPasskey, encodeMemberSecret, parseMemberSecret, toBase64Url, type PasskeyContentV1 } from '@palladin/crypto'
import { toMemberSecret } from '../../../shared/crypto/entry-draft'
import { toImportDraft } from '../use-import-entries'
import type { ParsedEntry } from './types'
import { describe, expect, it } from 'vitest'
import { toPalladinJson } from '../export'
import { ENTRY_TYPE_CREDENTIAL, ENTRY_TYPE_PASSKEY } from '../types'
import { passkeySecret } from '../vault-test-fixtures'
import { parseText } from './index'
import { passkeyFields } from './passkey'

const input = {
  rpId: 'login.example.com', rpName: 'Example', userHandle: 'dXNlci0x', username: 'alice',
  userDisplayName: 'Alice Example', createdAt: '2026-12-16T10:20:30.123Z',
}
const es256 = createPasskey({ ...input, algorithms: [-7] }).content
const mlDsa = createPasskey({ ...input, algorithms: [-49] }).content
/** A CXF credential's PKCS#8 `key` member. */
const withKey = (pkcs8: string) => ({ key: pkcs8 })

function bitwardenPasskey(overrides: Record<string, unknown> = {}) {
  return {
    credentialId: '3a5e0000-0000-4000-8000-0000000000a1', keyType: 'public-key', keyAlgorithm: 'ECDSA', keyCurve: 'P-256',
    keyValue: es256.privateKey, rpId: 'login.example.com', rpName: 'Example', userHandle: 'dXNlci0x', userName: 'alice',
    userDisplayName: 'Alice Example', counter: '0', discoverable: 'true', creationDate: '2026-12-16T10:20:30.123Z',
    ...overrides,
  }
}

function bitwarden(items: unknown[]) {
  return JSON.stringify({ encrypted: false, folders: [], items })
}

describe('passkey import', () => {
  it('imports a Bitwarden login with a passkey as the login and a separate passkey Entry', () => {
    const result = parseText(bitwarden([{
      type: 1, name: 'Example', notes: null,
      login: { username: 'alice', password: 'pw', uris: [{ uri: 'https://login.example.com' }], fido2Credentials: [bitwardenPasskey()] },
    }]))
    expect(result.format).toBe('bitwarden-json')
    expect(result.entries.map((entry) => entry.type)).toEqual([ENTRY_TYPE_CREDENTIAL, ENTRY_TYPE_PASSKEY])
    expect(result.entries[1]).toMatchObject({
      label: 'Example', username: 'alice', url: 'login.example.com',
      passkey: {
        credentialId: 'Ol4AAAAAQACAAAAAAAAAoQ', rpId: 'login.example.com', rpName: 'Example', userHandle: 'dXNlci0x',
        username: 'alice', userDisplayName: 'Alice Example', algorithm: -7, privateKey: es256.privateKey,
        createdAt: '2026-12-16T10:20:30.123Z',
      },
    })
  })

  it('imports a Bitwarden login that holds only a passkey as the passkey', () => {
    const result = parseText(bitwarden([{ type: 1, name: 'Example', login: { username: 'alice', fido2Credentials: [bitwardenPasskey()] } }]))
    expect(result.entries.map((entry) => entry.type)).toEqual([ENTRY_TYPE_PASSKEY])
    expect(result.skipped).toEqual({ count: 0, reasons: {} })
  })

  it('names every Bitwarden passkey it cannot keep, with the reason', () => {
    const result = parseText(bitwarden([{ type: 1, name: 'Example', login: { username: 'alice', fido2Credentials: [
      bitwardenPasskey({ keyAlgorithm: 'RSA', keyCurve: '' }),
      bitwardenPasskey({ counter: '7' }),
      bitwardenPasskey({ keyValue: toBase64Url(new Uint8Array(40)) }),
      bitwardenPasskey({ credentialId: 'not-a-credential-id' }),
    ] } }]))
    expect(result.entries).toEqual([])
    expect(result.skipped.reasons).toEqual({ passkeyAlgorithm: 1, passkeyCounter: 1, passkeyInvalid: 2 })
    expect(result.skipped.passkeys).toEqual([
      { label: 'Example', reason: 'passkeyAlgorithm' }, { label: 'Example', reason: 'passkeyCounter' },
      { label: 'Example', reason: 'passkeyInvalid' }, { label: 'Example', reason: 'passkeyInvalid' },
    ])
  })

  it('imports a CXF item as its login and its passkeys', () => {
    const result = parseText(JSON.stringify({
      version: { major: 1, minor: 0 }, exporterRpId: 'exporter.example', exporterDisplayName: 'Exporter', timestamp: 1_765_000_000,
      accounts: [{ id: 'YQ', username: '', email: '', items: [{
        id: 'aXRlbQ', creationAt: 1_765_000_000, modifiedAt: 1_765_000_000, title: 'Example',
        scope: { urls: ['https://login.example.com'], androidApps: [] },
        credentials: [
          { type: 'basic-auth', username: { fieldType: 'string', value: 'alice' }, password: { fieldType: 'concealed-string', value: 'pw' } },
          { type: 'passkey', credentialId: 'Y3JlZA', rpId: 'login.example.com', username: 'alice', userDisplayName: 'Alice',
            userHandle: 'dXNlci0x', ...withKey(mlDsa.privateKey), fido2Extensions: { hmacCredentials: [] } },
          { type: 'passkey', credentialId: 'b3RoZXI', rpId: 'login.example.com', username: 'alice', userHandle: 'dXNlci0x', key: 'AAAA' },
        ],
      }] }],
    }))
    expect(result.format).toBe('cxf-json')
    expect(result.entries).toHaveLength(2)
    expect(result.entries[0]).toMatchObject({ type: ENTRY_TYPE_CREDENTIAL, username: 'alice', password: 'pw', url: 'https://login.example.com' })
    expect(result.entries[1]).toMatchObject({ type: ENTRY_TYPE_PASSKEY, passkey: {
      credentialId: 'Y3JlZA', algorithm: -49, privateKey: mlDsa.privateKey, fido2Extensions: { hmacCredentials: [] },
      createdAt: new Date(1_765_000_000_000).toISOString(),
    } })
    expect(result.skipped.passkeys).toEqual([{ label: 'Example', reason: 'passkeyInvalid' }])
  })

  it('keeps the notes of a CXF item that holds only a passkey', () => {
    const result = parseText(JSON.stringify({ version: { major: 1, minor: 0 }, accounts: [{ items: [{ title: 'Example', credentials: [
      { type: 'note', content: { fieldType: 'string', value: 'recovery at desk' } },
      { type: 'passkey', credentialId: 'Y3JlZA', rpId: 'login.example.com', username: 'alice', userHandle: 'dXNlci0x', ...withKey(es256.privateKey) },
    ] }] }] }))
    expect(result.entries).toEqual([expect.objectContaining({ type: ENTRY_TYPE_PASSKEY, notes: 'recovery at desk' })])
  })

  it('restores a passkey from a Palladin JSON export with every stored field and its Entry metadata', () => {
    const passkey = passkeyFields(passkeySecret(-49).content as PasskeyContentV1)
    const result = parseText(toPalladinJson([{ id: 'vault', name: 'Vault', entries: [{
      id: 'entry', name: 'Example', type: ENTRY_TYPE_PASSKEY, notes: 'first', passkey,
      description: 'Work account', agentLabel: 'Example login', color: '#60A5FA', discoverable: false,
      customFields: [{ id: 'f1', label: 'Device', type: 'concealed', value: 'kept' }],
    }] }]))
    expect(result.entries).toEqual([expect.objectContaining({
      type: ENTRY_TYPE_PASSKEY, label: 'Example', notes: 'first', passkey, description: 'Work account',
      agentLabel: 'Example login', color: '#60A5FA', hiddenFromAgents: true,
      fields: [expect.objectContaining({ label: 'Device', type: 'concealed', value: 'kept' })],
    })])
  })

  it('never imports an Entry of an unknown type from Palladin JSON as a login', () => {
    const result = parseText(toPalladinJson([{ id: 'vault', name: 'Vault', entries: [
      { name: 'Future', type: 'futureType' as never, username: 'alice', password: 'pw' },
    ] }]))
    expect(result.entries).toEqual([])
    expect(result.skipped.reasons).toEqual({ unsupportedType: 1 })
  })
  it('stores an imported passkey as the core writes it, with its notes', () => {
    const [entry] = parseText(bitwarden([{ type: 1, name: 'Example', notes: 'imported', login: { fido2Credentials: [bitwardenPasskey()] } }])).entries
    const draft = toImportDraft(entry as ParsedEntry)
    const secret = parseMemberSecret(encodeMemberSecret(toMemberSecret({
      label: draft.memberLabel, agentLabel: draft.agentLabel, type: draft.entryType,
      payload: draft.content, policy: draft.policy, vaultId: 'target-vault',
    })))
    expect(secret).toMatchObject({ entryType: 'passkey', memberLabel: 'Example', content: {
      credentialId: 'Ol4AAAAAQACAAAAAAAAAoQ', rpId: 'login.example.com', algorithm: -7, privateKey: es256.privateKey, notes: 'imported',
    } })
  })
})
