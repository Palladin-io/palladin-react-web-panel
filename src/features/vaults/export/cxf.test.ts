import type { PasskeyContentV1 } from '@palladin/crypto'
import { describe, expect, it } from 'vitest'
import { parseText } from '../import'
import { passkeyFields } from '../import/passkey'
import { ENTRY_TYPE_CREDENTIAL, ENTRY_TYPE_KEY, ENTRY_TYPE_PASSKEY } from '../types'
import { passkeySecret } from '../vault-test-fixtures'
import { toCxfJson } from './cxf'

const passkey = passkeyFields(passkeySecret(-7).content as PasskeyContentV1)
const vaults = [{ id: 'vault', name: 'Work', entries: [
  { id: '11111111-1111-4111-8111-111111111111', name: 'Example login', type: ENTRY_TYPE_CREDENTIAL, username: 'alice',
    password: 'pw', url: 'https://login.example.com', notes: 'desk',
    totp: 'otpauth://totp/Example:alice?secret=JBSWY3DPEHPK3PXP&issuer=Example&algorithm=SHA1&digits=6&period=30' },
  { id: '22222222-2222-4222-8222-222222222222', name: 'Example passkey', type: ENTRY_TYPE_PASSKEY, notes: 'first', passkey },
  { id: '33333333-3333-4333-8333-333333333333', name: 'Deploy key', type: ENTRY_TYPE_KEY, value: 'key-secret' },
] }]

describe('CXF export', () => {
  it('writes a CXF 1.0 header with one item per login and passkey, and nothing else', () => {
    const file = JSON.parse(toCxfJson(vaults, new Date('2026-12-20T10:00:00Z')))
    expect(file).toMatchObject({ version: { major: 1, minor: 0 }, exporterRpId: 'palladin.io', timestamp: 1_797_760_800 })
    const [account] = file.accounts
    expect(account.items.map((item: { title: string }) => item.title)).toEqual(['Example login', 'Example passkey'])
    expect(JSON.stringify(file)).not.toContain('key-secret')
    expect(account.items[0].credentials).toEqual([
      { type: 'basic-auth', username: { fieldType: 'string', value: 'alice' }, password: { fieldType: 'concealed-string', value: 'pw' } },
      { type: 'totp', secret: 'JBSWY3DPEHPK3PXP', period: 30, digits: 6, algorithm: 'sha1', issuer: 'Example' },
      { type: 'note', content: { fieldType: 'string', value: 'desk' } },
    ])
    expect(account.items[1].credentials[0]).toEqual({
      type: 'passkey', credentialId: passkey.credentialId, rpId: passkey.rpId, username: passkey.username,
      userDisplayName: passkey.userDisplayName, userHandle: passkey.userHandle, key: passkey.privateKey,
      fido2Extensions: passkey.fido2Extensions,
    })
  })

  it('writes a TOTP set up as a custom field and leaves previous versions out', () => {
    const totp = { secret: 'KRSXG5CTMVRXEZLU', algorithm: 'SHA256' as const, digits: 8, period: 60, issuer: 'Panel' }
    const file = JSON.parse(toCxfJson([{ id: 'vault', name: 'Work', entries: [
      { id: 'login', name: 'Panel 2FA', type: ENTRY_TYPE_CREDENTIAL, username: 'bob', password: 'pw',
        customFields: [{ id: 'f1', label: 'Authenticator', type: 'totp', value: totp }] },
      { id: 'login', name: 'Panel 2FA', type: ENTRY_TYPE_CREDENTIAL, username: 'bob', password: 'old', historical: true },
    ] }]))
    const items = file.accounts[0].items
    expect(items).toHaveLength(1)
    expect(items[0].credentials).toContainEqual(
      { type: 'totp', secret: 'KRSXG5CTMVRXEZLU', period: 60, digits: 8, algorithm: 'sha256', issuer: 'Panel' })
    expect(JSON.stringify(file)).not.toContain('"old"')
  })

  it('imports back as the same logins and passkeys', () => {
    const result = parseText(toCxfJson(vaults))
    expect(result.format).toBe('cxf-json')
    expect(result.entries).toEqual([
      expect.objectContaining({ type: ENTRY_TYPE_CREDENTIAL, label: 'Example login', username: 'alice', password: 'pw', notes: 'desk' }),
      expect.objectContaining({ type: ENTRY_TYPE_PASSKEY, label: 'Example passkey', notes: 'first', passkey: expect.objectContaining({
        credentialId: passkey.credentialId, rpId: passkey.rpId, userHandle: passkey.userHandle, privateKey: passkey.privateKey,
        algorithm: passkey.algorithm, fido2Extensions: passkey.fido2Extensions,
      }) }),
    ])
    expect(result.skipped.count).toBe(0)
  })
})
