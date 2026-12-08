import { useMutation, useQueryClient } from '@tanstack/react-query'
import { HTTPError } from 'ky'
import { openMemberSecret, sealCanonicalEntry } from '../../shared/crypto/entry-protocol'
import { toMemberSecret, toStorableImportDraft, type EntryDraft } from '../../shared/crypto/entry-draft'
import {
  buildCanonicalGrantEnvelope,
  GRANT_DELIVERY_POLICY,
  GRANT_DELIVERY_POLICY_NAME,
  listGrantableFields,
} from '../../shared/crypto/grant-protocol'
import { openMemberVaultKey, openVaultDerivedEnvelope } from '../../shared/crypto/vault-protocol'
import {
  grantPayloadPolicyFieldId,
  parsePublicAssetIconReference,
  projectAgentDiscovery,
  publicAssetIconReference,
} from '../../shared/crypto/vault-plaintext'
import { wipe } from '../../shared/crypto/sodium'
import { memberKeyFor, useAuthStore } from '../auth'
import {
  getOrgGrants,
  GRANT_STATUS_ACTIVE,
  GRANT_TYPE_GRANULAR,
  type OrgGrant,
} from '../grants'
import { grantMethodsMask, parseGrantMethods } from '../grants/grant-methods'
import type { ParsedEntry } from './import'
import {
  archiveCanonicalEntry,
  importEntries,
  getCanonicalEntry,
  issueEntryCreationChallenges,
  updateCanonicalEntry,
  type ImportEntryItem,
} from './api/vault-api'
import {
  ENTRY_TYPE_CREDENTIAL,
  ENTRY_TYPE_CREDIT_CARD,
  ENTRY_TYPE_KEY,
  type EntryPlaintext,
} from './types'
import { VaultLockedError } from './use-create-entry'
import { getEncryptedVault } from './sync/member-sync-api'
import { entriesQueryKey } from './use-entries'
import { vaultQueryKey } from './use-vault'
import { VAULTS_QUERY_KEY } from './use-vaults'
import { useMemberSyncStore } from './sync/member-sync-store'
import {
  ensureWebsiteIconsUntilSettled,
  getPublicAssetsByIds,
  normalizePublicHostname,
  type PublicAsset,
} from '../../shared/api/public-assets-api'
import { extractDomain } from './components/entry-presentation'
import { KEY_WRAPPER_SUITE } from '../../shared/crypto/key-wrapper'

/** Keep crypto/save memory bounded independently from catalog request paging. */
const IMPORT_CHUNK_SIZE = 50

/** Which phase of the import failed — surfaced so a failure is attributable. */
export type ImportStep = 'loadVault' | 'openVaultKey' | 'challenge' | 'encrypt' | 'save' | 'overwrite'

/**
 * Wraps the underlying error with the phase it happened in, so the UI can show a
 * distinguishable message and analytics records which step broke. The message
 * carries only the step name — never entry contents or key material.
 */
export class ImportStepError extends Error {
  readonly step: ImportStep

  constructor(step: ImportStep, cause: unknown) {
    super(`Import failed during: ${step}`, { cause })
    this.name = 'ImportStepError'
    this.step = step
  }
}

/** An existing entry to overwrite with freshly-parsed content. */
export interface ImportOverwrite {
  entryId: string
  entry: ParsedEntry
}

export interface ImportEntriesInput {
  vaultId: string
  /** Source format id, recorded on the server-side import audit. */
  format: string
  /** New entries to create. */
  creates: ParsedEntry[]
  /** Existing entries to replace (conflict strategy = overwrite). */
  overwrites: ImportOverwrite[]
  /** Progress callback — `phase` distinguishes local encryption from server saves. */
  onProgress?: (done: number, total: number, phase: ImportPhase) => void
}

export interface ImportEntriesResult {
  importedCount: number
  updatedCount: number
  /** Created Entries moved to Archive because the source marked them archived. */
  archivedCount: number
  /** Entries the server rejected — imported around via bisection, never silently dropped. */
  failed: { label: string; reason: string }[]
}

export type ImportPhase = 'encrypt' | 'save' | 'icons'

/** Human-readable reason from a ky HTTPError (FastEndpoints problem details), or a generic fallback. */
async function readErrorReason(error: unknown): Promise<string> {
  if (error instanceof HTTPError) {
    try {
      const body = (await error.response.clone().json()) as {
        message?: string
        errors?: Record<string, string[]>
      }
      const details = Object.entries(body.errors ?? {})
        .map(([field, messages]) => `${field}: ${messages.join('; ')}`)
        .join(' | ')
      return details || body.message || error.message
    } catch {
      return error.message
    }
  }
  return error instanceof Error ? error.message : String(error)
}

/** Map a parsed entry to the plaintext payload that gets encrypted under VK. */
function toPlaintext(entry: ParsedEntry): EntryPlaintext {
  if (entry.type === ENTRY_TYPE_KEY) {
    return { type: ENTRY_TYPE_KEY, value: entry.value ?? '', url: entry.url, notes: entry.notes, fields: entry.fields }
  }
  if (entry.type === ENTRY_TYPE_CREDIT_CARD) return {
    type: ENTRY_TYPE_CREDIT_CARD,
    cardholderName: entry.cardholderName ?? '', cardNumber: entry.cardNumber ?? '',
    ...(entry.cvv ? { cvv: entry.cvv } : {}),
    expiryMonth: entry.expiryMonth ?? '', expiryYear: entry.expiryYear ?? '',
    billingAddress: entry.billingAddress, notes: entry.notes, fields: entry.fields,
  }
  // Remaining parsed entries are credentials; key and card payloads return above.
  return {
    type: ENTRY_TYPE_CREDENTIAL,
    username: entry.username ?? '',
    password: entry.password ?? '',
    url: entry.url,
    notes: entry.notes,
    totp: entry.totp,
    fields: entry.fields,
  }
}

function iconReferenceFor(asset: PublicAsset): string {
  return publicAssetIconReference({ assetId: asset.id, revision: asset.revision, url: asset.url })
}

/**
 * A `public-asset:` reference names an asset of the exporting environment's
 * catalog. Prefer this catalog's icon for the hostname; keep the source asset
 * only when this catalog confirms it, using this catalog's revision and URL.
 * An encrypted asset belongs to the exporting Vault and cannot be opened here.
 */
function importIconReference(
  icon: string | undefined,
  websiteAsset: PublicAsset | undefined,
  catalogAssets: ReadonlyMap<string, PublicAsset> | undefined,
): string | undefined {
  if (icon?.startsWith('public-asset:')) {
    const sourceAssetId = parsePublicAssetIconReference(icon)?.assetId
    const asset = websiteAsset ?? (sourceAssetId ? catalogAssets?.get(sourceAssetId) : undefined)
    return asset ? iconReferenceFor(asset) : undefined
  }
  if (icon && !icon.startsWith('vault-asset:')) return icon
  return websiteAsset ? iconReferenceFor(websiteAsset) : undefined
}

export function toImportDraft(
  entry: ParsedEntry,
  publicAsset?: PublicAsset,
  catalogAssets?: ReadonlyMap<string, PublicAsset>,
): EntryDraft {
  return toStorableImportDraft({
    memberLabel: entry.label,
    agentLabel: entry.agentLabel ?? entry.label,
    description: entry.description,
    iconReference: importIconReference(entry.icon, publicAsset, catalogAssets),
    color: entry.color,
    entryType: entry.type,
    content: toPlaintext(entry),
    policy: { discoverable: true, fields: {} },
  })
}

/** Source catalog assets this catalog still serves, for entries without a hostname icon. */
async function confirmSourceCatalogAssets(
  entries: ParsedEntry[],
  websiteAssets: ReadonlyMap<string, PublicAsset>,
): Promise<Map<string, PublicAsset>> {
  const assetIds = [...new Set(entries.flatMap((entry) => {
    const hostname = normalizePublicHostname(extractDomain(entry.url) ?? '')
    if (hostname && websiteAssets.has(hostname)) return []
    const assetId = parsePublicAssetIconReference(entry.icon)?.assetId
    return assetId ? [assetId] : []
  }))]
  if (assetIds.length === 0) return new Map()
  try {
    return new Map((await getPublicAssetsByIds(assetIds)).map((asset) => [asset.id, asset]))
  } catch {
    // Catalog failure is presentational; the Entry imports without that icon.
    return new Map()
  }
}

async function activeCoveringGrants(vaultId: string, entryId: string): Promise<OrgGrant[]> {
  const grants: OrgGrant[] = []
  let cursor: string | undefined
  do {
    const page = await getOrgGrants({ vaultId, status: GRANT_STATUS_ACTIVE, cursor, pageSize: 100 })
    grants.push(...page.items.filter((grant) =>
      grant.type === GRANT_TYPE_GRANULAR && grant.entryId === entryId))
    cursor = page.nextCursor ?? undefined
  } while (cursor)
  return grants
}

/**
 * Bulk-import parsed entries into a vault. Each bounded chunk receives opaque
 * server-issued IDs, becomes a complete protocol-2 projection set locally, and
 * is committed atomically. Exact retry reuses the same IDs/ciphertext. Existing
 * Entries use the normal optimistic revision path and refresh every covering
 * grant. VK/VDK material is opened once and wiped regardless of outcome.
 */
export function useImportEntries() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (input: ImportEntriesInput): Promise<ImportEntriesResult> => {
      const privateKey = useAuthStore.getState().privateKey
      if (!privateKey) throw new VaultLockedError()
      const cryptoSessionGeneration = useAuthStore.getState().cryptoSessionGeneration
      const assertUnlockSession = () => {
        const session = useAuthStore.getState()
        if (session.privateKey !== privateKey
          || session.cryptoSessionGeneration !== cryptoSessionGeneration) throw new VaultLockedError()
      }
      const total = input.creates.length + input.overwrites.length

      let vault: Awaited<ReturnType<typeof getEncryptedVault>>
      try {
        vault = await getEncryptedVault(input.vaultId)
      } catch (error) {
        throw new ImportStepError('loadVault', error)
      }

      // Catalog preparation is public, optional work. Finish it before
      // opening VK/VDK so waiting for the complete durable catalog queue never
      // keeps derived key buffers alive. Lock/session changes abort the wait.
      const iconHostnames = [...new Set([...input.creates, ...input.overwrites.map(({ entry }) => entry)]
        .map((entry) => normalizePublicHostname(extractDomain(entry.url) ?? ''))
        .filter((hostname): hostname is string => hostname !== null))]
      const iconTotal = iconHostnames.length
      if (iconTotal > 0) input.onProgress?.(0, iconTotal, 'icons')
      const publicAssets = iconHostnames.length > 0
        ? await ensureWebsiteIconsUntilSettled(
          iconHostnames,
          (ready, count) => input.onProgress?.(ready, count, 'icons'),
          assertUnlockSession,
        )
        : new Map<string, PublicAsset>()
      assertUnlockSession()
      const catalogAssets = await confirmSourceCatalogAssets(
        [...input.creates, ...input.overwrites.map(({ entry }) => entry)], publicAssets)
      assertUnlockSession()

      let vaultKey: Uint8Array
      try {
        vaultKey = await openMemberVaultKey(vault.memberVaultKey, memberKeyFor(privateKey))
      } catch (error) {
        throw new ImportStepError('openVaultKey', error)
      }
      const organizationId = vault.memberVaultKey.wrappedVaultKey.descriptor.scope.organizationId
      let discoveryKey: Uint8Array | undefined
      try {
        discoveryKey = await openVaultDerivedEnvelope(vault.discoveryKey, vaultKey)
        const labelsByEntryId = new Map<string, string>()
        const archiveCandidates = new Set<string>()
        const savedArchiveIds: string[] = []
        let importedCount = 0
        const failed: { label: string; reason: string }[] = []

        // A batch is atomic on the server — one bad row 400s the whole chunk. Bisect a
        // failed chunk so every valid entry still lands and only the offenders are
        // reported back, with the server's validation message attached.
        const saveChunk = async (chunk: ImportEntryItem[]): Promise<void> => {
          try {
            if (useAuthStore.getState().privateKey !== privateKey) throw new VaultLockedError()
            const response = await importEntries(input.vaultId, {
              format: input.format,
              entries: chunk,
            })
            importedCount += response.importedCount
            savedArchiveIds.push(...chunk.map((item) => item.entryId).filter((entryId) => archiveCandidates.has(entryId)))
            input.onProgress?.(importedCount + failed.length, total, 'save')
          } catch (error) {
            if (chunk.length === 1) {
              failed.push({ label: labelsByEntryId.get(chunk[0].entryId) ?? '', reason: await readErrorReason(error) })
              input.onProgress?.(importedCount + failed.length, total, 'save')
              return
            }
            const mid = Math.ceil(chunk.length / 2)
            await saveChunk(chunk.slice(0, mid))
            await saveChunk(chunk.slice(mid))
          }
        }

        let encryptedCount = 0
        for (let offset = 0; offset < input.creates.length; offset += IMPORT_CHUNK_SIZE) {
          const sourceChunk = input.creates.slice(offset, offset + IMPORT_CHUNK_SIZE)
          let challenges: Awaited<ReturnType<typeof issueEntryCreationChallenges>>
          try {
            challenges = await issueEntryCreationChallenges(input.vaultId, sourceChunk.length)
          } catch (error) {
            throw new ImportStepError('challenge', error)
          }
          const encryptedChunk: ImportEntryItem[] = []
          try {
            for (let index = 0; index < sourceChunk.length; index += 1) {
              if (useAuthStore.getState().privateKey !== privateKey) throw new VaultLockedError()
              const entry = sourceChunk[index]
              const entryId = challenges[index]?.entryId
              if (!entryId) throw new Error('Entry creation challenge count mismatch')
              const hostname = normalizePublicHostname(extractDomain(entry.url) ?? '')
              const draft = toImportDraft(entry, hostname ? publicAssets.get(hostname) : undefined, catalogAssets)
              const memberSecret = toMemberSecret({
                label: draft.memberLabel, agentLabel: draft.agentLabel, description: draft.description,
                type: draft.entryType, payload: draft.content, policy: draft.policy,
                iconReference: draft.iconReference, color: draft.color,
                vaultId: vault.id,
              })
              const material = await sealCanonicalEntry({
                organizationId,
                vaultId: vault.id,
                entryId,
                revision: '1',
                vaultKeyVersion: vault.currentKeyEpoch.vaultKeyVersion,
                vdkVersion: vault.currentKeyEpoch.vdkVersion,
                memberKeyGeneration: vault.memberKeyGeneration,
              }, memberSecret, vaultKey, discoveryKey, 1)
              encryptedChunk.push({
                entryId,
                ...material,
                deliveryPolicy: GRANT_DELIVERY_POLICY_NAME.standard,
              })
              labelsByEntryId.set(entryId, entry.label)
              if (entry.archived) archiveCandidates.add(entryId)
              input.onProgress?.(++encryptedCount, input.creates.length, 'encrypt')
            }
          } catch (error) {
            throw new ImportStepError('encrypt', error)
          }
          await saveChunk(encryptedChunk)
        }

        // The import batch creates Active Entries only; archived source rows
        // then take the regular Archive lifecycle transition, one at a time.
        let archivedCount = 0
        for (const entryId of savedArchiveIds) {
          try {
            if (useAuthStore.getState().privateKey !== privateKey) throw new VaultLockedError()
            const detail = await getCanonicalEntry(input.vaultId, entryId)
            const secret = await openMemberSecret(detail.entryKey, detail.memberSecret, vaultKey, {
              organizationId: detail.organizationId, vaultId: detail.vaultId,
              entryId, revision: detail.currentRevision,
            })
            const envelopes = await sealCanonicalEntry({
              organizationId: detail.organizationId, vaultId: detail.vaultId, entryId,
              revision: (BigInt(detail.currentRevision) + 1n).toString(),
              entryKeyRevision: (BigInt(detail.entryKey.descriptor.resourceRevision) + 1n).toString(),
              entryKeyVersion: detail.currentKeyVersion + 1,
              memberIndexRevision: (BigInt(detail.memberIndexRevision) + 1n).toString(),
              vaultKeyVersion: vault.currentKeyEpoch.vaultKeyVersion,
              vdkVersion: vault.currentKeyEpoch.vdkVersion,
              memberKeyGeneration: vault.memberKeyGeneration,
            }, secret, vaultKey, discoveryKey, 3)
            if (useAuthStore.getState().privateKey !== privateKey) throw new VaultLockedError()
            await archiveCanonicalEntry(input.vaultId, entryId, {
              baseRevision: detail.currentRevision,
              newEntryKey: envelopes.entryKey,
              memberSecret: envelopes.memberSecret,
              memberIndex: envelopes.memberIndex,
            })
            archivedCount += 1
          } catch (error) {
            failed.push({ label: labelsByEntryId.get(entryId) ?? '', reason: await readErrorReason(error) })
          }
        }

        let updatedCount = 0
        for (const { entryId, entry } of input.overwrites) {
          try {
            if (useAuthStore.getState().privateKey !== privateKey) throw new VaultLockedError()
            const [detail, grants] = await Promise.all([
              getCanonicalEntry(input.vaultId, entryId),
              activeCoveringGrants(input.vaultId, entryId),
            ])
            const previous = await openMemberSecret(detail.entryKey, detail.memberSecret, vaultKey, {
              organizationId: detail.organizationId, vaultId: detail.vaultId,
              entryId: detail.id, revision: detail.currentRevision,
            })
            const hostname = normalizePublicHostname(extractDomain(entry.url) ?? '')
            const draft = toImportDraft(entry, hostname ? publicAssets.get(hostname) : undefined, catalogAssets)
            const nextSecret = toMemberSecret({
              label: draft.memberLabel, agentLabel: draft.agentLabel, description: draft.description,
              type: draft.entryType, payload: draft.content, policy: draft.policy,
              iconReference: draft.iconReference, color: draft.color,
              vaultId: input.vaultId,
            })
            const nextRevision = (BigInt(detail.currentRevision) + 1n).toString()
            const agentDiscoveryChanged = JSON.stringify(projectAgentDiscovery(previous))
              !== JSON.stringify(projectAgentDiscovery(nextSecret))
            const envelopes = await sealCanonicalEntry({
              organizationId: detail.organizationId, vaultId: detail.vaultId, entryId,
              revision: nextRevision,
              entryKeyRevision: (BigInt(detail.entryKey.descriptor.resourceRevision) + 1n).toString(),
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
              deliveryPolicy: detail.deliveryPolicy,
              grantEnvelopes: [] as Awaited<ReturnType<typeof buildCanonicalGrantEnvelope>>[],
            }
            const grantable = new Set(listGrantableFields(nextSecret).map((field) => field.id))
            for (const grant of grants) {
              const scope = grant.entryScopes.find((candidate) => candidate.entryId === entryId)
              const methods = parseGrantMethods(grant.methods)
              if (!scope?.grantEnvelopeRevision || !scope.grantKeyVersion || !scope.fieldIds.length
                || !grant.agentId || !grant.agentPublicKey || !grant.recipientAgentKeyVersion
                || methods.length === 0) throw new Error('Active grant refresh context is invalid')
              const approvedFieldIds = (scope.fieldSelectionMode === 'all'
                ? [...grantable] : scope.fieldSelectionMode === 'selected'
                  ? scope.selectedFieldIds ?? scope.fieldIds : scope.fieldIds)
                .map((fieldId) => grantPayloadPolicyFieldId(nextSecret.entryType, fieldId))
                .filter((fieldId) => grantable.has(fieldId))
              if (approvedFieldIds.length === 0) throw new Error('Active grant has no permitted fields')
              material.grantEnvelopes.push(await buildCanonicalGrantEnvelope({
                secret: nextSecret,
                agentPublicKey: grant.agentPublicKey,
                agentKeySuiteId: grant.agentKeySuiteId ?? KEY_WRAPPER_SUITE.legacy,
                approvedFieldIds,
                organizationId: detail.organizationId, vaultId: input.vaultId,
                grantId: grant.id, agentId: grant.agentId, entryId,
                entryRevision: nextRevision,
                grantEnvelopeRevision: (BigInt(scope.grantEnvelopeRevision) + 1n).toString(),
                grantKeyVersion: scope.grantKeyVersion + 1,
                memberKeyGeneration: vault.memberKeyGeneration,
                recipientKeyVersion: grant.recipientAgentKeyVersion,
                approvedMethods: grantMethodsMask(methods),
                deliveryPolicy: GRANT_DELIVERY_POLICY[detail.deliveryPolicy],
                ...(grant.expiresAt ? { expiresAt: grant.expiresAt } : {}),
                ...(grant.queryLimit !== null && grant.queryLimit !== undefined
                  ? { remainingUses: grant.queryLimit - (grant.queryCount ?? 0) }
                  : {}),
              }))
            }
            if (useAuthStore.getState().privateKey !== privateKey) throw new VaultLockedError()
            await updateCanonicalEntry(input.vaultId, entryId, material)
            updatedCount += 1
          } catch (error) {
            failed.push({ label: entry.label ?? '', reason: await readErrorReason(error) })
          }
          input.onProgress?.(importedCount + updatedCount + failed.length, total, 'save')
        }

        return { importedCount, updatedCount, archivedCount, failed }
      } finally {
        wipe(vaultKey)
        if (discoveryKey) wipe(discoveryKey)
      }
    },
    onSuccess: (_result, variables) => {
      // Same server-state invalidations as a single create. Local recents and
      // search update through the synchronized MemberIndex store.
      // Prefix match — also covers the entries/all + entry-detail sub-keys.
      queryClient.invalidateQueries({ queryKey: entriesQueryKey(variables.vaultId) })
      queryClient.invalidateQueries({ queryKey: vaultQueryKey(variables.vaultId) })
      queryClient.invalidateQueries({ queryKey: VAULTS_QUERY_KEY })
      useMemberSyncStore.getState().retry()

    },
  })
}
