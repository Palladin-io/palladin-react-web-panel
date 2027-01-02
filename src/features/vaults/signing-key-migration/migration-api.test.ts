import { beforeEach, describe, expect, it, vi } from 'vitest'

const get = vi.hoisted(() => vi.fn())
vi.mock('../../../shared/api/client', () => ({ api: { get } }))

import { getVaultSigningKeyMigrationSource } from './migration-api'

const id = '0c0c0c0c-0c0c-4c0c-8c0c-0c0c0c0c0c0c'
const signedPackage = {
  contractVersion: 1, organizationId: id, vaultId: id, grantId: id, agentId: id, agentAccessEpoch: 3, scriptEntryId: id,
  scriptRevision: '7', packageRevision: '8', recipientAgentKeyVersion: 2, recipientAgentKeyFingerprint: 'recipient',
  vaultSigningKeyVersion: 1, vaultSigningKeyFingerprint: 'signing', manifestDigest: 'digest',
  scopes: [{ entryId: id, entryRevision: '7', isScript: true }], encodedPackageCiphertext: 'ciphertext', producerSignature: 'signature',
}

function answer(scriptExecutionPackage: unknown) {
  get.mockReturnValue({ json: async () => ({
    manifestSigningKeyVersion: 1, signatureSuiteId: 'palladin-ed25519-v1', discoveryAgents: [], fullGrants: [],
    scriptExecutionGrants: [{ grantId: id, agentId: id, publicKey: 'AAAA', keySuiteId: 'palladin-xwing-v1', recipientKeyVersion: 2, scriptExecutionPackage }],
  }) })
}

describe('getVaultSigningKeyMigrationSource', () => {
  beforeEach(() => get.mockReset())

  it('keeps exactly the signed fields of a stored Script package', async () => {
    answer({ ...signedPackage, wrapperSuiteId: null, signatureSuiteId: null, futureHint: true })
    const source = await getVaultSigningKeyMigrationSource(id)
    expect(source.scriptExecutionGrants[0].scriptExecutionPackage).toEqual(signedPackage)
    expect(source.scriptExecutionGrants[0].scriptExecutionPackage).not.toHaveProperty('wrapperSuiteId')
  })

  it.each(['producerSignature', 'encodedPackageCiphertext', 'recipientAgentKeyFingerprint'])('rejects a package without %s', async (field) => {
    answer({ ...signedPackage, [field]: undefined })
    await expect(getVaultSigningKeyMigrationSource(id)).rejects.toThrow()
  })
})
