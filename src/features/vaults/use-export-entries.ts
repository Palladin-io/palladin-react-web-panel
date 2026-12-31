import { useMutation } from '@tanstack/react-query'
import { HTTPError } from 'ky'
import { openHistoricalMemberSecret, openMemberSecret } from '../../shared/crypto/entry-protocol'
import { fromMemberSecret, legacyCustomFields } from '../../shared/crypto/entry-draft'
import { mcpServerConfig } from '../../shared/crypto/mcp-create'
import { openMemberVaultKey } from '../../shared/crypto/vault-protocol'
import { presentationIconReference, wipe, type MemberSecretV1, type SecretKeyHandle } from '@palladin/crypto'
import { memberKeyFor, useAuthStore } from '../auth'
import { getCanonicalEntry, getEntryHistory, type CanonicalEntryDetail } from './api/vault-api'
import { toPalladinCsv, toPalladinJson, type ExportEntry, type ExportVault } from './export'
import { toCxfJson } from './export/cxf'
import { passkeyFields } from './import/passkey'
import { ENTRY_TYPE_BANK_ACCOUNT, ENTRY_TYPE_CREDENTIAL, ENTRY_TYPE_CREDIT_CARD, ENTRY_TYPE_KEY, ENTRY_TYPE_MCP, ENTRY_TYPE_SCRIPT } from './types'
import { getEncryptedVault } from './sync/member-sync-api'
import { useMemberSyncStore, type DecryptedMemberVault, type MemberEntryState, type MemberIndexRecord } from './sync/member-sync-store'
import { releaseKey } from '../../shared/crypto/key-lifetime'

export type ExportFormat = 'csv' | 'json' | 'cxf'

export interface ExportEntriesInput {
  vaults: { id: string; name: string }[]
  format: ExportFormat
  includeArchived: boolean
  includeDeleted: boolean
  includeHistory: boolean
  signal?: AbortSignal
  onProgress?: (done: number, total: number) => void
  /** Called synchronously while the plaintext byte buffer is live. */
  onFileReady: (file: { filename: string; mime: string; content: Uint8Array }) => void
}

export interface ExportEntriesResult {
  totalEntries: number
  perVault: { id: string; count: number }[]
  format: ExportFormat
}

export class ExportProjectionUnavailableError extends Error {
  constructor() {
    super('A selected Entry does not have a valid unlocked Member projection')
    this.name = 'ExportProjectionUnavailableError'
  }
}

const EXPORT_FETCH_CONCURRENCY = 8
const MAXIMUM_EXPORT_ENTRIES = 20_000
const MAXIMUM_HISTORY_VERSIONS_PER_ENTRY = 100
const MAXIMUM_EXPORT_ROWS = 50_000

function isPurgedOnServer(error: unknown): boolean {
  return error instanceof HTTPError && error.response.status === 404
}

function throwIfCancelled(signal: AbortSignal | undefined, privateKey: SecretKeyHandle) {
  signal?.throwIfAborted()
  if (useAuthStore.getState().privateKey !== privateKey) throw new DOMException('Vault locked', 'AbortError')
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  signal: AbortSignal | undefined,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let cursor = 0
  async function worker() {
    while (cursor < items.length) {
      signal?.throwIfAborted()
      const index = cursor++
      results[index] = await fn(items[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

type ExportScope = Pick<ExportEntriesInput, 'vaults' | 'format' | 'includeArchived' | 'includeDeleted'>

function selectedStates(input: ExportScope): ReadonlySet<MemberEntryState> {
  return new Set<MemberEntryState>([
    'active',
    ...(input.includeArchived ? ['archived' as const] : []),
    ...(input.includeDeleted ? ['deleted' as const] : []),
  ])
}

function isLeftOut(record: MemberIndexRecord, format: ExportFormat): boolean {
  const type = record.payload?.entryType
  if (format === 'cxf') return type !== 'credential' && type !== 'passkey'
  return type === 'unsupported' || (format === 'csv' && (type === 'passkey' || type === 'mcp'))
}

export interface ExportScopeCounts {
  /** Passkeys in the scope: written to JSON and CXF, left out of CSV. */
  passkeys: number
  /** Types added by a newer client, MCP servers in CSV and everything but logins in CXF: never written. */
  leftOut: number
}

/** What the export scope holds that the dialog reports separately. */
export function countExportScope(vaults: ReadonlyMap<string, DecryptedMemberVault>, scope: ExportScope): ExportScopeCounts {
  const states = selectedStates(scope)
  const records = scope.vaults.flatMap(({ id }) => [...vaults.get(id)?.entries.values() ?? []])
    .filter((record) => states.has(record.state))
  return {
    passkeys: records.filter((record) => record.payload?.entryType === 'passkey').length,
    leftOut: records.filter((record) => record.payload?.entryType !== 'passkey' && isLeftOut(record, scope.format)).length,
  }
}

function toExportEntry(
  id: string,
  memberSecret: MemberSecretV1,
  folder: string,
  state: MemberEntryState,
  revision: string,
  historical = false,
): ExportEntry {
  const lifecycle = { folder, state, revision, ...(historical ? { historical: true } : {}) }
  if (memberSecret.entryType === 'mcp') return {
    id, name: memberSecret.memberLabel, type: ENTRY_TYPE_MCP, notes: memberSecret.content.notes ?? undefined,
    agentLabel: memberSecret.agentLabel ?? undefined, description: memberSecret.description ?? undefined,
    icon: presentationIconReference(memberSecret.icon) ?? undefined, color: memberSecret.color ?? undefined,
    customFields: legacyCustomFields(memberSecret), mcp: mcpServerConfig(memberSecret), discoverable: memberSecret.discoverable, ...lifecycle,
  }
  const secret = fromMemberSecret(memberSecret)
  const common = {
    id,
    name: secret.memberLabel,
    type: secret.entryType,
    notes: secret.content.notes,
    agentLabel: secret.agentLabel || undefined,
    description: secret.description,
    icon: secret.iconReference,
    color: secret.color,
    discoverable: secret.agentVisibilityPolicy.discoverable,
    agentFieldAccess: { ...secret.agentVisibilityPolicy.fields },
    customFields: secret.content.fields?.map((field) => ({ ...field })),
    ...lifecycle,
  }
  if (secret.content.type === ENTRY_TYPE_KEY) return { ...common, value: secret.content.value, url: secret.content.url }
  if (secret.content.type === ENTRY_TYPE_SCRIPT) return {
    ...common,
    value: secret.content.script,
    interpreter: secret.content.interpreter,
    execution: secret.content.execution,
    refs: secret.content.refs?.map((ref) => ({ ...ref })),
  }
  if (secret.content.type === ENTRY_TYPE_CREDIT_CARD) return {
    ...common,
    cardholderName: secret.content.cardholderName,
    cardNumber: secret.content.cardNumber,
    cvv: secret.content.cvv,
    expiryMonth: secret.content.expiryMonth,
    expiryYear: secret.content.expiryYear,
    billingAddress: secret.content.billingAddress,
  }
  if (secret.content.type === ENTRY_TYPE_BANK_ACCOUNT) return {
    ...common,
    iban: secret.content.iban,
    accountHolder: secret.content.accountHolder,
    bankName: secret.content.bankName,
    bic: secret.content.bic,
  }
  if (memberSecret.entryType === 'passkey') return { ...common, passkey: passkeyFields(memberSecret.content) }
  if (secret.content.type !== ENTRY_TYPE_CREDENTIAL) throw new ExportProjectionUnavailableError()
  return {
    ...common,
    username: secret.content.username,
    password: secret.content.password,
    url: secret.content.url,
    totp: secret.content.totp,
  }
}

async function loadHistory(
  detail: CanonicalEntryDetail,
  vaultKey: SecretKeyHandle,
  folder: string,
  state: MemberEntryState,
  signal: AbortSignal | undefined,
): Promise<ExportEntry[]> {
  const rows: ExportEntry[] = []
  const cursors = new Set<string>()
  let beforeRevision: string | undefined
  do {
    signal?.throwIfAborted()
    const page = await getEntryHistory(detail.vaultId, detail.id, beforeRevision, signal)
    for (const item of page.items) {
      if (item.revision === detail.currentRevision) continue
      if (rows.length >= MAXIMUM_HISTORY_VERSIONS_PER_ENTRY) {
        throw new ExportProjectionUnavailableError()
      }
      const secret = await openHistoricalMemberSecret(item.entryKey, item.memberSecret, vaultKey, {
        organizationId: detail.organizationId, vaultId: detail.vaultId,
        entryId: detail.id, revision: item.revision,
      })
      rows.push(toExportEntry(detail.id, secret, folder, state, item.revision, true))
    }
    const next = page.nextBeforeRevision ?? undefined
    if (next && (!cursors.add(next) || next === beforeRevision)) throw new ExportProjectionUnavailableError()
    beforeRevision = next
  } while (beforeRevision)
  return rows
}

function clearPlaintext(vaults: ExportVault[]) {
  for (const vault of vaults) {
    vault.name = ''
    for (const entry of vault.entries) {
      entry.name = ''
      entry.username = ''
      entry.password = ''
      entry.value = ''
      entry.url = ''
      entry.notes = ''
      entry.totp = ''
      entry.cardholderName = ''
      entry.cardNumber = ''
      entry.cvv = ''
      entry.expiryMonth = ''
      entry.expiryYear = ''
      entry.billingAddress = ''
      entry.iban = ''
      entry.accountHolder = ''
      entry.bankName = ''
      entry.bic = ''
      entry.agentLabel = ''
      entry.description = ''
      entry.customFields?.splice(0)
      entry.refs?.splice(0)
      entry.mcp = undefined
      entry.passkey = undefined
      entry.folder = ''
    }
    vault.entries.length = 0
  }
  vaults.length = 0
}

function timestampSlug(): string {
  return new Date().toISOString().slice(0, 10)
}

export function useExportEntries() {
  return useMutation({
    mutationFn: async (input: ExportEntriesInput): Promise<ExportEntriesResult> => {
      const privateKey = useAuthStore.getState().privateKey
      if (!privateKey) throw new DOMException('Vault locked', 'AbortError')
      throwIfCancelled(input.signal, privateKey)

      const states = selectedStates(input)
      const store = useMemberSyncStore.getState()
      const selected = input.vaults.map((target) => {
        const vault = store.vaults.get(target.id)
        if (!vault?.metadata || vault.status !== 'ready') throw new ExportProjectionUnavailableError()
        const entries = [...vault.entries.values()].filter((entry) => states.has(entry.state) && !isLeftOut(entry, input.format))
        if (entries.some((entry) => entry.corrupt || !entry.payload)) throw new ExportProjectionUnavailableError()
        return { target, vault, metadata: vault.metadata, entries }
      })
      const currentCount = selected.reduce((sum, item) => sum + item.entries.length, 0)
      if (currentCount > MAXIMUM_EXPORT_ENTRIES) throw new ExportProjectionUnavailableError()

      let done = 0
      const total = currentCount
      input.onProgress?.(0, total)
      const exportVaults: ExportVault[] = []
      const perVault: { id: string; count: number }[] = []
      let fileBytes: Uint8Array | undefined

      try {
        for (const { target, metadata, entries } of selected) {
          throwIfCancelled(input.signal, privateKey)
          const encryptedVault = await getEncryptedVault(target.id, input.signal)
          const vaultKey = await openMemberVaultKey(encryptedVault.memberVaultKey, memberKeyFor(privateKey))
          try {
            const rows = await mapWithConcurrency(
              entries,
              EXPORT_FETCH_CONCURRENCY,
              input.signal,
              async (record) => {
                throwIfCancelled(input.signal, privateKey)
                try {
                  const detail = await getCanonicalEntry(target.id, record.entryId, input.signal)
                  const secret = await openMemberSecret(detail.entryKey, detail.memberSecret, vaultKey, {
                    organizationId: detail.organizationId, vaultId: detail.vaultId,
                    entryId: detail.id, revision: detail.currentRevision,
                  })
                  const result = [toExportEntry(
                    detail.id,
                    secret,
                    metadata.name,
                    record.state,
                    detail.currentRevision,
                  )]
                  // CXF has no versions; history would only be decrypted and counted, never written.
                  if (input.includeHistory && input.format !== 'cxf') {
                    result.push(...await loadHistory(detail, vaultKey, metadata.name, record.state, input.signal))
                  }
                  return result
                } catch (error) {
                  // A purged Entry can linger in the local index until the next full sync; it has nothing to export.
                  if (isPurgedOnServer(error)) return []
                  throw error
                } finally {
                  input.onProgress?.(++done, total)
                }
              },
            )
            const flat = rows.flat()
            if (exportVaults.reduce((sum, item) => sum + item.entries.length, 0) + flat.length
              > MAXIMUM_EXPORT_ROWS) throw new ExportProjectionUnavailableError()
            exportVaults.push({ id: target.id, name: metadata.name, entries: flat })
            perVault.push({ id: target.id, count: flat.length })
          } finally {
            releaseKey(vaultKey)
          }
        }

        throwIfCancelled(input.signal, privateKey)
        const slug = timestampSlug()
        const filename = input.format === 'cxf' ? `palladin-export-${slug}-cxf.json` : `palladin-export-${slug}.${input.format}`
        const mime = input.format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json'
        const serialized = input.format === 'csv'
          ? toPalladinCsv(exportVaults.flatMap((vault) => vault.entries))
          : input.format === 'cxf' ? toCxfJson(exportVaults) : toPalladinJson(exportVaults)
        fileBytes = new TextEncoder().encode(serialized)
        input.onFileReady({ filename, mime, content: fileBytes })
        return {
          totalEntries: perVault.reduce((sum, item) => sum + item.count, 0),
          perVault,
          format: input.format,
        }
      } finally {
        if (fileBytes) wipe(fileBytes)
        clearPlaintext(exportVaults)
      }
    },
    gcTime: 0,
  })
}
