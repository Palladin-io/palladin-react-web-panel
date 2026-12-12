export { generateRecoveryMnemonic, MNEMONIC_WORD_COUNT } from '@palladin/crypto'
import { MNEMONIC_WORD_COUNT } from '@palladin/crypto'

export const VERIFICATION_WORD_COUNT = 3

export function joinMnemonic(words: string[]): string {
  return words.join(' ')
}

/**
 * Pick N distinct word positions from a mnemonic for the confirm screen.
 * Uses the browser CSPRNG so the quiz isn't predictable. Indices are sorted
 * ascending so they're presented to the user in reading order (Word #3,
 * then #11, then #19 — not a jumbled list).
 */
export function pickVerificationIndices(
  mnemonicLength: number = MNEMONIC_WORD_COUNT,
  count: number = VERIFICATION_WORD_COUNT,
): number[] {
  if (count >= mnemonicLength) {
    return Array.from({ length: mnemonicLength }, (_, i) => i)
  }

  const picked = new Set<number>()
  const buffer = new Uint32Array(1)

  while (picked.size < count) {
    crypto.getRandomValues(buffer)
    picked.add(buffer[0] % mnemonicLength)
  }

  return Array.from(picked).sort((a, b) => a - b)
}
