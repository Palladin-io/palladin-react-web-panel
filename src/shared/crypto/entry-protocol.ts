import {
  assertEnvelopeScope, deriveVaultSubkey, ENVELOPE_PURPOSE, openCurrentMemberSecret, openVaultEnvelope,
  sealCanonicalCredentialEntry, sealCurrentCanonicalEntry, VAULT_XCHACHA20_POLY1305_V1, wipe,
  type CanonicalEntryEnvelopes, type EmptyBinding, type EntryCryptoCoordinates, type EnvelopeDescriptorContract,
  type ExpectedEntryEnvelopeCoordinates, type VaultEnvelopeContract, type VaultKeyBinding,
} from '@palladin/crypto'
import { parseMemberIndex, type MemberIndexV1, type MemberSecretV1 } from './vault-plaintext'

export type {
  CanonicalEntryEnvelopes, EmptyBinding, EntryCryptoCoordinates, ExpectedEntryEnvelopeCoordinates,
  MemberSecretBinding, VaultKeyBinding,
} from '@palladin/crypto'

export const openMemberSecret = openCurrentMemberSecret

// The package Credential writer keeps the Credential discovery projection; every other type uses the current model.
export async function sealCanonicalEntry(
  coordinates: EntryCryptoCoordinates,
  secret: MemberSecretV1,
  vaultKey: Uint8Array,
  vaultDiscoveryKey: Uint8Array,
  operation: 1 | 2 | 3 | 4 | 5,
): Promise<CanonicalEntryEnvelopes> {
  return secret.entryType === 'credential'
    ? sealCanonicalCredentialEntry(coordinates, secret, vaultKey, vaultDiscoveryKey, operation)
    : sealCurrentCanonicalEntry(coordinates, secret, vaultKey, vaultDiscoveryKey, operation)
}

// @palladin/crypto openMemberIndex parses with the legacy plaintext model; the current-model variant is not published yet.
export async function openMemberIndex(
  entryKey: VaultEnvelopeContract<VaultKeyBinding>,
  envelope: VaultEnvelopeContract<EmptyBinding>,
  vaultKey: Uint8Array,
  expected: ExpectedEntryEnvelopeCoordinates,
): Promise<MemberIndexV1> {
  assertEntryEnvelope(entryKey.descriptor, expected, ENVELOPE_PURPOSE.entryDekByVk)
  assertEntryEnvelope(envelope.descriptor, expected, ENVELOPE_PURPOSE.memberIndex)
  if (entryKey.descriptor.keyVersion !== envelope.descriptor.keyVersion
    || entryKey.descriptor.memberKeyGeneration !== envelope.descriptor.memberKeyGeneration) {
    throw new Error('Entry key and Member Index envelopes do not share the same key coordinates')
  }
  const wrapKey = await derived(vaultKey, entryKey.descriptor)
  try {
    const dek = await openVaultEnvelope(entryKey, wrapKey, {
      wrappingVkVersion: entryKey.descriptor.binding.wrappingVaultKeyVersion,
    })
    try {
      const indexKey = await derived(dek, envelope.descriptor)
      try {
        const bytes = await openVaultEnvelope(envelope, indexKey)
        try { return parseMemberIndex(bytes) } finally { bytes.fill(0) }
      } finally { wipe(indexKey) }
    } finally { wipe(dek) }
  } finally { wipe(wrapKey) }
}

function assertEntryEnvelope(
  descriptor: EnvelopeDescriptorContract<unknown>,
  expected: ExpectedEntryEnvelopeCoordinates,
  purpose: EnvelopeDescriptorContract<unknown>['purpose'],
): void {
  assertEnvelopeScope(descriptor, {
    organizationId: expected.organizationId,
    vaultId: expected.vaultId,
    entryId: expected.entryId,
    purpose,
  })
  if (purpose !== ENVELOPE_PURPOSE.entryDekByVk && descriptor.resourceRevision !== expected.revision) {
    throw new Error('Envelope descriptor does not match the outer Entry revision')
  }
}

async function derived(root: Uint8Array, descriptor: EnvelopeDescriptorContract<unknown>): Promise<Uint8Array> {
  return deriveVaultSubkey(root, {
    protocolVersion: 2, cryptoSuiteId: VAULT_XCHACHA20_POLY1305_V1,
    purpose: descriptor.purpose, organizationId: descriptor.scope.organizationId,
    vaultId: descriptor.scope.vaultId, entryId: descriptor.scope.entryId ?? undefined,
    keyVersion: descriptor.keyVersion, memberKeyGeneration: descriptor.memberKeyGeneration ?? undefined,
  })
}
