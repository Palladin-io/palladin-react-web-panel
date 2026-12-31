import type { ScriptExecutionMetadataV1 } from '@palladin/crypto'
import type { McpServerConfig } from '../../../shared/crypto/mcp-create'
import type { ImportedPasskey } from '../import/passkey'
import { ENTRY_TYPE_CREDENTIAL, ENTRY_TYPE_MCP, type CustomField, type EntryType, type ScriptRef } from '../types'

/**
 * A decrypted entry ready for export. `value` holds a KEY entry's single secret;
 * `username`/`password` hold a CREDENTIAL. `folder` is the owning vault name,
 * used as the CSV `folder` column.
 */
export interface ExportEntry {
  /** Source Entry id; lets the importer rewrite Script refs onto the new Entries. */
  id?: string
  name: string
  type: EntryType | typeof ENTRY_TYPE_MCP
  username?: string
  password?: string
  value?: string
  url?: string
  notes?: string
  totp?: string
  cardholderName?: string
  cardNumber?: string
  cvv?: string
  expiryMonth?: string
  expiryYear?: string
  billingAddress?: string
  iban?: string
  accountHolder?: string
  bankName?: string
  bic?: string
  agentLabel?: string
  description?: string
  icon?: string
  color?: string
  /** False for an Entry hidden from Agents; the importer keeps it hidden. */
  discoverable?: boolean
  agentFieldAccess?: Record<string, string>
  customFields?: CustomField[]
  interpreter?: string
  execution?: ScriptExecutionMetadataV1
  refs?: ScriptRef[]
  /** MCP servers only; the reference to a Key or sign-in Entry outside the file is left out. */
  mcp?: McpServerConfig
  /** Passkeys only (JSON): every stored field, so a Palladin import restores the same passkey. */
  passkey?: ImportedPasskey
  folder?: string
  state?: 'active' | 'archived' | 'deleted'
  revision?: string
  historical?: boolean
}

export interface ExportVault {
  id: string
  name: string
  entries: ExportEntry[]
}

const CSV_HEADERS = ['name', 'url', 'username', 'password', 'note', 'totp', 'folder', 'state', 'revision', 'historical',
  'type', 'cardholderName', 'cardNumber', 'cvv', 'expiryMonth', 'expiryYear', 'billingAddress',
  'description', 'interpreter', 'scriptRefs', 'customFields', 'discoverable',
  'iban', 'accountHolder', 'bankName', 'bic']

/** Quote a field per RFC 4180 when it contains a delimiter, quote, or newline. */
function secretCsvField(value: string | undefined): string {
  const raw = value ?? ''
  if (/[",\r\n]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`
  }
  return raw
}

/** Prefixes `'` so spreadsheets do not evaluate a metadata cell as a formula. */
function csvField(value: string | undefined): string {
  const raw = value ?? ''
  return secretCsvField(/^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw)
}

/**
 * Serialise entries to Palladin CSV — a superset of the generic
 * `name,url,username,password,note` header (importable 1:1 into Chrome /
 * Bitwarden) plus `totp,folder`, which importers that don't know them ignore.
 *
 * KEY entries have no username/password, so their single secret is written to
 * the `password` column — the complete representation lives in the
 * JSON export, not here.
 *
 * Metadata cells are neutralised against spreadsheet formula injection; secret
 * cells (password/value, TOTP, card number, CVV) stay byte-exact so other
 * password managers import them unchanged.
 */
export function toPalladinCsv(entries: ExportEntry[]): string {
  const lines = [CSV_HEADERS.join(',')]
  for (const entry of entries) {
    // KEY and SCRIPT carry their secret in `value`; CREDENTIAL in `password`.
    const password = entry.type === ENTRY_TYPE_CREDENTIAL ? entry.password : entry.value
    lines.push(
      [
        csvField(entry.name),
        csvField(entry.url),
        csvField(entry.username),
        secretCsvField(password),
        csvField(entry.notes),
        secretCsvField(entry.totp),
        csvField(entry.folder),
        csvField(entry.state),
        csvField(entry.revision),
        csvField(entry.historical ? 'true' : 'false'),
        csvField(String(entry.type)),
        csvField(entry.cardholderName),
        secretCsvField(entry.cardNumber),
        secretCsvField(entry.cvv),
        csvField(entry.expiryMonth),
        csvField(entry.expiryYear),
        csvField(entry.billingAddress),
        csvField(entry.description),
        csvField(entry.interpreter),
        csvField(entry.refs?.length ? JSON.stringify(entry.refs) : undefined),
        secretCsvField(entry.customFields?.length ? JSON.stringify(entry.customFields) : undefined),
        csvField(entry.discoverable === undefined ? undefined : String(entry.discoverable)),
        csvField(entry.iban),
        csvField(entry.accountHolder),
        csvField(entry.bankName),
        csvField(entry.bic),
      ].join(','),
    )
  }
  // RFC 4180 uses CRLF line breaks.
  return lines.join('\r\n')
}

/**
 * Serialise vaults to the native Palladin JSON schema (v1), a complete backup of
 * every decrypted Entry field. The `palladin-json` importer restores everything except
 * the Agent access policy, which restarts from new-Entry defaults but keeps a hidden
 * Entry hidden; Script refs are
 * rewritten from the source Entry `id`s onto the newly imported Entries. The file is plaintext —
 * `encrypted:false` is explicit so a future encrypted variant is distinguishable.
 */
export function toPalladinJson(vaults: ExportVault[]): string {
  const exportedIds = new Set(vaults.flatMap((vault) => vault.entries.map((entry) => entry.id)))
  const payload = {
    version: 1 as const,
    exportedAt: new Date().toISOString(),
    encrypted: false as const,
    vaults: vaults.map((vault) => ({
      id: vault.id,
      name: vault.name,
      entries: vault.entries.map((entry) => ({
        id: entry.id,
        name: entry.name,
        type: entry.type,
        username: entry.username,
        password: entry.password,
        value: entry.value,
        urlDomain: entry.url,
        notes: entry.notes,
        totp: entry.totp,
        cardholderName: entry.cardholderName,
        cardNumber: entry.cardNumber,
        cvv: entry.cvv,
        expiryMonth: entry.expiryMonth,
        expiryYear: entry.expiryYear,
        billingAddress: entry.billingAddress,
        iban: entry.iban,
        accountHolder: entry.accountHolder,
        bankName: entry.bankName,
        bic: entry.bic,
        agentLabel: entry.agentLabel,
        description: entry.description,
        icon: entry.icon,
        color: entry.color,
        interpreter: entry.interpreter,
        execution: entry.execution,
        refs: entry.refs,
        passkey: entry.passkey,
        ...(entry.mcp ? { ...withExportedReferences(entry.mcp, exportedIds), discoverable: entry.discoverable } : {}),
        customFields: entry.customFields,
        discoverable: entry.discoverable,
        agentFieldAccess: entry.agentFieldAccess,
        state: entry.state,
        revision: entry.revision,
        historical: entry.historical,
      })),
    })),
  }
  return JSON.stringify(payload, null, 2)
}

function withExportedReferences({ auth, signInEntryId, ...config }: McpServerConfig, exportedIds: ReadonlySet<string | undefined>): McpServerConfig {
  return {
    ...config,
    auth: auth.kind === 'header' && !exportedIds.has(auth.keyEntryId) ? { ...auth, keyEntryId: undefined } : auth,
    signInEntryId: exportedIds.has(signInEntryId) ? signInEntryId : undefined,
  }
}
