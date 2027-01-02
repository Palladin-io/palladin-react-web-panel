import {
  openMemberVaultKeyHandle, openVaultDerivedKey, openVaultProjectionHandle, type EncryptedVaultProjection,
  type MemberKeyAuthority, type MemberVaultKeyEnvelopeContract, type OpenVaultProjectionHandleResult,
  type SecretKeyHandle, type VaultEnvelopeContract,
} from '@palladin/crypto'
import { releaseKey } from './key-lifetime'
import { assertVaultKeyEpoch } from './vault-key-epoch-floor'

export {
  sealMemberVaultMetadata, type EncryptedVaultProjection,
} from '@palladin/crypto'

/** Frees the opened key unless its wrapper, whose descriptor opening it authenticated, is at the newest epoch seen. */
async function requireCurrentEpoch(envelope: MemberVaultKeyEnvelopeContract, vaultKey: SecretKeyHandle): Promise<void> {
  const { scope: { memberId, vaultId }, wrappedKeyVersion, memberKeyGeneration } = envelope.wrappedVaultKey.descriptor
  try {
    if (!memberId || !vaultId || !memberKeyGeneration) throw new Error('Member Vault key descriptor is incomplete')
    await assertVaultKeyEpoch(memberId, vaultId, { vaultKeyVersion: wrappedKeyVersion, memberKeyGeneration })
  } catch (error) {
    releaseKey(vaultKey)
    throw error
  }
}

/** The Vault key as a core handle owned by the caller; `memberKey` carries the account's key version. */
export async function openMemberVaultKey(
  envelope: MemberVaultKeyEnvelopeContract,
  memberKey: MemberKeyAuthority,
): Promise<SecretKeyHandle> {
  const vaultKey = await openMemberVaultKeyHandle(envelope, memberKey)
  await requireCurrentEpoch(envelope, vaultKey)
  return vaultKey
}

/**
 * For reading Entries this device already stored: right after a rotation the cache is one epoch behind until the next
 * sync, and reading it must keep working. Never seal anything with this key.
 */
export async function openCachedMemberVaultKey(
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
  const opened = await openVaultProjectionHandle(vault, memberKey, memberId)
  await requireCurrentEpoch(vault.memberVaultKey, opened.vaultKey)
  return opened
}

/** The Vault Discovery key as a core handle; organization, Vault and VDK version come from the outer Vault. */
export async function openVaultDiscoveryKey(
  vault: {
    id: string
    organizationId: string
    currentKeyEpoch: { vdkVersion: number }
    discoveryKey: VaultEnvelopeContract<{ wrappingVaultKeyVersion: number }>
  },
  vaultKey: SecretKeyHandle,
): Promise<SecretKeyHandle> {
  return openVaultDerivedKey(vault.discoveryKey, vaultKey, {
    organizationId: vault.organizationId, vaultId: vault.id, keyVersion: vault.currentKeyEpoch.vdkVersion,
  }, 'vault-discovery-key')
}
