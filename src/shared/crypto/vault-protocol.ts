import {
  deriveRecipientPublicKey, openMemberVaultKey as openPackageMemberVaultKey,
  openVaultProjection as openPackageVaultProjection, RECIPIENT_KEY_KIND, wipe,
  type EncryptedVaultProjection, type KeyWrapperRecipient, type MemberVaultKeyEnvelopeContract,
  type OpenVaultProjectionResult, type RecipientPrivateKey,
} from '@palladin/crypto'

export {
  openVaultDerivedEnvelope, sealMemberVaultMetadata, sealVaultDerivedEnvelope, type EncryptedVaultProjection,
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

export async function openMemberVaultKey(
  envelope: MemberVaultKeyEnvelopeContract,
  memberKey: RecipientPrivateKey,
): Promise<Uint8Array> {
  return withMemberRecipient(memberKey, envelope, (recipient) => openPackageMemberVaultKey(envelope, recipient))
}

/** A Vault from the sync summary carries no outer `metadataRevision`. */
export type VaultProjectionInput = Omit<EncryptedVaultProjection, 'metadataRevision'> & { metadataRevision?: string }

export async function openVaultProjection(
  vault: VaultProjectionInput,
  memberKey: RecipientPrivateKey,
  memberId: string,
): Promise<OpenVaultProjectionResult> {
  // Without an outer revision the metadata envelope's own revision stands in for it, which is the
  // check the web never had. Pending a core/backend decision on the sync summary authority.
  const projection = { ...vault, metadataRevision: vault.metadataRevision ?? vault.memberVaultMetadata.descriptor.resourceRevision }
  return withMemberRecipient(memberKey, vault.memberVaultKey,
    (recipient) => openPackageVaultProjection(projection, recipient, memberId))
}
