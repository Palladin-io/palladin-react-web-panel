import { sealEntryPlaintexts } from '@palladin/crypto-testing'
import {
  ENVELOPE_PURPOSE, openCurrentMemberSecret, openEntryKey, openMemberIndex,
  openVaultDerivedKey, sealCurrentCanonicalEntry, sealVaultDerivedEnvelope, VAULT_XCHACHA20_POLY1305_V1, type MemberSecretV1, type SecretKeyHandle,
} from '@palladin/crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openMemberVaultKey } from '../../../shared/crypto/vault-protocol'
import {
  reencryptEntryHead, rotationTrialOpen, type RotationEntryHead, type RotationKeyring, type RotationPlan,
} from '../../../shared/crypto/vault-rotation'
import { bankAccountSecret, memberVault, passkeySecret } from '../vault-test-fixtures'

const scope = {
  organizationId: '11111111-1111-4111-8111-111111111111',
  vaultId: '22222222-2222-4222-8222-222222222222',
}
const entryId = '33333333-3333-4333-8333-333333333333'
const expected = { ...scope, entryId, revision: '7' }
const plan = {
  scope, memberId: '44444444-4444-4444-8444-444444444444', rotatesVaultKey: true, rotatesVdk: true,
  baseMemberKeyGeneration: 1, targetMemberKeyGeneration: 2,
  baseEpoch: { vaultKeyVersion: 1, vdkVersion: 1 }, targetEpoch: { vaultKeyVersion: 2, vdkVersion: 2 },
} as RotationPlan
// Synthetic MCP server Entry, as in palladin-protocol contracts/mcp-access/v1.
const mcpSecret = {
  schema: 'palladin.member-secret.v1', memberLabel: 'Synthetic analytics', agentLabel: 'analytics', discoverable: true,
  description: null, icon: null, color: null, entryType: 'mcp',
  agentFieldAccess: {
    memberLabel: 'never', agentLabel: 'discovery', description: 'never', icon: 'never', color: 'never', entryType: 'discovery',
    'mcp.authKind': 'discovery', 'mcp.catalogKey': 'discovery', 'mcp.connection': 'onGrantRuntime', 'mcp.host': 'discovery', notes: 'never',
  },
  content: {
    server: { url: 'https://mcp.example.com/mcp?tenant=1', host: 'mcp.example.com' },
    auth: { kind: 'oauth', issuer: 'https://auth.example.com', resource: 'https://mcp.example.com/mcp?tenant=1', scopes: ['events', 'mcp'],
      preRegisteredClient: null, subject: 'synthetic-user-1', accountLabel: 'synthetic@example.invalid' },
    extraHeaders: [{ name: 'X-Region', value: 'eu' }],
    stateKey: { version: 1, value: 'B2mxL5tB-Lo8Stl2TOcwRLKtJ_HkTPaOlqOAIUHsKNw' },
    catalogKey: { value: 'llw6WvvHu1i69sAtsVCuSLdc7vIr15MvGXC2DbRMoI8' },
    policyKey: { value: 'Epajx542itdMM0wDHt0iSU6KkFgrNi57_imuwhUxT74' },
    signInEntryId: '3a5e0000-0000-4000-8000-0000000000a7', notes: null, customFields: [],
  },
} as unknown as MemberSecretV1
const index = {
  schema: 'palladin.member-index.v1', entryType: 'futureType', memberLabel: 'Future entry', description: null,
  icon: null, color: null, username: 'alice', urlDomain: 'example.com', customIndex: [],
}

async function vaultKeys(keyVersion: number) {
  const bytes = { vaultKey: crypto.getRandomValues(new Uint8Array(32)), vdk: crypto.getRandomValues(new Uint8Array(32)) }
  const { member, memberVaultKey } = await memberVault(bytes.vaultKey, scope)
  const vaultKey = await openMemberVaultKey(memberVaultKey as never, { keySuiteId: member.keySuiteId, keyVersion: 1, privateKey: member.privateKey })
  member.privateKey.free()
  const discoveryKey = await sealVaultDerivedEnvelope(vaultKey, {
    protocolVersion: 2, cryptoSuiteId: VAULT_XCHACHA20_POLY1305_V1, purpose: ENVELOPE_PURPOSE.vaultDiscoveryKeyByVk,
    scope, resourceRevision: '1', keyVersion, memberKeyGeneration: keyVersion, binding: { wrappingVaultKeyVersion: keyVersion },
  }, bytes.vdk)
  const vdk = openVaultDerivedKey(discoveryKey, vaultKey, { ...scope, keyVersion }, 'vault-discovery-key')
  return { bytes, vaultKey, vdk }
}

describe('reencryptEntryHead', () => {
  let current: Awaited<ReturnType<typeof vaultKeys>>
  let target: Awaited<ReturnType<typeof vaultKeys>>
  let keyring: RotationKeyring
  const handles: SecretKeyHandle[] = []
  beforeEach(async () => {
    current = await vaultKeys(1)
    target = await vaultKeys(2)
    handles.push(current.vaultKey, current.vdk, target.vaultKey, target.vdk)
    keyring = { current: { vaultKey: current.vaultKey, vdk: current.vdk }, target: { vaultKey: target.vaultKey, vdk: target.vdk } } as RotationKeyring
  })
  afterEach(() => { handles.splice(0).forEach((handle) => handle.free()) })

  function unknownEntry() {
    const sealed = sealEntryPlaintexts({
      ...scope, entryId, revision: '7', entryKeyRevision: '1', entryKeyVersion: 3, vaultKeyVersion: 1, vdkVersion: 1, memberKeyGeneration: 1,
    }, { memberIndex: index, memberSecret: { entryType: 'futureType', futureField: 'future-secret' } }, current.bytes.vaultKey, {
      agentDiscovery: { schema: 'future-discovery', entryType: 'futureType' }, vaultDiscoveryKey: current.bytes.vdk,
    })
    const head: RotationEntryHead = {
      entryId, currentRevision: '7', currentKeyVersion: 3, memberIndex: sealed.memberIndex, memberSecret: sealed.memberSecret,
    }
    return { sealed, head }
  }

  it('rotates an Entry of an unknown type unread, keeping its Entry key, so it still lists as unsupported', async () => {
    const { sealed, head } = unknownEntry()
    const rotated = await reencryptEntryHead(keyring, plan, head, sealed.entryKey,
      { sourceRevision: '7', envelope: sealed.agentDiscovery! })

    expect(JSON.stringify(rotated)).not.toContain('future')
    expect(rotated.memberSecret.descriptor).toMatchObject({ resourceRevision: '7', keyVersion: 3, memberKeyGeneration: 2 })
    expect(rotated.agentDiscovery?.descriptor).toMatchObject({ resourceRevision: '7', keyVersion: 2, memberKeyGeneration: 2 })
    const before = openEntryKey(sealed.entryKey, current.vaultKey, { ...scope, entryId })
    const after = openEntryKey(rotated.entryKey, target.vaultKey, { ...scope, entryId })
    expect(after.matches(before)).toBe(true)
    before.free(); after.free()
    await expect(openMemberIndex(rotated.entryKey, rotated.memberIndex, target.vaultKey, expected))
      .resolves.toMatchObject({ entryType: 'unsupported', memberLabel: 'Future entry' })
    await expect(rotationTrialOpen.entryHead(keyring, plan, { entryId, revision: '7' }, rotated)).resolves.toBeUndefined()
  })

  it('rotates an unknown type without Discovery when the rotation leaves the VDK alone', async () => {
    const { sealed, head } = unknownEntry()
    const rotated = await reencryptEntryHead(keyring, plan, head, sealed.entryKey, null)
    expect(rotated.agentDiscovery).toBeNull()
  })

  it('refuses an unknown-type head whose MemberSecret belongs to another Entry key', async () => {
    const { sealed, head } = unknownEntry()
    const other = unknownEntry()
    await expect(reencryptEntryHead(keyring, plan, { ...head, memberSecret: other.sealed.memberSecret }, sealed.entryKey, null))
      .rejects.toThrow()
  })

  it.each([
    ['an ES256 passkey', () => passkeySecret(-7), 'passkey'],
    ['an ML-DSA-65 passkey', () => passkeySecret(-49), 'passkey'],
    ['an MCP server', () => mcpSecret, 'mcp'],
    ['a bank account', bankAccountSecret, 'bankAccount'],
  ] as const)('keeps the keys and every field of %s', async (_name, makeSecret, entryType) => {
    const secret = makeSecret()
    const sealed = await sealCurrentCanonicalEntry({
      ...scope, entryId, revision: '7', entryKeyRevision: '1', entryKeyVersion: 3, vaultKeyVersion: 1, vdkVersion: 1, memberKeyGeneration: 1,
    }, secret, current.vaultKey, current.vdk, 5)
    const rotated = await reencryptEntryHead(keyring, plan, {
      entryId, currentRevision: '7', currentKeyVersion: 3, memberIndex: sealed.memberIndex, memberSecret: sealed.memberSecret,
    }, sealed.entryKey, sealed.agentDiscovery ? { sourceRevision: '7', envelope: sealed.agentDiscovery } : null)

    expect(rotated.memberSecret.descriptor.binding.operation).toBe(5)
    await expect(openCurrentMemberSecret(rotated.entryKey, rotated.memberSecret, target.vaultKey, expected))
      .resolves.toEqual(await openCurrentMemberSecret(sealed.entryKey, sealed.memberSecret, current.vaultKey, expected))
    await expect(openMemberIndex(rotated.entryKey, rotated.memberIndex, target.vaultKey, expected))
      .resolves.toMatchObject({ entryType })
  })
})

