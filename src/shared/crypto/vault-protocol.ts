import {
  deriveRecipientPublicKey, openMemberVaultKeyHandle, openVaultProjectionHandle, RECIPIENT_KEY_KIND, wipe,
  type EncryptedVaultProjection, type KeyWrapperRecipient, type MemberVaultKeyEnvelopeContract,
  type OpenVaultProjectionHandleResult, type RecipientPrivateKey, type SecretKeyHandle, openVaultDerivedKey,
  type KeyInput, type VaultEnvelopeContract,
} from '@palladin/crypto'

export {
  sealMemberVaultMetadata, type EncryptedVaultProjection,
} from '@palladin/crypto'

// The public key is recomputed from this client's own private key, so the wrapper fingerprint binds to it.
async function withMemberRecipient<T>(
  memberKey: RecipientPrivateKey,
  envelope: MemberVaultKeyEnvelopeContract,
  operation: (recipient: KeyWrapperRecipient) => Promise<T>,
): Promise<T> {
  const publicKey = await deriveRecipientPublicKey(memberKey.keySuiteId, memberKey.privateKey)
  try {
    return await operation({
      keySuiteId: memberKey.keySuiteId,
      keyKind: RECIPIENT_KEY_KIND.memberEncryption,
      keyVersion: envelope.wrappedVaultKey.descriptor.recipientKeyVersion,
      publicKey,
      privateKey: memberKey.privateKey,
    })
  } finally {
    wipe(publicKey)
  }
}

/** The Vault key as a core handle owned by the caller. */
export async function openMemberVaultKey(
  envelope: MemberVaultKeyEnvelopeContract,
  memberKey: RecipientPrivateKey,
): Promise<SecretKeyHandle> {
  return withMemberRecipient(memberKey, envelope, (recipient) => openMemberVaultKeyHandle(envelope, recipient))
}

/** A Vault from the sync summary carries no outer `metadataRevision`. */
export type VaultProjectionInput = Omit<EncryptedVaultProjection, 'metadataRevision'> & { metadataRevision?: string }

export async function openVaultProjection(
  vault: VaultProjectionInput,
  memberKey: RecipientPrivateKey,
  memberId: string,
): Promise<OpenVaultProjectionHandleResult> {
  // Without an outer revision the metadata envelope's own revision stands in for it, which is the
  // check the web never had. Pending a core/backend decision on the sync summary authority.
  const projection = { ...vault, metadataRevision: vault.metadataRevision ?? vault.memberVaultMetadata.descriptor.resourceRevision }
  return withMemberRecipient(memberKey, vault.memberVaultKey,
    (recipient) => openVaultProjectionHandle(projection, recipient, memberId))
}

/** The Vault Discovery key as a core handle; organization, Vault and VDK version come from the outer Vault. */
export async function openVaultDiscoveryKey(
  vault: {
    id: string
    organizationId: string
    currentKeyEpoch: { vdkVersion: number }
    discoveryKey: VaultEnvelopeContract<{ wrappingVaultKeyVersion: number }>
  },
  vaultKey: KeyInput,
): Promise<SecretKeyHandle> {
  return openVaultDerivedKey(vault.discoveryKey, vaultKey, {
    organizationId: vault.organizationId, vaultId: vault.id, keyVersion: vault.currentKeyEpoch.vdkVersion,
  }, 'vault-discovery-key')
}
