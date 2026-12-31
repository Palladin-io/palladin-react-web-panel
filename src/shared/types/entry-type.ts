import { GRANT_DELIVERY_POLICY_NAME, type GrantDeliveryPolicyName } from '@palladin/crypto'

/** Entry types shared across feature boundaries and the encrypted Vault protocol. */
export const ENTRY_TYPE_KEY = 0 as const
export const ENTRY_TYPE_CREDENTIAL = 1 as const
export const ENTRY_TYPE_SCRIPT = 2 as const
export const ENTRY_TYPE_CREDIT_CARD = 3 as const
export const ENTRY_TYPE_PASSKEY = 4 as const
/** A remote MCP server: its own create, detail and grant flows, never the generic ones. */
export const ENTRY_TYPE_MCP = 5 as const
/** An IBAN and its bank details; no Agent may discover or receive it. */
export const ENTRY_TYPE_BANK_ACCOUNT = 7 as const
/** Written by a newer client. Never a wire value: such an Entry is listed, but not opened. */
export const ENTRY_TYPE_UNSUPPORTED = -1 as const

export type EntryType =
  | typeof ENTRY_TYPE_KEY
  | typeof ENTRY_TYPE_CREDENTIAL
  | typeof ENTRY_TYPE_SCRIPT
  | typeof ENTRY_TYPE_CREDIT_CARD
  | typeof ENTRY_TYPE_PASSKEY
  | typeof ENTRY_TYPE_BANK_ACCOUNT

/** An Entry type as read; writers accept only `EntryType`. */
export type ReadEntryType = EntryType | typeof ENTRY_TYPE_MCP | typeof ENTRY_TYPE_UNSUPPORTED

/** Whether the generic Entry flows apply: edit, reveal, copy, share, per-field grant, Script reference, restore, export. */
export function isGenericEntryType(type: ReadEntryType): type is EntryType {
  return type !== ENTRY_TYPE_MCP && type !== ENTRY_TYPE_UNSUPPORTED
}

/** Accept both the API's enum strings and numeric values used by older clients/tests. */
export function normalizeEntryType(raw: unknown): ReadEntryType {
  const value = typeof raw === 'string' ? raw.toLowerCase() : raw
  if (value === 'key' || value === ENTRY_TYPE_KEY) return ENTRY_TYPE_KEY
  if (value === 'script' || value === ENTRY_TYPE_SCRIPT) return ENTRY_TYPE_SCRIPT
  if (value === 'creditcard' || value === 'credit_card' || value === ENTRY_TYPE_CREDIT_CARD) {
    return ENTRY_TYPE_CREDIT_CARD
  }
  if (value === 'passkey' || value === ENTRY_TYPE_PASSKEY) return ENTRY_TYPE_PASSKEY
  if (value === 'bankaccount' || value === ENTRY_TYPE_BANK_ACCOUNT) return ENTRY_TYPE_BANK_ACCOUNT
  if (value === 'mcp' || value === ENTRY_TYPE_MCP) return ENTRY_TYPE_MCP
  // A missing type belongs to a projection that could not be read and renders as before.
  if (value === 'credential' || value === ENTRY_TYPE_CREDENTIAL || value == null) return ENTRY_TYPE_CREDENTIAL
  return ENTRY_TYPE_UNSUPPORTED
}

/** Types that no Grant, approval or Script reference may carry. */
export function isUngrantableEntryType(type: ReadEntryType): boolean {
  return type === ENTRY_TYPE_CREDIT_CARD || type === ENTRY_TYPE_BANK_ACCOUNT
}

/** An Agent never reads a card, passkey or bank account; Inject is the narrowest policy an Entry can store. */
export function isInjectOnlyEntryType(type: ReadEntryType): boolean {
  return type === ENTRY_TYPE_PASSKEY || isUngrantableEntryType(type)
}

/** The delivery policy every new Entry of this type is written with. */
export function deliveryPolicyFor(type: ReadEntryType): GrantDeliveryPolicyName {
  if (type === ENTRY_TYPE_SCRIPT) return GRANT_DELIVERY_POLICY_NAME.execOnly
  return isInjectOnlyEntryType(type) ? GRANT_DELIVERY_POLICY_NAME.injectOnly : GRANT_DELIVERY_POLICY_NAME.standard
}

/** An update keeps the stored policy, but never leaves an Inject-only type readable. */
export function updatedDeliveryPolicy(type: ReadEntryType, stored: GrantDeliveryPolicyName): GrantDeliveryPolicyName {
  return isInjectOnlyEntryType(type) ? GRANT_DELIVERY_POLICY_NAME.injectOnly : stored
}
