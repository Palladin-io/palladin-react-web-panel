import { describe, expect, it } from 'vitest'
import { isolatedText, withoutBidiControls } from './isolated-text'

describe('isolated text', () => {
  it('removes every direction control', () => {
    expect(withoutBidiControls('evil\u202Emoc.elgoog\u202C\u2066x\u2069\u200F\u061C')).toBe('evilmoc.elgoogx')
  })

  it('isolates the text for a sentence', () => {
    expect(isolatedText('a\u202Eb')).toBe('\u2068ab\u2069')
  })
})
