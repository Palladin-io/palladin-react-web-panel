import { describe, expect, it } from 'vitest'
import {
  AGENT_TEST_ALPHABET,
  AGENT_TEST_LOGIN_URL,
  AGENT_TEST_USERNAME,
  agentTestExecFingerprint,
  agentTestPasswordFromBody,
  agentTestPhrase,
  agentTestTotpSecret,
  expectedAgentPhrase,
  expectedExecFingerprint,
  generateAgentTestExecKey,
  generateAgentTestPassword,
  isValidAgentTestPassword,
} from './agent-test'
import { generateTotp, totpParamsFromSecret } from '@palladin/crypto'
import { ENTRY_TYPE_CREDENTIAL, ENTRY_TYPE_KEY } from '../types/entry-type'

const PASSWORD_A = 'owl-abcdefghjkmnpqrs2345-e00d'
const PASSWORD_B = 'owl-zyxwvutsrqpnmkjhgf98-d4b6'

async function totpAt(secret: string, unixSeconds: number): Promise<string> {
  return (await generateTotp(totpParamsFromSecret(secret)!, unixSeconds * 1000)).code
}

describe('agent test derivations (spec vectors)', () => {
  it('derives passwords with checksums', () => {
    expect(agentTestPasswordFromBody('abcdefghjkmnpqrs2345')).toBe(PASSWORD_A)
    expect(agentTestPasswordFromBody('zyxwvutsrqpnmkjhgf98')).toBe(PASSWORD_B)
  })

  it('validates the password format and checksum', () => {
    expect(isValidAgentTestPassword(PASSWORD_A)).toBe(true)
    expect(isValidAgentTestPassword(PASSWORD_B)).toBe(true)
    expect(isValidAgentTestPassword(`${PASSWORD_A.slice(0, -1)}e`)).toBe(false)
    expect(isValidAgentTestPassword('owl-abcdefghjkmnpqrs234l-e00d')).toBe(false)
    expect(isValidAgentTestPassword(` ${PASSWORD_A}`)).toBe(false)
  })

  it('derives TOTP secrets and codes', async () => {
    expect(agentTestTotpSecret(PASSWORD_A)).toBe('FKEZ74PXGJE5GEYAXHXES4LYAFJHRBPE')
    expect(await totpAt('FKEZ74PXGJE5GEYAXHXES4LYAFJHRBPE', 1700000000)).toBe('836621')
    expect(agentTestTotpSecret(PASSWORD_B)).toBe('7K425SCPPQ47WYJZNUYOSGEQOT3H2B56')
    expect(await totpAt('7K425SCPPQ47WYJZNUYOSGEQOT3H2B56', 1700000000)).toBe('300842')
    expect(await totpAt('7K425SCPPQ47WYJZNUYOSGEQOT3H2B56', 1700000029)).toBe('969678')
  })

  it('matches the RFC 6238 SHA1 reference', async () => {
    // base32("12345678901234567890")
    expect(await totpAt('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59)).toBe('287082')
  })

  it('derives phrases and exec fingerprints', () => {
    expect(agentTestPhrase(PASSWORD_A)).toBe('wise-heron-82')
    expect(agentTestPhrase(PASSWORD_B)).toBe('wise-merlin-21')
    expect(agentTestExecFingerprint('owl-exec-abcdefghjkmnpqrs23456789')).toBe('dd13640e3e66')
  })
})

describe('agent test generators', () => {
  it('generates valid passwords over the alphabet', () => {
    for (let i = 0; i < 50; i++) {
      const password = generateAgentTestPassword()
      expect(isValidAgentTestPassword(password)).toBe(true)
    }
  })

  it('generates exec keys over the alphabet', () => {
    const key = generateAgentTestExecKey()
    expect(key).toMatch(/^owl-exec-.{24}$/)
    expect([...key.slice('owl-exec-'.length)].every((char) => AGENT_TEST_ALPHABET.includes(char))).toBe(true)
    expect(generateAgentTestExecKey()).not.toBe(key)
  })
})

describe('expected values from a decrypted Entry', () => {
  const credential = {
    type: ENTRY_TYPE_CREDENTIAL, username: AGENT_TEST_USERNAME, password: PASSWORD_A, url: AGENT_TEST_LOGIN_URL,
  } as const

  it('returns the phrase only for the test login URL and a valid password', () => {
    expect(expectedAgentPhrase(credential)).toBe('wise-heron-82')
    expect(expectedAgentPhrase({ ...credential, url: 'https://palladin.io/tests/login/' })).toBeNull()
    expect(expectedAgentPhrase({ ...credential, password: `${PASSWORD_A.slice(0, -1)}e` })).toBeNull()
    expect(expectedAgentPhrase({ type: ENTRY_TYPE_KEY, value: PASSWORD_A, url: AGENT_TEST_LOGIN_URL })).toBeNull()
  })

  it('returns the fingerprint only for a Key with the exec prefix', () => {
    const value = 'owl-exec-abcdefghjkmnpqrs23456789'
    expect(expectedExecFingerprint({ type: ENTRY_TYPE_KEY, value })).toBe('dd13640e3e66')
    expect(expectedExecFingerprint({ type: ENTRY_TYPE_KEY, value: 'sk-live-123' })).toBeNull()
    expect(expectedExecFingerprint({ ...credential, password: value })).toBeNull()
  })
})
