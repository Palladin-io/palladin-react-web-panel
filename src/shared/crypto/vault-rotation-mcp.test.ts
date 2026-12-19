import { describe, expect, it } from 'vitest'
import { mcpKeyHandles, openMcpGrantScope, openMcpToolPolicy, sealMcpGrantScope, toBase64Url } from '@palladin/crypto'
import { MCP_SCOPE, mcpMemberSecret, mcpVector } from '../../test/mcp-fixture'
import { createdVaultKeys, memberKeyPair } from '../../test/test-keys'
import { openMemberSecret, sealCanonicalEntry } from './entry-protocol'
import { reencryptEntryHead, type RotationKeyring, type RotationPlan } from './vault-rotation'

const { organizationId, vaultId, entryId } = MCP_SCOPE
const GRANT_ID = '3a5e0000-0000-4000-8000-0000000000a1'
const epoch = (vaultKeyVersion: number) => ({ vaultKeyVersion, vdkVersion: vaultKeyVersion, agentMessageKeyVersion: 1, manifestSigningKeyVersion: 1 })
const plan: RotationPlan = {
  scope: { organizationId, vaultId }, memberId: '5e5e5e5e-5e5e-4e5e-8e5e-5e5e5e5e5e5e',
  rotatesVaultKey: true, rotatesVdk: true, rotatesAgentMessage: false, rotatesManifestSigning: false,
  baseMemberKeyGeneration: 1, targetMemberKeyGeneration: 2, baseEpoch: epoch(1), targetEpoch: epoch(2),
}

describe('a Vault key rotation with an MCP server in the Vault', () => {
  it('re-wraps the server so it opens under the new Vault key, while copies of ended grants do not', async () => {
    const [current, target] = await Promise.all([createdVaultKeys({ organizationId, vaultId }), createdVaultKeys({ organizationId, vaultId })])
    const secret = mcpMemberSecret()
    const envelopes = await sealCanonicalEntry({
      organizationId, vaultId, entryId, revision: '3', entryKeyRevision: '1', entryKeyVersion: 1,
      memberIndexRevision: '3', agentDiscoveryRevision: '3', vaultKeyVersion: 1, vdkVersion: 1, memberKeyGeneration: 1,
    }, secret, current.vaultKey, current.vdk, 1)
    const keyring = { current: { vaultKey: current.vaultKey, vdk: current.vdk }, target: { vaultKey: target.vaultKey, vdk: target.vdk } } as unknown as RotationKeyring

    const rotated = await reencryptEntryHead(keyring, plan, {
      entryId, currentRevision: '3', currentKeyVersion: 1, memberIndex: envelopes.memberIndex, memberSecret: envelopes.memberSecret,
    }, envelopes.entryKey, null)

    const coordinates = { organizationId, vaultId, entryId, revision: '3' }
    const opened = await openMemberSecret(rotated.entryKey, rotated.memberSecret, target.vaultKey, coordinates)
    expect(opened).toEqual(secret)
    await expect(openMemberSecret(rotated.entryKey, rotated.memberSecret, current.vaultKey, coordinates)).rejects.toThrow()
    if (opened.entryType !== 'mcp') throw new Error('MCP server expected')
    const policy = mcpVector('policy')
    expect(openMcpToolPolicy(mcpKeyHandles(opened.content).policyKey,
      { ...MCP_SCOPE, policyRevision: policy.context.revision, stateKeyVersion: 1 }, policy.envelope)).toBeDefined()

    // Palladin ends the grants of a rotated Vault; their members' copies stay under the old Vault key.
    const agent = await memberKeyPair()
    const context = { ...MCP_SCOPE, grantId: GRANT_ID, packageRevision: '1', vaultKeyVersion: 1 }
    const copy = sealMcpGrantScope(current.vaultKey, context, {
      scope: { kind: 'all' }, stateKeyVersion: 1, expiresAt: null,
      recipient: { agentId: '3a5e0000-0000-4000-8000-0000000000c1', agentAccessEpoch: 1, agentKeyVersion: 1, keySuiteId: agent.keySuiteId,
        publicKey: toBase64Url(agent.publicKey) },
    })
    expect(openMcpGrantScope(current.vaultKey, { ...context, stateKeyVersion: 1 }, copy)).toMatchObject({ kind: 'all' })
    expect(() => openMcpGrantScope(target.vaultKey, { ...context, stateKeyVersion: 1 }, copy)).toThrow()
    for (const keys of [current, target]) { keys.vaultKey.free(); keys.vdk.free(); keys.agentMessagePrivateKey.free() }
  })
})
