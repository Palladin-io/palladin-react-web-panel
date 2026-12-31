import { describe, expect, it } from 'vitest'
import { ENTRY_TYPE_BANK_ACCOUNT, ENTRY_TYPE_CREDENTIAL, ENTRY_TYPE_CREDIT_CARD, ENTRY_TYPE_KEY, ENTRY_TYPE_MCP, ENTRY_TYPE_PASSKEY, ENTRY_TYPE_UNSUPPORTED, isGenericEntryType, normalizeEntryType } from './types'

describe('normalizeEntryType', () => {
  // The backend serialises EntryType as a camelCase string via
  // JsonStringEnumConverter — the wire value is "key"/"credential", never 0/1.
  it('maps the string wire values to the numeric constants', () => {
    expect(normalizeEntryType('key')).toBe(ENTRY_TYPE_KEY)
    expect(normalizeEntryType('credential')).toBe(ENTRY_TYPE_CREDENTIAL)
    expect(normalizeEntryType('creditCard')).toBe(ENTRY_TYPE_CREDIT_CARD)
    expect(normalizeEntryType('bankAccount')).toBe(ENTRY_TYPE_BANK_ACCOUNT)
    expect(normalizeEntryType(6)).toBe(ENTRY_TYPE_UNSUPPORTED)
  })

  it('is case-insensitive for the string form', () => {
    expect(normalizeEntryType('Key')).toBe(ENTRY_TYPE_KEY)
    expect(normalizeEntryType('CREDENTIAL')).toBe(ENTRY_TYPE_CREDENTIAL)
  })

  it('passes numeric forms through unchanged (older builds / fixtures)', () => {
    expect(normalizeEntryType(0)).toBe(ENTRY_TYPE_KEY)
    expect(normalizeEntryType(1)).toBe(ENTRY_TYPE_CREDENTIAL)
    expect(normalizeEntryType(3)).toBe(ENTRY_TYPE_CREDIT_CARD)
  })

  it('reads a passkey', () => {
    expect(normalizeEntryType('passkey')).toBe(ENTRY_TYPE_PASSKEY)
    expect(normalizeEntryType(4)).toBe(ENTRY_TYPE_PASSKEY)
  })

  it('keeps a missing type as CREDENTIAL and never presents an unknown type as one', () => {
    expect(normalizeEntryType(undefined)).toBe(ENTRY_TYPE_CREDENTIAL)
    expect(normalizeEntryType('futureType')).toBe(ENTRY_TYPE_UNSUPPORTED)
    expect(normalizeEntryType(9)).toBe(ENTRY_TYPE_UNSUPPORTED)
  })

  it('reads an MCP server and keeps it, like an unknown type, out of the generic flows', () => {
    expect(normalizeEntryType('mcp')).toBe(ENTRY_TYPE_MCP)
    expect(normalizeEntryType(5)).toBe(ENTRY_TYPE_MCP)
    expect([0, 1, 2, 3, 5, 9].map((value) => isGenericEntryType(normalizeEntryType(value)))).toEqual([true, true, true, true, false, false])
  })
})
