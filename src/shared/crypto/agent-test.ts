import { sha256Digest } from '@palladin/crypto'
import { ENTRY_TYPE_CREDENTIAL, ENTRY_TYPE_KEY } from '../types/entry-type'
import type { EntryPlaintext } from '../../features/vaults/types'

// Shared with landing-page and mobile: brain/Plans/2026-11-28-agent-tests-vault.md.
// Values are synthetic test credentials; derived outputs are still never logged.

export const AGENT_TEST_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'
export const AGENT_TEST_LOGIN_URL = 'https://palladin.io/tests/login'
export const AGENT_TEST_USERNAME = 'agent@tests.palladin.io'
export const AGENT_TEST_EXEC_PREFIX = 'owl-exec-'

const PASSWORD_PATTERN = /^owl-([a-hjkmnp-z2-9]{20})-([0-9a-f]{4})$/
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

const ADJ = [
  'brave', 'calm', 'clever', 'cosmic', 'curious', 'daring', 'eager', 'gentle', 'golden', 'happy',
  'jolly', 'keen', 'lucky', 'mighty', 'nimble', 'noble', 'patient', 'quick', 'quiet', 'rapid',
  'sharp', 'silent', 'silver', 'sleepy', 'snowy', 'steady', 'sunny', 'swift', 'tidy', 'wise',
  'witty', 'zesty',
] as const
const BIRD = [
  'albatross', 'condor', 'crane', 'crow', 'eagle', 'egret', 'falcon', 'finch', 'flamingo', 'gull',
  'harrier', 'hawk', 'heron', 'hoopoe', 'ibis', 'jay', 'kestrel', 'kingfisher', 'kite', 'lark',
  'magpie', 'merlin', 'osprey', 'owl', 'parrot', 'pelican', 'puffin', 'raven', 'robin', 'sparrow',
  'tern', 'wren',
] as const

function sha256Utf8(value: string): Uint8Array {
  return sha256Digest(new TextEncoder().encode(value))
}

function hex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function base32Encode(bytes: Uint8Array): string {
  let out = ''
  let bits = 0
  let value = 0
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      bits -= 5
      out += BASE32_ALPHABET[(value >>> bits) & 31]
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31]
  return out
}

function randomChars(count: number): string {
  // 256 is not a multiple of 31; rejection sampling keeps the draw uniform.
  const limit = 256 - (256 % AGENT_TEST_ALPHABET.length)
  const byte = new Uint8Array(1)
  let out = ''
  while (out.length < count) {
    crypto.getRandomValues(byte)
    if (byte[0] < limit) out += AGENT_TEST_ALPHABET[byte[0] % AGENT_TEST_ALPHABET.length]
  }
  return out
}

export function agentTestChecksum(body: string): string {
  return hex(sha256Utf8(`palladin-agent-test:password:${body}`)).slice(0, 4)
}

export function agentTestPasswordFromBody(body: string): string {
  return `owl-${body}-${agentTestChecksum(body)}`
}

export function generateAgentTestPassword(): string {
  return agentTestPasswordFromBody(randomChars(20))
}

export function generateAgentTestExecKey(): string {
  return `${AGENT_TEST_EXEC_PREFIX}${randomChars(24)}`
}

export function isValidAgentTestPassword(password: string): boolean {
  const match = PASSWORD_PATTERN.exec(password)
  return match !== null && agentTestChecksum(match[1]) === match[2]
}

export function agentTestTotpSecret(password: string): string {
  return base32Encode(sha256Utf8(`palladin-agent-test:totp:${password}`).slice(0, 20))
}

export function agentTestPhrase(password: string): string {
  const h = sha256Utf8(`palladin-agent-test:login:${password}`)
  const number = ((h[2] << 8) | h[3]) % 100
  return `${ADJ[h[0] % 32]}-${BIRD[h[1] % 32]}-${number.toString().padStart(2, '0')}`
}

export function agentTestExecFingerprint(key: string): string {
  return hex(sha256Utf8(key)).slice(0, 12)
}

export function expectedAgentPhrase(plaintext: EntryPlaintext): string | null {
  if (plaintext.type !== ENTRY_TYPE_CREDENTIAL || plaintext.url !== AGENT_TEST_LOGIN_URL) return null
  return isValidAgentTestPassword(plaintext.password) ? agentTestPhrase(plaintext.password) : null
}

export function expectedExecFingerprint(plaintext: EntryPlaintext): string | null {
  if (plaintext.type !== ENTRY_TYPE_KEY || !plaintext.value.startsWith(AGENT_TEST_EXEC_PREFIX)) return null
  return agentTestExecFingerprint(plaintext.value)
}
