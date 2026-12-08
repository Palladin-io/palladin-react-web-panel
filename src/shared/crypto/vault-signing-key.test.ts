import { describe, expect, it } from 'vitest'
import fixture from './fixtures/client-signing-keys-v1/fixture.json'
import { AGENT_WRAPPED_VAULT_KEY_SIGNATURE_DOMAIN, signAgentWrappedVaultKey, verifyAgentWrappedVaultKey, type AgentWrappedVaultKeyContract } from './key-wrapper'
import { SCRIPT_EXECUTION_PACKAGE_SIGNATURE_DOMAIN } from './script-execution'
import {
  openedVaultSigningKey,
  signVaultSigningKeyContinuity,
  verifyProducerSignature,
  VaultSigningKeyMismatchError,
} from './vault-signing-key'

type VaultKeyVersion = keyof typeof fixture.vaultKeys
const privateKey = (version: VaultKeyVersion) => Uint8Array.from(Buffer.from(fixture.vaultPrivateKeysHex[version], 'hex'))
const openKey = (version: VaultKeyVersion) => openedVaultSigningKey(fixture.vaultKeys[version], privateKey(version))
type ProducerObject = Parameters<typeof verifyProducerSignature>[2]
type SigningKeyPublication = (typeof fixture.vaultKeys)['1']
// AgentWrappedVaultKey verifies with the frozen null canonicalization; packages carry only direct transport fields.
const VERIFIERS: Record<string, (publication: SigningKeyPublication, object: ProducerObject) => Promise<void>> = {
  agentWrappedVaultKey: (publication, object) =>
    verifyAgentWrappedVaultKey(publication, object as unknown as AgentWrappedVaultKeyContract),
  scriptExecutionPackage: (publication, object) =>
    verifyProducerSignature(publication, SCRIPT_EXECUTION_PACKAGE_SIGNATURE_DOMAIN, object),
}

describe('Vault signing key (client-signing-keys v1 vectors)', () => {
  it('opens each generation only with the suite of its publication', async () => {
    for (const version of ['1', '2', '3'] as const) {
      await expect(openKey(version)).resolves.toMatchObject({ publication: fixture.vaultKeys[version] })
    }
    await expect(openedVaultSigningKey(fixture.vaultKeys['2'], privateKey('3'))).rejects.toBeInstanceOf(VaultSigningKeyMismatchError)
    await expect(openedVaultSigningKey({ ...fixture.vaultKeys['2'], signatureSuiteId: 'palladin-ed25519-v1' }, privateKey('2')))
      .rejects.toBeInstanceOf(VaultSigningKeyMismatchError)
    await expect(openedVaultSigningKey({ ...fixture.vaultKeys['2'], keyKind: 2 }, privateKey('2')))
      .rejects.toBeInstanceOf(VaultSigningKeyMismatchError)
  })

  it('reproduces the Ed25519 continuity proof of the migration vector', async () => {
    const [, migrated] = fixture.vaultChain
    const signature = await signVaultSigningKeyContinuity(fixture.scope, await openKey('1'), fixture.vaultKeys['2'])
    expect(signature).toBe(migrated.continuitySignature)
    await expect(signVaultSigningKeyContinuity(fixture.scope, await openKey('1'), fixture.vaultKeys['3']))
      .rejects.toBeInstanceOf(VaultSigningKeyMismatchError)
  })

  it.each(fixture.vectors.filter((vector) => vector.kind in VERIFIERS).map((vector) => [vector.name, vector] as const))(
    'accepts producer vector %s', async (_name, vector) => {
      const publication = fixture.vaultKeys[String(vector.vaultKeyVersion) as VaultKeyVersion]
      await VERIFIERS[vector.kind](publication, vector.object as unknown as ProducerObject)
    })

  it.each(fixture.negative.filter((vector) => vector.kind in VERIFIERS).map((vector) => [vector.name, vector] as const))(
    'rejects producer vector %s', async (_name, vector) => {
      const publication = fixture.vaultKeys[String(vector.vaultKeyVersion) as VaultKeyVersion]
      await expect(VERIFIERS[vector.kind](publication, vector.object as unknown as ProducerObject)).rejects.toThrow()
    })

  it('signs the successor AgentWrappedVaultKey with the hybrid suite and never in the frozen format', async () => {
    const vector = fixture.vectors.find((candidate) => candidate.name === 'agentWrappedVaultKey-hybrid')!
    const expected = vector.object as unknown as AgentWrappedVaultKeyContract
    const signed = await signAgentWrappedVaultKey(expected.wrappedVaultKey, await openKey('2'))
    const { producerSignature, ...unsigned } = signed
    expect({ ...unsigned, producerSignature: expected.producerSignature }).toEqual(expected)
    await verifyProducerSignature(fixture.vaultKeys['2'], AGENT_WRAPPED_VAULT_KEY_SIGNATURE_DOMAIN, { ...unsigned, producerSignature })
    await expect(signAgentWrappedVaultKey(expected.wrappedVaultKey, await openKey('1')))
      .rejects.toBeInstanceOf(VaultSigningKeyMismatchError)
  })
})
