import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { sealCanonicalEntry } from '../../shared/crypto/entry-protocol'
import { toMemberSecret, type EntryDraft, type MemberSecretView } from '../../shared/crypto/entry-draft'
import {
  GRANT_DELIVERY_POLICY, listGrantableFields, grantPayloadPolicyFieldId,
  projectAgentDiscovery, type MemberSecretV1, wipeVaultSigningKey, KEY_WRAPPER_SUITE,
} from '@palladin/crypto'
import { isUngrantableEntryType, normalizeEntryType, updatedDeliveryPolicy } from '../../shared/types/entry-type'
import { openMemberVaultKey, openVaultDiscoveryKey } from '../../shared/crypto/vault-protocol'
import { buildGrantEnvelope, type CanonicalGrantEnvelope } from '../../shared/crypto/grant-envelope'
import { memberKeyFor, useAuthStore } from '../auth'
import {
  GRANT_STATUS_ACTIVE,
  GRANT_TYPE_GRANULAR,
  GRANT_TYPE_SCRIPT_EXECUTION,
  getOrgGrants,
  type OrgGrant,
} from '../grants'
import { grantMethodsMask, parseGrantMethods } from '../grants/grant-methods'
import { updateCanonicalEntry, type CanonicalEntryDetail, type EntryUpdateMaterial } from './api/vault-api'
import { getEncryptedVault, type EncryptedVaultDetail } from './sync/member-sync-api'
import { entriesQueryKey, entryDetailQueryKey, entryHistoryQueryKey } from './use-entries'
import {
  McpEntryChangedError, McpGrantPermissionError, McpRecipientChangedError, ownVaultKeyVersion, resealMcpGrantsOfEntry, type McpResealOptions,
} from './mcp/mcp-grant-material'
import { buildCompleteScriptExecutionPackage } from './script-execution-package'
import { loadOwnedVaultSigningKey } from './signing-key-migration/vault-signing-key-migration'
import { releaseKey } from '../../shared/crypto/key-lifetime'
import { assertMcpSuccessor } from '../../shared/crypto/mcp-rotation'
import { raiseEntryRevisionFloor } from './sync/entry-revision-floor'
import type { SecretKeyHandle } from '@palladin/crypto'

export class ActiveGrantRefreshRequiredError extends Error {
  constructor() {
    super('Active grant envelope context is incomplete or no longer permits a payload')
    this.name = 'ActiveGrantRefreshRequiredError'
  }
}

export interface UpdateCanonicalEntryInput {
  detail: CanonicalEntryDetail
  /** Presentation views; omitted when both exact canonical secrets are supplied. */
  previous?: MemberSecretView
  draft?: EntryDraft
  /** Non-secret guard used by batch writers that decrypted `previous` earlier. */
  cryptoSessionGeneration?: number
  /** An encrypted Vault response the caller already bound to its authority; fetched when absent. */
  vault?: EncryptedVaultDetail
  /** Exact decrypted inputs for immutable-history restore; bypasses lossy presentation adapters. */
  previousCanonicalMemberSecret?: MemberSecretV1
  nextCanonicalMemberSecret?: MemberSecretV1
  /** MCP state key rotation: grants that end now, and the state key version their copies were sealed with. */
  mcpGrants?: McpResealOptions
}

async function activeVaultGrants(vaultId: string): Promise<OrgGrant[]> {
  const result: OrgGrant[] = []
  let cursor: string | undefined
  do {
    const page = await getOrgGrants({ vaultId, status: GRANT_STATUS_ACTIVE, cursor, pageSize: 100 })
    result.push(...page.items)
    cursor = page.nextCursor ?? undefined
  } while (cursor)
  return result
}

function scriptGrantsReferencing(grants: OrgGrant[], entryId: string): OrgGrant[] {
  return grants.filter((grant) => grant.type === GRANT_TYPE_SCRIPT_EXECUTION
    && grant.scriptScopes.some((scope) => scope.entryId === entryId))
}

export interface PreparedCanonicalEntryUpdate {
  material: EntryUpdateMaterial
  nextSecret: MemberSecretV1
  nextRevision: string
  memberKeyGeneration: number
}

export async function updateCanonicalEntryNow(
  vaultId: string,
  input: UpdateCanonicalEntryInput,
  entryId?: string,
) {
  const prepared = await prepareCanonicalEntryUpdate(vaultId, input, entryId)
  return commitCanonicalEntryUpdate(vaultId, entryId ?? input.detail.id, prepared.material)
}

/** Saves a prepared revision and remembers it at once, so an older answer cannot bring back what this device replaced. */
export async function commitCanonicalEntryUpdate(vaultId: string, entryId: string, material: EntryUpdateMaterial) {
  const saved = await updateCanonicalEntry(vaultId, entryId, material)
  await raiseEntryRevisionFloor(vaultId, entryId, saved.currentRevision)
  return saved
}

/**
 * Builds the next immutable revision plus every required GRANULAR/Script grant
 * refresh without submitting it, so other atomic flows reuse the same producer.
 */
export async function prepareCanonicalEntryUpdate(
  vaultId: string,
  {
    detail,
    previous,
    draft,
    cryptoSessionGeneration,
    previousCanonicalMemberSecret,
    nextCanonicalMemberSecret,
    vault: boundVault,
    mcpGrants,
  }: UpdateCanonicalEntryInput,
  entryId?: string,
): Promise<PreparedCanonicalEntryUpdate> {
  const targetEntryId = entryId ?? detail.id
  if (detail.vaultId !== vaultId || detail.id !== targetEntryId) {
    throw new Error('Canonical Entry update scope mismatch')
  }
  const storedPolicy = detail.deliveryPolicy
  if (cryptoSessionGeneration !== undefined
    && useAuthStore.getState().cryptoSessionGeneration !== cryptoSessionGeneration) {
    throw new Error('Vault lock session changed')
  }
  const [grants, vault] = await Promise.all([
    activeVaultGrants(vaultId),
    boundVault ?? getEncryptedVault(vaultId),
  ])
  if (cryptoSessionGeneration !== undefined
    && useAuthStore.getState().cryptoSessionGeneration !== cryptoSessionGeneration) {
    throw new Error('Vault lock session changed')
  }
  const privateKey = useAuthStore.getState().privateKey
  if (!privateKey) throw new Error('Vault is locked')
  const vaultKey = await openMemberVaultKey(vault.memberVaultKey, memberKeyFor(privateKey))
  let discoveryKey: SecretKeyHandle | undefined
  try {
    discoveryKey = await openVaultDiscoveryKey(vault, vaultKey)
    if ((!nextCanonicalMemberSecret && !draft) || (!previousCanonicalMemberSecret && !previous)) {
      throw new Error('Canonical Entry update requires the previous and next secret')
    }
    const nextSecret = nextCanonicalMemberSecret ?? toMemberSecret({
      label: draft!.memberLabel, agentLabel: draft!.agentLabel,
      ...(draft!.description ? { description: draft!.description } : {}),
      ...(draft!.iconReference ? { iconReference: draft!.iconReference } : {}),
      ...(draft!.color ? { color: draft!.color } : {}),
      type: draft!.entryType, payload: draft!.content, policy: draft!.policy, vaultId,
    })
    const previousSecret = previousCanonicalMemberSecret ?? toMemberSecret({
      label: previous!.memberLabel, agentLabel: previous!.agentLabel,
      ...(previous!.description ? { description: previous!.description } : {}),
      ...(previous!.iconReference ? { iconReference: previous!.iconReference } : {}),
      ...(previous!.color ? { color: previous!.color } : {}),
      type: previous!.entryType, payload: previous!.content,
      policy: previous!.agentVisibilityPolicy, vaultId,
    })
    if ((nextSecret.entryType === 'mcp') !== (storedPolicy === 'callOnly')) throw new Error('Canonical Entry update changes the Entry type')
    assertMcpSuccessor(previousSecret, nextSecret)
    const nextRevision = (BigInt(detail.currentRevision) + 1n).toString()
    const granularGrants = grants.filter((grant) => grant.type === GRANT_TYPE_GRANULAR
      && grant.entryId === targetEntryId)
    if (isUngrantableEntryType(normalizeEntryType(nextSecret.entryType)) && granularGrants.length > 0) {
      throw new ActiveGrantRefreshRequiredError()
    }
    const scriptGrants = scriptGrantsReferencing(grants, targetEntryId)
    const nextDiscovery = projectAgentDiscovery(nextSecret)
    const previousDiscovery = projectAgentDiscovery(previousSecret)
    const agentDiscoveryChanged = JSON.stringify(nextDiscovery) !== JSON.stringify(previousDiscovery)
    const deliveryPolicy = storedPolicy === 'callOnly' ? storedPolicy
      : updatedDeliveryPolicy(normalizeEntryType(nextSecret.entryType), storedPolicy)
    const envelopes = await sealCanonicalEntry({
      organizationId: detail.organizationId, vaultId, entryId: targetEntryId,
      revision: nextRevision,
      // A replacement Entry key advances keyVersion, but its independent
      // wrapper revision starts at 1 (it is not a rewrap of the old key).
      entryKeyRevision: '1',
      entryKeyVersion: detail.currentKeyVersion + 1,
      memberIndexRevision: (BigInt(detail.memberIndexRevision) + 1n).toString(),
      agentDiscoveryRevision: (BigInt(detail.agentDiscoveryRevisionHighWatermark) + 1n).toString(),
      vaultKeyVersion: vault.currentKeyEpoch.vaultKeyVersion,
      vdkVersion: vault.currentKeyEpoch.vdkVersion,
      memberKeyGeneration: vault.memberKeyGeneration,
    }, nextSecret, vaultKey, discoveryKey, 2)
    const material = {
      baseRevision: detail.currentRevision,
      newEntryKey: envelopes.entryKey,
      memberSecret: envelopes.memberSecret,
      memberIndex: envelopes.memberIndex,
      agentDiscoveryChanged,
      ...(agentDiscoveryChanged && envelopes.agentDiscovery ? { agentDiscovery: envelopes.agentDiscovery } : {}),
      deliveryPolicy,
      grantEnvelopes: [] as CanonicalGrantEnvelope[],
      scriptGrantPackages: [] as Awaited<ReturnType<typeof buildCompleteScriptExecutionPackage>>[],
    }
    if (granularGrants.length > 0) {
      const grantEnvelopes = []
      const grantable = new Set(listGrantableFields(nextSecret).map((field) => field.id))
      // A server has no field grants; the backend refuses them for `callOnly`.
      if (deliveryPolicy === 'callOnly') throw new ActiveGrantRefreshRequiredError()
      for (const grant of granularGrants) {
        const scope = grant.entryScopes.find((candidate) => candidate.entryId === targetEntryId)
        const methods = parseGrantMethods(grant.methods)
        if (!scope?.grantEnvelopeRevision || !scope.grantKeyVersion || !scope.fieldIds.length
          || !grant.agentId || !grant.agentPublicKey || !grant.recipientAgentKeyVersion
          || methods.length === 0) throw new ActiveGrantRefreshRequiredError()
        try {
          const approvedFieldIds = (scope.fieldSelectionMode === 'all'
            ? [...grantable] : scope.fieldSelectionMode === 'selected'
                  ? scope.selectedFieldIds ?? scope.fieldIds : scope.fieldIds)
            .map((fieldId) => grantPayloadPolicyFieldId(nextSecret.entryType, fieldId))
            .filter((fieldId) => grantable.has(fieldId))
          if (approvedFieldIds.length === 0) throw new ActiveGrantRefreshRequiredError()
          const approvedMethods = grantMethodsMask(methods)
          grantEnvelopes.push(await buildGrantEnvelope({
            secret: nextSecret,
            agentPublicKey: grant.agentPublicKey,
            agentKeySuiteId: grant.agentKeySuiteId ?? KEY_WRAPPER_SUITE.legacy,
            approvedFieldIds,
            organizationId: detail.organizationId, vaultId, grantId: grant.id,
            agentId: grant.agentId, entryId: targetEntryId, entryRevision: nextRevision,
            grantEnvelopeRevision: (BigInt(scope.grantEnvelopeRevision) + 1n).toString(),
            grantKeyVersion: scope.grantKeyVersion + 1,
            memberKeyGeneration: vault.memberKeyGeneration,
            recipientKeyVersion: grant.recipientAgentKeyVersion,
            approvedMethods,
            deliveryPolicy: GRANT_DELIVERY_POLICY[deliveryPolicy],
            ...(grant.expiresAt ? { expiresAt: grant.expiresAt } : {}),
            ...(grant.queryLimit !== null && grant.queryLimit !== undefined
              ? { remainingUses: grant.queryLimit - (grant.queryCount ?? 0) }
              : {}),
          }))
        } catch {
          throw new ActiveGrantRefreshRequiredError()
        }
      }
      material.grantEnvelopes = grantEnvelopes
    }
    if (scriptGrants.length > 0) {
      const { vault: signingVault, signing } = await loadOwnedVaultSigningKey(vaultId, vaultKey, privateKey)
      try {
        // A signing-key migration refreshes every Script package, so its revisions must be reloaded.
        const currentScriptGrants = signingVault.currentKeyEpoch.manifestSigningKeyVersion
          === vault.currentKeyEpoch.manifestSigningKeyVersion
          ? scriptGrants
          : scriptGrantsReferencing(await activeVaultGrants(vaultId), targetEntryId)
        const overrides = new Map([[targetEntryId, { detail, secret: nextSecret, revision: nextRevision }]])
        for (const grant of currentScriptGrants) {
          const parent = grant.scriptScopes.find((scope) => scope.isScript)
          if (!parent || !grant.agentId || !grant.agentAccessEpoch || !grant.agentPublicKey
            || !grant.recipientAgentKeyVersion || !grant.scriptPackageRevision) {
            throw new ActiveGrantRefreshRequiredError()
          }
          try {
            material.scriptGrantPackages.push(await buildCompleteScriptExecutionPackage({
              organizationId: detail.organizationId,
              vaultId,
              scriptEntryId: parent.entryId,
              agentId: grant.agentId,
              agentAccessEpoch: grant.agentAccessEpoch,
              grantId: grant.id,
              packageRevision: (BigInt(grant.scriptPackageRevision) + 1n).toString(),
              recipientAgentKeyVersion: grant.recipientAgentKeyVersion,
              agentPublicKey: grant.agentPublicKey,
              agentKeySuiteId: grant.agentKeySuiteId ?? KEY_WRAPPER_SUITE.legacy,
              vaultKey,
              overrides,
              vaultSigning: signing,
            }))
          } catch {
            throw new ActiveGrantRefreshRequiredError()
          }
        }
      } finally {
        wipeVaultSigningKey(signing)
      }
    }
    const mcpGrantPackages = await resealMcpGrantsOfEntry({ organizationId: detail.organizationId, vaultId, vaultKey, vaultKeyVersion: ownVaultKeyVersion(vault) }, privateKey,
      { entryId: targetEntryId, revision: nextRevision, secret: nextSecret }, mcpGrants).catch((error: unknown) => {
        throw error instanceof McpGrantPermissionError || error instanceof McpEntryChangedError || error instanceof McpRecipientChangedError ? error : new ActiveGrantRefreshRequiredError()
      })
    // Ciphertext prepared by an invalidated unlock session must never be
    // submitted, even when the user has already unlocked again.
    if (useAuthStore.getState().privateKey !== privateKey
      || (cryptoSessionGeneration !== undefined
        && useAuthStore.getState().cryptoSessionGeneration !== cryptoSessionGeneration)) {
      throw new Error('Vault lock session changed')
    }
    return { material: { ...material, ...(mcpGrantPackages.length > 0 ? { mcpGrantPackages } : {}) }, nextSecret, nextRevision, memberKeyGeneration: vault.memberKeyGeneration }
  } finally {
    releaseKey(vaultKey)
    releaseKey(discoveryKey)
  }
}

export function invalidateCanonicalEntryQueries(
  queryClient: QueryClient,
  vaultId: string,
  entryId: string,
): void {
  void queryClient.invalidateQueries({ queryKey: entryDetailQueryKey(vaultId, entryId) })
  void queryClient.invalidateQueries({ queryKey: entriesQueryKey(vaultId) })
  void queryClient.invalidateQueries({ queryKey: entryHistoryQueryKey(vaultId, entryId) })
}

export function useUpdateCanonicalEntry(vaultId: string, entryId?: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: UpdateCanonicalEntryInput) => updateCanonicalEntryNow(vaultId, input, entryId),
    onSuccess: (_result, variables) => {
      const targetEntryId = entryId ?? variables.detail.id
      invalidateCanonicalEntryQueries(queryClient, vaultId, targetEntryId)
    },
  })
}
