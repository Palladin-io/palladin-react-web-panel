import {
  openMemberVaultKeyHandle, openVaultDerivedKey, openVaultProjectionHandle, type EncryptedVaultProjection,
  type KeyInput, type MemberKeyAuthority, type MemberVaultKeyEnvelopeContract, type OpenVaultProjectionHandleResult,
  type SecretKeyHandle, type VaultEnvelopeContract,
} from '@palladin/crypto'

export {
  sealMemberVaultMetadata, type EncryptedVaultProjection,
} from '@palladin/crypto'

/** The Vault key as a core handle owned by the caller; `memberKey` carries the account's key version. */
export async function openMemberVaultKey(
  envelope: MemberVaultKeyEnvelopeContract,
  memberKey: MemberKeyAuthority,
): Promise<SecretKeyHandle> {
  return openMemberVaultKeyHandle(envelope, memberKey)
}

export async function openVaultProjection(
  vault: EncryptedVaultProjection,
  memberKey: MemberKeyAuthority,
  memberId: string,
): Promise<OpenVaultProjectionHandleResult> {
  return openVaultProjectionHandle(vault, memberKey, memberId)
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
