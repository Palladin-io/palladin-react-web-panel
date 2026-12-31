import { deliveryPolicyFor, normalizeEntryType, updatedDeliveryPolicy } from '../../shared/types/entry-type'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { HTTPError } from 'ky'
import { openMemberSecret, sealCanonicalEntry } from '../../shared/crypto/entry-protocol'
import { toMemberSecret, toStorableImportDraft, type AgentVisibilityPolicy, type EntryDraft } from '../../shared/crypto/entry-draft'
import {
  encodeMemberSecret, GRANT_DELIVERY_POLICY, listGrantableFields, grantPayloadPolicyFieldId, parsePublicAssetIconReference, projectAgentDiscovery, publicAssetIconReference,
  KEY_WRAPPER_SUITE,
} from '@palladin/crypto'
import { openMemberVaultKey, openVaultDiscoveryKey } from '../../shared/crypto/vault-protocol'
import { buildGrantEnvelope, type CanonicalGrantEnvelope } from '../../shared/crypto/grant-envelope'
import { memberKeyFor, useAuthStore } from '../auth'
import {
  getOrgGrants,
  GRANT_STATUS_ACTIVE,
  GRANT_TYPE_GRANULAR,
  type OrgGrant,
} from '../grants'
import { grantMethodsMask, parseGrantMethods } from '../grants/grant-methods'
import type { ImportableEntry, ParsedEntry, ParsedMcpEntry } from './import'
import {
  archiveCanonicalEntry,
  importEntries,
  getCanonicalEntry,
  issueEntryCreationChallenges,
  type ImportEntryItem,
} from './api/vault-api'
import {
  ENTRY_TYPE_BANK_ACCOUNT,
  ENTRY_TYPE_CREDENTIAL,
  ENTRY_TYPE_CREDIT_CARD,
  ENTRY_TYPE_KEY,
  ENTRY_TYPE_MCP,
  ENTRY_TYPE_PASSKEY,
  ENTRY_TYPE_SCRIPT,
  type EntryPlaintext,
  type ScriptRef,
} from './types'
import { VaultLockedError } from './use-create-entry'
import { isScriptReferenceFieldSelectable, validateScriptRefs } from './script-refs'
import { hasApiErrorKey } from '../../shared/api/error-response'
import { EMPTY_MCP_CATALOG, importedMcpServerSecret, sealNewMcpObjects } from '../../shared/crypto/mcp-create'
import { createMcpServer } from './mcp/mcp-api'
import { ownVaultKeyVersion, resealMcpGrantsOfEntry } from './mcp/mcp-grant-material'
import { commitCanonicalEntryUpdate, prepareCanonicalEntryUpdate } from './use-update-canonical-entry'
import { getEncryptedVault } from './sync/member-sync-api'
import { entriesQueryKey } from './use-entries'
import { vaultQueryKey } from './use-vault'
import { VAULTS_QUERY_KEY } from './use-vaults'
import { useMemberSyncStore } from './sync/member-sync-store'
import { isUnsupportedEntry } from '../../shared/stores/member-sync-store'
import {
  ensureWebsiteIconsUntilSettled,
  getPublicAssetsByIds,
  normalizePublicHostname,
  type PublicAsset,
} from '../../shared/api/public-assets-api'
import { extractDomain } from './components/entry-presentation'
import { releaseKey } from '../../shared/crypto/key-lifetime'
import type { MemberSecretV1, SecretKeyHandle } from '@palladin/crypto'

/** Keep crypto/save memory bounded independently from catalog request paging. */
const IMPORT_CHUNK_SIZE = 50

function isMcp(entry: ImportableEntry): entry is ParsedMcpEntry {
  return entry.type === ENTRY_TYPE_MCP
}

function isStandard(entry: ImportableEntry): entry is ParsedEntry {
  return !isMcp(entry)
}

function publicHostname(entry: ImportableEntry): string | null {
  return normalizePublicHostname(isMcp(entry) ? entry.config?.server.host ?? '' : extractDomain(entry.url) ?? '')
}

function isScript(entry: ParsedEntry): boolean {
  return entry.type === ENTRY_TYPE_SCRIPT
}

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
  entry: ImportableEntry
}

/** An overwrite the canonical Entry update can write; MCP servers are only ever created. */
type StandardOverwrite = ImportOverwrite & { entry: ParsedEntry }

export interface ImportEntriesInput {
  vaultId: string
  /** Source format id, recorded on the server-side import audit. */
  format: string
  /** New entries to create. */
  creates: ImportableEntry[]
  /** Existing entries to replace (conflict strategy = overwrite). */
  overwrites: ImportOverwrite[]
  /** Progress callback — `phase` distinguishes local encryption from server saves. */
  onProgress?: (done: number, total: number, phase: ImportPhase) => void
}

/** Client-side refusals, translated by the wizard; server rejections carry only `reason`. */
export type ImportFailureKey = 'scriptReferenceMissing' | 'scriptInvalid' | 'typeMismatch' | 'mcpInvalid' | 'mcpKeyMissing' | 'mcpOverwrite'

export interface ImportFailure {
  label: string
  reason: string
  reasonKey?: ImportFailureKey
}

export interface ImportEntriesResult {
  importedCount: number
  updatedCount: number
  /** Created Entries moved to Archive because the source marked them archived. */
  archivedCount: number
  /** Entries that were not written — server rejections are isolated via bisection, never silently dropped. */
  failed: ImportFailure[]
}

class ImportRefusal extends Error {
  readonly reasonKey: ImportFailureKey

  constructor(reasonKey: ImportFailureKey) {
    super(reasonKey)
    this.reasonKey = reasonKey
    this.name = 'ImportRefusal'
  }
}

/** A written Entry that rewritten Script refs may point at. */
interface ImportedTarget {
  entryId: string
  policy: AgentVisibilityPolicy
  sourceFieldIds?: ReadonlyMap<string, string>
}

// The built-in fields the Script reference editor offers; Agent access must also permit them.
const SCRIPT_REFERENCE_BUILTIN_FIELDS = new Set(['value', 'username', 'password', 'url', 'totp', 'notes'])

/**
 * Rewrites source Script refs onto the Entries this import wrote into `vaultId`.
 * A ref whose Entry or field was not written refuses the whole Script.
 */
function rewriteScriptRefs(
  refs: readonly ScriptRef[],
  targets: ReadonlyMap<string, ImportedTarget>,
  vaultId: string,
): ScriptRef[] {
  const rewritten = refs.map((ref): ScriptRef => {
    const target = targets.get(ref.entryId)
    if (!target) throw new ImportRefusal('scriptReferenceMissing')
    const field = SCRIPT_REFERENCE_BUILTIN_FIELDS.has(ref.field)
      ? ref.field
      : `custom:${target.sourceFieldIds?.get(ref.field.replace(/^custom:/, '')) ?? ''}`
    if (field === 'custom:' || !isScriptReferenceFieldSelectable(target.policy, field)) {
      throw new ImportRefusal('scriptReferenceMissing')
    }
    return { env: ref.env, vaultId, entryId: target.entryId, field }
  })
  if (!validateScriptRefs(rewritten, vaultId)) throw new ImportRefusal('scriptInvalid')
  return rewritten
}

/** The source ids that name exactly one written candidate; a duplicated id cannot be resolved. */
function uniqueSourceIds(entries: readonly ImportableEntry[]): Set<string> {
  const seen = new Set<string>()
  const duplicated = new Set<string>()
  for (const { sourceId } of entries) {
    if (!sourceId) continue
    if (seen.has(sourceId)) duplicated.add(sourceId)
    seen.add(sourceId)
  }
  return new Set([...seen].filter((sourceId) => !duplicated.has(sourceId)))
}

export type ImportPhase = 'encrypt' | 'save' | 'icons'

/** Human-readable reason from a ky HTTPError (FastEndpoints problem details), or a generic fallback. */
async function readErrorReason(error: unknown): Promise<string> {
  if (error instanceof ImportRefusal) return error.reasonKey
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
  if (entry.type === ENTRY_TYPE_SCRIPT) {
    if (!entry.interpreter) throw new ImportRefusal('scriptInvalid')
    return {
      type: ENTRY_TYPE_SCRIPT, script: entry.value ?? '', interpreter: entry.interpreter,
      ...(entry.execution ? { execution: entry.execution } : {}),
      refs: entry.refs ?? [], notes: entry.notes, fields: entry.fields,
    }
  }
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
  if (entry.type === ENTRY_TYPE_PASSKEY) {
    if (!entry.passkey) throw new Error('Parsed passkey has no key')
    return {
      type: ENTRY_TYPE_PASSKEY, passkey: { ...entry.passkey, notes: null, customFields: [] },
      notes: entry.notes, fields: entry.fields,
    }
  }
  if (entry.type === ENTRY_TYPE_BANK_ACCOUNT) return {
    type: ENTRY_TYPE_BANK_ACCOUNT, iban: entry.iban ?? '', accountHolder: entry.accountHolder,
    bankName: entry.bankName, bic: entry.bic, notes: entry.notes, fields: entry.fields,
  }
  // Remaining parsed entries are credentials; every other payload returns above.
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
    policy: { discoverable: !entry.hiddenFromAgents, fields: {} },
  })
}

/** Source catalog assets this catalog still serves, for entries without a hostname icon. */
async function confirmSourceCatalogAssets(
  entries: ImportableEntry[],
  websiteAssets: ReadonlyMap<string, PublicAsset>,
): Promise<Map<string, PublicAsset>> {
  const assetIds = [...new Set(entries.flatMap((entry) => {
    const hostname = publicHostname(entry)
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
        .map(publicHostname)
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

      let vaultKey: SecretKeyHandle
      try {
        vaultKey = await openMemberVaultKey(vault.memberVaultKey, memberKeyFor(privateKey))
      } catch (error) {
        throw new ImportStepError('openVaultKey', error)
      }
      const organizationId = vault.organizationId
      let discoveryKey: SecretKeyHandle | undefined
      try {
        const entryDiscoveryKey = await openVaultDiscoveryKey(vault, vaultKey)
        discoveryKey = entryDiscoveryKey
        const labelsByEntryId = new Map<string, string>()
        const archiveCandidates = new Set<string>()
        const savedArchiveIds: string[] = []
        // Source Entry id → the Entry written here, for rewriting Script refs.
        const sources = [...input.creates, ...input.overwrites.map(({ entry }) => entry)]
        const resolvableSourceIds = uniqueSourceIds(sources.filter((entry) => isMcp(entry) || !isScript(entry)))
        const standardCreates = input.creates.filter(isStandard)
        const standardOverwrites = input.overwrites.flatMap(({ entryId, entry }) => isMcp(entry) ? [] : [{ entryId, entry }])
        const createdTargets = new Map<string, ImportedTarget & { sourceId: string }>()
        const importedTargets = new Map<string, ImportedTarget>()
        const recordTarget = (entry: ParsedEntry, entryId: string, policy: AgentVisibilityPolicy) => {
          if (!entry.sourceId || !resolvableSourceIds.has(entry.sourceId)) return
          importedTargets.set(entry.sourceId, { entryId, policy, sourceFieldIds: entry.sourceFieldIds })
        }
        let importedCount = 0
        let updatedCount = 0
        let archivedCount = 0
        let encryptedCount = 0
        const failed: ImportFailure[] = []
        const fail = async (label: string, error: unknown) => {
          failed.push({
            label,
            reason: await readErrorReason(error),
            ...(error instanceof ImportRefusal ? { reasonKey: error.reasonKey } : {}),
          })
        }
        const reportSaveProgress = () => input.onProgress?.(importedCount + updatedCount + failed.length, total, 'save')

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
            for (const { entryId } of chunk) {
              const target = createdTargets.get(entryId)
              if (target) importedTargets.set(target.sourceId, target)
            }
            reportSaveProgress()
          } catch (error) {
            if (chunk.length === 1) {
              await fail(labelsByEntryId.get(chunk[0].entryId) ?? '', error)
              reportSaveProgress()
              return
            }
            const mid = Math.ceil(chunk.length / 2)
            await saveChunk(chunk.slice(0, mid))
            await saveChunk(chunk.slice(mid))
          }
        }

        const createAll = async (creates: ParsedEntry[]) => {
          for (let offset = 0; offset < creates.length; offset += IMPORT_CHUNK_SIZE) {
            const sourceChunk = creates.slice(offset, offset + IMPORT_CHUNK_SIZE)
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
                }, memberSecret, vaultKey, entryDiscoveryKey, 1)
                encryptedChunk.push({
                  entryId,
                  ...material,
                  deliveryPolicy: deliveryPolicyFor(entry.type),
                })
                labelsByEntryId.set(entryId, entry.label)
                if (entry.sourceId && resolvableSourceIds.has(entry.sourceId)) {
                  createdTargets.set(entryId, {
                    sourceId: entry.sourceId, entryId, policy: draft.policy, sourceFieldIds: entry.sourceFieldIds,
                  })
                }
                if (entry.archived) archiveCandidates.add(entryId)
                input.onProgress?.(++encryptedCount, standardCreates.length, 'encrypt')
              }
            } catch (error) {
              throw new ImportStepError('encrypt', error)
            }
            await saveChunk(encryptedChunk)
          }
        }

        // The import batch creates Active Entries only; archived source rows
        // then take the regular Archive lifecycle transition, one at a time.
        const archiveSaved = async () => {
          for (const entryId of savedArchiveIds.splice(0)) {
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
                entryKeyRevision: '1',
                entryKeyVersion: detail.currentKeyVersion + 1,
                memberIndexRevision: (BigInt(detail.memberIndexRevision) + 1n).toString(),
                vaultKeyVersion: vault.currentKeyEpoch.vaultKeyVersion,
                vdkVersion: vault.currentKeyEpoch.vdkVersion,
                memberKeyGeneration: vault.memberKeyGeneration,
              }, secret, vaultKey, entryDiscoveryKey, 3)
              if (useAuthStore.getState().privateKey !== privateKey) throw new VaultLockedError()
              await archiveCanonicalEntry(input.vaultId, entryId, {
                baseRevision: detail.currentRevision,
                newEntryKey: envelopes.entryKey,
                memberSecret: envelopes.memberSecret,
                memberIndex: envelopes.memberIndex,
              })
              archivedCount += 1
            } catch (error) {
              await fail(labelsByEntryId.get(entryId) ?? '', error)
            }
          }
        }

        const overwriteMaterial = async (
          detail: Awaited<ReturnType<typeof getCanonicalEntry>>,
          previous: MemberSecretV1,
          nextSecret: MemberSecretV1,
          grants: OrgGrant[],
        ) => {
          const entryId = detail.id
          const storedPolicy = detail.deliveryPolicy
          if (storedPolicy === 'callOnly') throw new ImportRefusal('typeMismatch')
          const nextRevision = (BigInt(detail.currentRevision) + 1n).toString()
          const agentDiscoveryChanged = JSON.stringify(projectAgentDiscovery(previous))
            !== JSON.stringify(projectAgentDiscovery(nextSecret))
          const envelopes = await sealCanonicalEntry({
            organizationId: detail.organizationId, vaultId: detail.vaultId, entryId,
            revision: nextRevision,
            entryKeyRevision: '1',
            entryKeyVersion: detail.currentKeyVersion + 1,
            memberIndexRevision: (BigInt(detail.memberIndexRevision) + 1n).toString(),
            agentDiscoveryRevision: (BigInt(detail.agentDiscoveryRevisionHighWatermark) + 1n).toString(),
            vaultKeyVersion: vault.currentKeyEpoch.vaultKeyVersion,
            vdkVersion: vault.currentKeyEpoch.vdkVersion,
            memberKeyGeneration: vault.memberKeyGeneration,
          }, nextSecret, vaultKey, entryDiscoveryKey, 2)
          const deliveryPolicy = updatedDeliveryPolicy(normalizeEntryType(nextSecret.entryType), storedPolicy)
          const material = {
            baseRevision: detail.currentRevision,
            newEntryKey: envelopes.entryKey,
            memberSecret: envelopes.memberSecret,
            memberIndex: envelopes.memberIndex,
            agentDiscoveryChanged,
            ...(agentDiscoveryChanged && envelopes.agentDiscovery ? { agentDiscovery: envelopes.agentDiscovery } : {}),
            deliveryPolicy,
            grantEnvelopes: [] as CanonicalGrantEnvelope[],
            mcpGrantPackages: await resealMcpGrantsOfEntry({ organizationId: detail.organizationId, vaultId: input.vaultId, vaultKey, vaultKeyVersion: ownVaultKeyVersion(vault) }, privateKey,
              { entryId, revision: nextRevision, secret: nextSecret }),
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
            material.grantEnvelopes.push(await buildGrantEnvelope({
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
              deliveryPolicy: GRANT_DELIVERY_POLICY[deliveryPolicy],
              ...(grant.expiresAt ? { expiresAt: grant.expiresAt } : {}),
              ...(grant.queryLimit !== null && grant.queryLimit !== undefined
                ? { remainingUses: grant.queryLimit - (grant.queryCount ?? 0) }
                : {}),
            }))
          }
          return material
        }

        const overwriteAll = async (overwrites: StandardOverwrite[]) => {
          for (const { entryId, entry } of overwrites) {
            try {
              if (useAuthStore.getState().privateKey !== privateKey) throw new VaultLockedError()
              if (isUnsupportedEntry(useMemberSyncStore.getState().vaults, input.vaultId, entryId)) {
                throw new ImportRefusal('typeMismatch')
              }
              const [detail, grants] = await Promise.all([
                getCanonicalEntry(input.vaultId, entryId),
                isScript(entry) ? [] : activeCoveringGrants(input.vaultId, entryId),
              ])
              const previous = await openMemberSecret(detail.entryKey, detail.memberSecret, vaultKey, {
                organizationId: detail.organizationId, vaultId: detail.vaultId,
                entryId: detail.id, revision: detail.currentRevision,
              })
              // Overwriting would destroy a stored passkey key or turn another type into a passkey.
              if ((previous.entryType === 'passkey') || entry.type === ENTRY_TYPE_PASSKEY) throw new ImportRefusal('typeMismatch')
              // A bank account stays hidden from Agents and keeps no Grants; another type would change both.
              if ((previous.entryType === 'bankAccount') !== (entry.type === ENTRY_TYPE_BANK_ACCOUNT)) throw new ImportRefusal('typeMismatch')
              // The Entry keeps its delivery policy, so a Script never replaces a non-Script or vice versa.
              if ((previous.entryType === 'script') !== isScript(entry)) throw new ImportRefusal('typeMismatch')
              const hostname = normalizePublicHostname(extractDomain(entry.url) ?? '')
              const draft = toImportDraft(
                previous.discoverable === false ? { ...entry, hiddenFromAgents: true } : entry,
                hostname ? publicAssets.get(hostname) : undefined, catalogAssets)
              const nextSecret = toMemberSecret({
                label: draft.memberLabel, agentLabel: draft.agentLabel, description: draft.description,
                type: draft.entryType, payload: draft.content, policy: draft.policy,
                iconReference: draft.iconReference, color: draft.color,
                vaultId: input.vaultId,
              })
              if (isScript(entry)) {
                // Script packages of active ScriptExecution grants are rebuilt exactly as in an Entry edit.
                const prepared = await prepareCanonicalEntryUpdate(input.vaultId, {
                  detail, vault, cryptoSessionGeneration,
                  previousCanonicalMemberSecret: previous, nextCanonicalMemberSecret: nextSecret,
                })
                await commitCanonicalEntryUpdate(input.vaultId, entryId, prepared.material)
              } else {
                await commitCanonicalEntryUpdate(input.vaultId, entryId, await overwriteMaterial(detail, previous, nextSecret, grants))
              }
              updatedCount += 1
              recordTarget(entry, entryId, draft.policy)
            } catch (error) {
              await fail(entry.label ?? '', error)
            }
            reportSaveProgress()
          }
        }

        // Scripts are written last, once every Entry they may reference exists in this Vault.
        await createAll(standardCreates.filter((entry) => !isScript(entry)))
        await archiveSaved()
        await overwriteAll(standardOverwrites.filter(({ entry }) => !isScript(entry)))

        const withRewrittenRefs = (entry: ParsedEntry): ParsedEntry | null => {
          try {
            const rewritten = { ...entry, refs: rewriteScriptRefs(entry.refs ?? [], importedTargets, input.vaultId) }
            const draft = toImportDraft(rewritten)
            // Refuse an unencodable Script here rather than abort the whole batch while sealing.
            encodeMemberSecret(toMemberSecret({
              label: draft.memberLabel, agentLabel: draft.agentLabel, type: draft.entryType,
              payload: draft.content, policy: draft.policy, vaultId: input.vaultId,
            }))
            return rewritten
          } catch (error) {
            const reasonKey = error instanceof ImportRefusal ? error.reasonKey : 'scriptInvalid'
            failed.push({ label: entry.label, reason: reasonKey, reasonKey })
            reportSaveProgress()
            return null
          }
        }
        await createAll(standardCreates.filter(isScript).flatMap((entry) => withRewrittenRefs(entry) ?? []))
        await archiveSaved()
        await overwriteAll(standardOverwrites.filter(({ entry }) => isScript(entry)).flatMap((overwrite) => {
          const entry = withRewrittenRefs(overwrite.entry)
          return entry ? [{ ...overwrite, entry }] : []
        }))

        // A server is created on its own and after the Key it uses.
        const importedReference = (sourceId: string | undefined, type: ParsedEntry['type']) =>
          sources.some((entry) => entry.sourceId === sourceId && entry.type === type) ? importedTargets.get(sourceId!)?.entryId : undefined
        const createServer = async (entry: ParsedMcpEntry) => {
          if (!entry.config) throw new ImportRefusal('mcpInvalid')
          const { auth, signInEntryId, ...config } = entry.config
          const keyEntryId = auth.kind === 'header' ? importedReference(auth.keyEntryId, ENTRY_TYPE_KEY) : undefined
          if (auth.kind === 'header' && !keyEntryId) throw new ImportRefusal('mcpKeyMissing')
          const hostname = publicHostname(entry)
          let secret: MemberSecretV1
          try {
            secret = importedMcpServerSecret({
              ...entry, icon: importIconReference(entry.icon, hostname ? publicAssets.get(hostname) : undefined, catalogAssets),
              config: {
                ...config, auth: auth.kind === 'header' ? { ...auth, keyEntryId } : auth,
                signInEntryId: importedReference(signInEntryId, ENTRY_TYPE_CREDENTIAL),
              },
            })
          } catch {
            throw new ImportRefusal('mcpInvalid')
          }
          const [challenge] = await issueEntryCreationChallenges(input.vaultId, 1)
          const { entryId } = challenge
          const material = await sealCanonicalEntry({
            organizationId, vaultId: vault.id, entryId, revision: '1',
            vaultKeyVersion: vault.currentKeyEpoch.vaultKeyVersion, vdkVersion: vault.currentKeyEpoch.vdkVersion,
            memberKeyGeneration: vault.memberKeyGeneration,
          }, secret, vaultKey, entryDiscoveryKey, 1)
          const objects = sealNewMcpObjects(secret, { organizationId, vaultId: vault.id, entryId }, { catalog: EMPTY_MCP_CATALOG })
          assertUnlockSession()
          try {
            await createMcpServer(vault.id, {
              entry: { vaultId: vault.id, entryId, ...material, deliveryPolicy: 'callOnly' },
              ...(keyEntryId ? { keyEntryId } : {}), ...objects,
            })
          } catch (error) {
            throw await hasApiErrorKey(error, 'key-entry-unavailable') ? new ImportRefusal('mcpKeyMissing') : error
          }
          importedCount += 1
          labelsByEntryId.set(entryId, entry.label)
          if (entry.archived) savedArchiveIds.push(entryId)
        }
        for (const entry of input.creates.filter(isMcp)) {
          await createServer(entry).catch((error: unknown) => fail(entry.label, error))
          reportSaveProgress()
        }
        await archiveSaved()
        for (const { entry } of input.overwrites) if (isMcp(entry)) await fail(entry.label, new ImportRefusal('mcpOverwrite'))

        return { importedCount, updatedCount, archivedCount, failed }
      } finally {
        releaseKey(vaultKey)
        releaseKey(discoveryKey)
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
