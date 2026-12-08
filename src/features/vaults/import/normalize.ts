import { randomUuid } from '../../../shared/crypto/random-uuid'
import { parseOtpauthUri } from '../../../shared/crypto/totp'
import { ENTRY_TYPE_CREDENTIAL, ENTRY_TYPE_CREDIT_CARD, ENTRY_TYPE_SCRIPT, isTotpField, type CustomField } from '../types'
import { extractDomain } from '../components/entry-presentation'
import { isSignInMethodField, parseSignInBinding } from '../sign-in-method'
import type { ParsedEntry, SkippedTally } from './types'

/**
 * A loosely-typed entry as produced by a format extractor, before normalisation.
 * Extractors fill whatever fields the source carries; `normalizeEntry` trims
 * them, canonicalises the TOTP seed, and back-fills a label from the URL host.
 */
export interface RawEntry {
  label?: string
  type?: ParsedEntry['type']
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
  agentLabel?: string
  description?: string
  icon?: string
  color?: string
  /** Untrusted custom field candidates; only well-shaped items survive normalisation. */
  fields?: unknown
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
function importedCustomFields(raw: unknown): CustomField[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const fields = raw.flatMap((item): CustomField[] => {
    if (typeof item !== 'object' || item === null) return []
    const { label, type, value } = item as Record<string, unknown>
    if (typeof label !== 'string' || typeof type !== 'string') return []
    if (typeof value !== 'string' && (typeof value !== 'object' || value === null || Array.isArray(value))) return []
    const totp = type === 'totp' && typeof value === 'string' ? parseOtpauthUri(value) : null
    // Source ids belong to the exporting Vault; every imported field gets a fresh identity.
    const field: CustomField = { id: randomUuid(), label: label.trim(), type, value: (totp ?? value) as CustomField['value'] }
    if (type === 'totp' && !isTotpField(field)) return []
    if (isSignInMethodField(field) && !parseSignInBinding(field.value)) return []
    return [field]
  })
  return fields.length > 0 ? fields : undefined
}

function importedMetadata(raw: RawEntry): Pick<ParsedEntry, 'agentLabel' | 'description' | 'icon' | 'color' | 'fields'> {
  const metadata = {
    agentLabel: clean(raw.agentLabel),
    description: clean(raw.description),
    icon: clean(raw.icon),
    color: clean(raw.color),
    fields: importedCustomFields(raw.fields),
  }
  return Object.fromEntries(Object.entries(metadata).filter(([, value]) => value !== undefined))
}

export function normalizeEntry(raw: RawEntry): ParsedEntry | null {
  const url = clean(raw.url)
  const host = extractDomain(url)
  const label = clean(raw.label) || host || 'Untitled'

  const type = raw.type ?? ENTRY_TYPE_CREDENTIAL
  if (type === ENTRY_TYPE_SCRIPT) return null
  const metadata = importedMetadata(raw)
  const username = clean(raw.username)
  const password = clean(raw.password)
  const value = clean(raw.value)
  const notes = clean(raw.notes)
  const totp = normalizeTotp(raw.totp, label, host)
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
  entries: ParsedEntry[]
  skipped: SkippedTally
} {
  const entries: ParsedEntry[] = []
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
    // Script refs point at Entry ids of the exporting Vault.
    if (raw.type === ENTRY_TYPE_SCRIPT) {
      tally(skipped, 'script')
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
