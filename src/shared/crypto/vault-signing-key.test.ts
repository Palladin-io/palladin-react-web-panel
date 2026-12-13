import { describe, expect, it } from 'vitest'
import fixture from './fixtures/client-signing-keys-v1/fixture.json'
import {
  AGENT_WRAPPED_VAULT_KEY_SIGNATURE_DOMAIN, signAgentWrappedVaultKey, verifyAgentWrappedVaultKey,
  type AgentWrappedVaultKeyContract, SCRIPT_EXECUTION_PACKAGE_SIGNATURE_DOMAIN, generateHybridVaultSigningKey,
  generateSigningKeyPairHandle, SIGNATURE_SUITE, toBase64Url, verifyProducerSignature, VaultSigningKeyMismatchError,
} from '@palladin/crypto'

type VaultKeyVersion = keyof typeof fixture.vaultKeys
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
    const hybrid = await generateHybridVaultSigningKey(2)
    const signed = await signAgentWrappedVaultKey(expected.wrappedVaultKey, hybrid)
    const { producerSignature, ...unsigned } = signed
    expect(unsigned).toMatchObject({ signatureSuiteId: SIGNATURE_SUITE.ed25519MlDsa65, vaultSigningKeyVersion: 2,
      wrappedVaultKey: expected.wrappedVaultKey })
    await verifyProducerSignature(hybrid.publication, AGENT_WRAPPED_VAULT_KEY_SIGNATURE_DOMAIN, { ...unsigned, producerSignature })
    const ed25519 = await generateSigningKeyPairHandle(SIGNATURE_SUITE.ed25519)
    await expect(signAgentWrappedVaultKey(expected.wrappedVaultKey, { privateKey: ed25519.privateKey, publication: {
      signatureSuiteId: SIGNATURE_SUITE.ed25519, keyKind: 3, keyVersion: 1, publicKey: toBase64Url(ed25519.publicKey) } }))
      .rejects.toBeInstanceOf(VaultSigningKeyMismatchError)
    hybrid.privateKey.free(); ed25519.privateKey.free()
  })
})
