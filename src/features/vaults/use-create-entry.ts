import { useMutation, useQueryClient } from '@tanstack/react-query'
import { randomUuid } from '../../shared/crypto/random-uuid'
import { sealCanonicalEntry } from '../../shared/crypto/entry-protocol'
import { toMemberSecret, type AgentVisibilityPolicy } from '../../shared/crypto/entry-draft'
import { openMemberVaultKey, openVaultDiscoveryKey } from '../../shared/crypto/vault-protocol'
import { GRANT_DELIVERY_POLICY_NAME } from '@palladin/crypto'
import { memberKeyFor, useAuthStore } from '../auth'
import { createEntry, issueEntryCreationChallenge, updateCanonicalEntry } from './api/vault-api'
import { deleteEncryptedAsset } from './assets/encrypted-asset-api'
import { encryptAndUploadPresentationAsset } from './assets/encrypted-asset-service'
import { retrySupersededAssetKey } from './assets/superseded-asset-key'
import { getEncryptedVault } from './sync/member-sync-api'
import { ENTRY_TYPE_CREDIT_CARD, ENTRY_TYPE_PASSKEY, ENTRY_TYPE_SCRIPT, type EntryPlaintext, type EntryType } from './types'
import { entriesQueryKey } from './use-entries'
import { vaultQueryKey } from './use-vault'
import { VAULTS_QUERY_KEY } from './use-vaults'
import { useMemberSyncStore } from './sync/member-sync-store'
import { releaseKey } from '../../shared/crypto/key-lifetime'
import type { SecretKeyHandle } from '@palladin/crypto'

export class VaultLockedError extends Error {
  constructor() {
    super('Vault is locked — unlock before creating an entry')
    this.name = 'VaultLockedError'
  }
}

export class MissingWrappedVaultKeyError extends Error {
  constructor() {
    super('Vault is missing a wrapped VK — cannot derive the encryption key')
    this.name = 'MissingWrappedVaultKeyError'
  }
}

export interface CreateEntryInput {
  vaultId: string
  label: string
  agentLabel: string
  description?: string
  iconReference?: string
  iconFile?: File
  type: EntryType
  payload: EntryPlaintext
  policy: AgentVisibilityPolicy
}

function deliveryPolicyFor(type: EntryType) {
  return type === ENTRY_TYPE_SCRIPT
    ? GRANT_DELIVERY_POLICY_NAME.execOnly
    : type === ENTRY_TYPE_CREDIT_CARD || type === ENTRY_TYPE_PASSKEY
      ? GRANT_DELIVERY_POLICY_NAME.injectOnly
      : GRANT_DELIVERY_POLICY_NAME.standard
}

async function createEncryptedEntry(input: CreateEntryInput) {
  const privateKey = useAuthStore.getState().privateKey
  if (!privateKey) throw new VaultLockedError()

  const [vault, challenge] = await Promise.all([
    getEncryptedVault(input.vaultId),
    issueEntryCreationChallenge(input.vaultId),
  ])

  const created = await withVaultKeys(vault, privateKey, async (vaultKey, discoveryKey) => {
    // A blob preview never enters encrypted domain state. An uploaded icon
    // is attached in revision 2 after the Entry exists because entry-scoped
    // asset authorization deliberately rejects unknown Entry IDs.
    const secret = toMemberSecret({
      ...input,
      ...(input.iconFile ? { iconReference: undefined } : {}),
      vaultId: input.vaultId,
    })
    const material = await sealCanonicalEntry({
      organizationId: vault.organizationId,
      vaultId: vault.id,
      entryId: challenge.entryId,
      revision: '1',
      vaultKeyVersion: vault.currentKeyEpoch.vaultKeyVersion,
      vdkVersion: vault.currentKeyEpoch.vdkVersion,
      memberKeyGeneration: vault.memberKeyGeneration,
    }, secret, vaultKey, discoveryKey, 1)
    return createEntry(input.vaultId, {
      entryId: challenge.entryId,
      ...material,
      deliveryPolicy: deliveryPolicyFor(input.type),
    })
  })
  const { iconFile } = input
  if (!iconFile) return created

  const assetId = randomUuid()
  let current: EncryptedVault | null = vault
  return retrySupersededAssetKey(async () => {
    const target = current ?? await getEncryptedVault(input.vaultId)
    current = null
    return withVaultKeys(target, privateKey, (vaultKey, discoveryKey) =>
      attachIcon({ ...input, iconFile }, { entryId: challenge.entryId, assetId, created }, target, vaultKey, discoveryKey))
  })
}

type EncryptedVault = Awaited<ReturnType<typeof getEncryptedVault>>

async function withVaultKeys<T>(
  vault: EncryptedVault,
  privateKey: SecretKeyHandle,
  run: (vaultKey: SecretKeyHandle, discoveryKey: SecretKeyHandle) => Promise<T>,
): Promise<T> {
  const vaultKey = await openMemberVaultKey(vault.memberVaultKey, memberKeyFor(privateKey))
  let discoveryKey: SecretKeyHandle | undefined
  try {
    discoveryKey = await openVaultDiscoveryKey(vault, vaultKey)
    return await run(vaultKey, discoveryKey)
  } finally {
    releaseKey(vaultKey)
    releaseKey(discoveryKey)
  }
}

async function attachIcon(
  input: CreateEntryInput & { iconFile: File },
  { entryId, assetId, created }: { entryId: string; assetId: string; created: Awaited<ReturnType<typeof createEntry>> },
  vault: EncryptedVault,
  vaultKey: SecretKeyHandle,
  discoveryKey: SecretKeyHandle,
) {
  const uploaded = await encryptAndUploadPresentationAsset({
    file: input.iconFile,
    scope: {
      assetId,
      organizationId: vault.organizationId,
      vaultId: input.vaultId,
      entryId,
      target: 2,
      keyVersion: vault.currentKeyEpoch.vaultKeyVersion,
      memberKeyGeneration: vault.memberKeyGeneration,
    },
    baseKey: vaultKey,
  })
  try {
    const secretWithIcon = toMemberSecret({ ...input, iconReference: uploaded.iconReference, vaultId: input.vaultId })
    const revision = (BigInt(created.currentRevision) + 1n).toString()
    const withIcon = await sealCanonicalEntry({
      organizationId: vault.organizationId,
      vaultId: vault.id,
      entryId,
      revision,
      entryKeyRevision: '1',
      entryKeyVersion: 2,
      memberIndexRevision: revision,
      agentDiscoveryRevision: revision,
      vaultKeyVersion: vault.currentKeyEpoch.vaultKeyVersion,
      vdkVersion: vault.currentKeyEpoch.vdkVersion,
      memberKeyGeneration: vault.memberKeyGeneration,
    }, secretWithIcon, vaultKey, discoveryKey, 2)
    await updateCanonicalEntry(input.vaultId, entryId, {
      baseRevision: created.currentRevision,
      newEntryKey: withIcon.entryKey,
      memberSecret: withIcon.memberSecret,
      memberIndex: withIcon.memberIndex,
      agentDiscoveryChanged: false,
      deliveryPolicy: deliveryPolicyFor(input.type),
      grantEnvelopes: [],
    })
    return { ...created, currentRevision: revision }
  } catch (error) {
    await deleteEncryptedAsset(input.vaultId, uploaded.assetId).catch(() => undefined)
    throw error
  }
}

export function useCreateEntry() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: createEncryptedEntry,
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: entriesQueryKey(variables.vaultId) })
      queryClient.invalidateQueries({ queryKey: vaultQueryKey(variables.vaultId) })
      queryClient.invalidateQueries({ queryKey: VAULTS_QUERY_KEY })
      // The entries list is backed by the decrypted member-sync store rather
      // than React Query. Pull the committed delta immediately so returning
      // from the selected entry never waits for the background sync interval.
      useMemberSyncStore.getState().retry()
    },
  })
}
