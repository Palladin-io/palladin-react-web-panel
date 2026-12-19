import { describe, it, expect } from 'vitest'
import { allowsMcpCalls, grantMethodsFromMask, grantMethodsMask, parseGrantMethods, serializeGrantMethods } from './grant-methods'

describe('parseGrantMethods', () => {
  it('parses a combined-flags string', () => {
    expect(parseGrantMethods('get, exec')).toEqual(['get', 'exec'])
  })

  it('is case- and whitespace-insensitive and canonically ordered', () => {
    expect(parseGrantMethods('Inject,  GET')).toEqual(['get', 'inject'])
  })

  it('skips unknown tokens', () => {
    expect(parseGrantMethods('get, frobnicate')).toEqual(['get'])
  })

  it('de-duplicates', () => {
    expect(parseGrantMethods('exec, exec')).toEqual(['exec'])
  })

  it('returns [] for null/empty', () => {
    expect(parseGrantMethods(null)).toEqual([])
    expect(parseGrantMethods('')).toEqual([])
    expect(parseGrantMethods(undefined)).toEqual([])
  })
})

describe('serializeGrantMethods', () => {
  it('serialises to PascalCase combined flags in canonical order', () => {
    expect(serializeGrantMethods(['exec', 'get'])).toBe('Get, Exec')
    expect(serializeGrantMethods(['inject'])).toBe('Inject')
    expect(serializeGrantMethods(['get', 'exec', 'inject'])).toBe('Get, Exec, Inject')
  })

  it('round-trips with parseGrantMethods', () => {
    const methods = ['exec', 'inject'] as const
    expect(parseGrantMethods(serializeGrantMethods([...methods]).toLowerCase())).toEqual([
      'exec',
      'inject',
    ])
  })
})

describe('grant method masks', () => {
  it('uses the registered Hermes and Playwright bits', () => {
    expect(grantMethodsMask(['get', 'hermes'])).toBe(17)
    expect(grantMethodsMask(['get', 'inject', 'hermes'])).toBe(21)
    expect(grantMethodsMask(['hermes', 'playwright'])).toBe(48)
    expect(grantMethodsFromMask(17)).toEqual(['get', 'hermes'])
    expect(grantMethodsFromMask(21)).toEqual(['get', 'inject', 'hermes'])
    expect(grantMethodsFromMask(48)).toEqual(['hermes', 'playwright'])
  })

  it('rejects Call and unregistered bits as a granular delivery mask', () => {
    expect(grantMethodsFromMask(8)).toEqual([])
    expect(grantMethodsFromMask(9)).toEqual([])
    expect(grantMethodsFromMask(64)).toEqual([])
  })

  it('keeps Call out of the delivery channels and reports it separately', () => {
    expect(parseGrantMethods('Get, Call, Hermes, Playwright')).toEqual(['get', 'hermes', 'playwright'])
    expect(allowsMcpCalls('Get, Call')).toBe(true)
    expect(serializeGrantMethods(['playwright', 'hermes', 'inject'])).toBe('Inject, Hermes, Playwright')
  })
})
