import { randomUuid } from '../../../shared/crypto/random-uuid'
import { parseOtpauthUri, parseScriptExecutionMetadata } from '@palladin/crypto'
import { compactBankCode, isValidBic, isValidIban } from '../../../shared/lib/iban'
import {
  ENTRY_TYPE_BANK_ACCOUNT, ENTRY_TYPE_CREDENTIAL, ENTRY_TYPE_CREDIT_CARD, ENTRY_TYPE_MCP, ENTRY_TYPE_PASSKEY, ENTRY_TYPE_SCRIPT, SCRIPT_INTERPRETERS, isTotpField,
  type CustomField, type ScriptRef,
} from '../types'
import { extractDomain } from '../components/entry-presentation'
import { isSignInMethodField, parseSignInBinding } from '../sign-in-method'
import { parseMcpServerConfig } from './mcp'
import type { ImportedPasskey } from './passkey'
import type { PasskeySkipReason } from '../../../shared/crypto/passkey-import'
import type { ImportableEntry, ParsedEntry, SkippedTally } from './types'

/**
 * A loosely-typed entry as produced by a format extractor, before normalisation.
 * Extractors fill whatever fields the source carries; `normalizeEntry` trims
 * them, canonicalises the TOTP seed, and back-fills a label from the URL host.
 */
export interface RawEntry {
  label?: string
  type?: ImportableEntry['type']
  /** Untrusted MCP server candidate (Palladin JSON). */
  mcp?: unknown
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
  hiddenFromAgents?: boolean
  description?: string
  icon?: string
  color?: string
  /** Untrusted custom field candidates; only well-shaped items survive normalisation. */
  fields?: unknown
  sourceId?: string
  /** Untrusted Script contract candidates (Palladin JSON). */
  interpreter?: string
  execution?: unknown
  refs?: unknown
  /** A row the source format cannot restore, tallied under this reason. */
  unsupported?: 'script' | 'unsupportedType' | PasskeySkipReason
  /** A passkey whose key the core already accepted. */
  passkey?: ImportedPasskey
  /** Palladin export lifecycle: deleted and historical rows are skipped, archived rows stay archived. */
  state?: 'active' | 'archived' | 'deleted'
  historical?: boolean
}

function clean(value: string | undefined | null): string | undefined {
  if (value == null) return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

/**
 * A bare Base32 secret (Dashlane `otpSecret`, some Bitwarden exports) contains
 * only the RFC 4648 alphabet, optionally with padding or grouping spaces.
 */
function looksLikeBareSecret(value: string): boolean {
  return /^[A-Z2-7\s=]+$/i.test(value) && /[A-Z2-7]/i.test(value)
}

/**
 * Canonicalise a TOTP seed to a full `otpauth://` URI. Full URIs (Safari,
 * 1Password, Bitwarden, KeePass) pass through untouched; a bare Base32 secret is
 * wrapped with the entry label as the account and the URL host as the issuer.
 * Returns undefined for anything that is neither, so a stray value never becomes
 * a broken authenticator entry.
 */
export function normalizeTotp(
  raw: string | undefined,
  label: string,
  host: string | undefined,
): string | undefined {
  const value = clean(raw)
  if (!value) return undefined
  if (/^otpauth:\/\//i.test(value)) return value
  const secret = value.replace(/\s+/g, '')
  if (!looksLikeBareSecret(secret)) return undefined
  const account = encodeURIComponent(label || 'Palladin')
  const params = new URLSearchParams({ secret: secret.toUpperCase() })
  if (host) params.set('issuer', host)
  return `otpauth://totp/${account}?${params.toString()}`
}

/**
 * Normalise a raw extractor entry: trim every field, derive a label from the URL
 * host when the source has no title (Firefox), and canonicalise the TOTP seed.
 * Returns null when the entry carries no usable secret material (no password,
 * value, or username) — the caller counts those as skipped.
 */
function importedCustomFields(raw: unknown): Pick<ParsedEntry, 'fields' | 'sourceFieldIds'> {
  if (!Array.isArray(raw)) return {}
  const sourceFieldIds = new Map<string, string>()
  const fields = raw.flatMap((item): CustomField[] => {
    if (typeof item !== 'object' || item === null) return []
    const { id, label, type, value } = item as Record<string, unknown>
    if (typeof label !== 'string' || typeof type !== 'string') return []
    if (typeof value !== 'string' && (typeof value !== 'object' || value === null || Array.isArray(value))) return []
    const totp = type === 'totp' && typeof value === 'string' ? parseOtpauthUri(value) : null
    // Source ids belong to the exporting Vault; every imported field gets a fresh identity.
    const field: CustomField = { id: randomUuid(), label: label.trim(), type, value: (totp ?? value) as CustomField['value'] }
    if (type === 'totp' && !isTotpField(field)) return []
    if (isSignInMethodField(field) && !parseSignInBinding(field.value)) return []
    if (typeof id === 'string') sourceFieldIds.set(id.replace(/^custom:/, ''), field.id)
    return [field]
  })
  if (fields.length === 0) return {}
  return sourceFieldIds.size > 0 ? { fields, sourceFieldIds } : { fields }
}

/** Well-shaped refs still naming source Entry ids; null when any ref is malformed. */
function importedScriptRefs(raw: unknown): ScriptRef[] | null {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) return null
  const refs: ScriptRef[] = []
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) return null
    const { env, entryId, field } = item as Record<string, unknown>
    if (typeof env !== 'string' || typeof entryId !== 'string' || typeof field !== 'string') return null
    refs.push({ env, entryId, field })
  }
  return refs
}

function importedMetadata(
  raw: RawEntry,
): Pick<ParsedEntry, 'agentLabel' | 'hiddenFromAgents' | 'description' | 'icon' | 'color' | 'fields' | 'sourceFieldIds' | 'sourceId'> {
  const metadata = {
    agentLabel: clean(raw.agentLabel),
    hiddenFromAgents: raw.hiddenFromAgents || undefined,
    description: clean(raw.description),
    icon: clean(raw.icon),
    color: clean(raw.color),
    sourceId: clean(raw.sourceId),
    ...importedCustomFields(raw.fields),
  }
  return Object.fromEntries(Object.entries(metadata).filter(([, value]) => value !== undefined))
}

export function normalizeEntry(raw: RawEntry): ImportableEntry | null {
  const url = clean(raw.url)
  const host = extractDomain(url)
  const label = clean(raw.label) || host || 'Untitled'

  const type = raw.type ?? ENTRY_TYPE_CREDENTIAL
  const metadata = importedMetadata(raw)
  const username = clean(raw.username)
  const password = clean(raw.password)
  const value = clean(raw.value)
  const notes = clean(raw.notes)
  const totp = normalizeTotp(raw.totp, label, host)
  if (type === ENTRY_TYPE_MCP) {
    const { description, icon, color, fields, sourceId } = metadata
    const discoverable = !(typeof raw.mcp === 'object' && raw.mcp !== null && (raw.mcp as { discoverable?: unknown }).discoverable === false)
    return { label, type, notes, description, icon, color, fields, sourceId, discoverable, config: parseMcpServerConfig(raw.mcp) }
  }
  if (type === ENTRY_TYPE_PASSKEY) {
    if (!raw.passkey) return null
    return { label, type, username: raw.passkey.username || undefined, url: raw.passkey.rpId, notes, passkey: raw.passkey, ...metadata }
  }
  if (type === ENTRY_TYPE_CREDIT_CARD) {
    const cardholderName = clean(raw.cardholderName)
    const cardNumber = clean(raw.cardNumber)?.replace(/[ -]/g, '')
    const cvv = clean(raw.cvv)
    if (cvv && !/^\d{3,4}$/.test(cvv)) return null
    const expiryMonth = clean(raw.expiryMonth)
    const expiryYear = clean(raw.expiryYear)
    if (!cardholderName || cardholderName.length > 256
      || !cardNumber || !/^\d{12,19}$/.test(cardNumber)
      || !expiryMonth || !/^(0[1-9]|1[0-2])$/.test(expiryMonth)
      || !expiryYear || !/^\d{4}$/.test(expiryYear)) return null
    return { label, type, cardholderName, cardNumber, cvv, expiryMonth, expiryYear,
      billingAddress: clean(raw.billingAddress), notes, ...metadata }
  }

  if (type === ENTRY_TYPE_BANK_ACCOUNT) {
    const iban = clean(raw.iban)
    const bic = clean(raw.bic)
    const accountHolder = clean(raw.accountHolder)
    const bankName = clean(raw.bankName)
    if (!iban || !isValidIban(iban) || (bic && !isValidBic(bic))
      || (accountHolder?.length ?? 0) > 256 || (bankName?.length ?? 0) > 256) return null
    return { label, type, iban: compactBankCode(iban), accountHolder, bankName,
      bic: bic && compactBankCode(bic), notes, ...metadata }
  }

  if (type === ENTRY_TYPE_SCRIPT) {
    // The source runs verbatim, so it is not trimmed.
    const script = raw.value
    const interpreter = SCRIPT_INTERPRETERS.find((candidate) => candidate === raw.interpreter)
    const execution = raw.execution == null ? undefined : parseScriptExecutionMetadata(raw.execution)
    const refs = importedScriptRefs(raw.refs)
    if (!script?.trim() || !interpreter || execution === null || !refs) return null
    return { label, type, value: script, interpreter, ...(execution ? { execution } : {}), refs, notes, ...metadata }
  }

  if (type === ENTRY_TYPE_CREDENTIAL) {
    // A login needs a username, password, TOTP or custom field value to be worth
    // importing; note-only / url-only rows (secure notes) are dropped by the caller.
    const hasCustomValue = metadata.fields?.some((field) =>
      typeof field.value !== 'string' || field.value.trim().length > 0) ?? false
    if (!username && !password && !totp && !hasCustomValue) return null
    return {
      label,
      type: ENTRY_TYPE_CREDENTIAL,
      username,
      password,
      url,
      notes,
      totp,
      ...metadata,
    }
  }

  if (!value) return null
  return { label, type, value, url, notes, ...metadata }
}

function tally(skipped: SkippedTally, reason: string): void {
  skipped.count += 1
  skipped.reasons[reason] = (skipped.reasons[reason] ?? 0) + 1
}

/** Normalise raw entries, tallying skipped rows by reason for the preview step. */
export function collectRaw(raws: RawEntry[]): {
  entries: ImportableEntry[]
  skipped: SkippedTally
} {
  const entries: ImportableEntry[] = []
  const skipped: SkippedTally = { count: 0, reasons: {} }
  for (const raw of raws) {
    if (raw.historical) {
      tally(skipped, 'historical')
      continue
    }
    if (raw.state === 'deleted') {
      tally(skipped, 'deleted')
      continue
    }
    if (raw.unsupported) {
      tally(skipped, raw.unsupported)
      if (raw.type === ENTRY_TYPE_PASSKEY) {
        (skipped.passkeys ??= []).push({ label: clean(raw.label) ?? 'Untitled', reason: raw.unsupported as PasskeySkipReason })
      }
      continue
    }
    const entry = normalizeEntry(raw)
    if (!entry) {
      tally(skipped, 'nonLogin')
      continue
    }
    entries.push(raw.state === 'archived' ? { ...entry, archived: true } : entry)
  }
  return { entries, skipped }
}
