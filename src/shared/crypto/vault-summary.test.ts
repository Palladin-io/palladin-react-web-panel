import { describe, expect, it } from 'vitest'
import { summaryMetadataRevision, VaultSummaryAuthorityMissingError } from './vault-summary'

describe('summary metadata revision authority', () => {
  it('uses only the outer field and never the metadata envelope revision', () => {
    const envelope = { descriptor: { resourceRevision: '9' } }
    expect(summaryMetadataRevision({ metadataRevision: '7', memberVaultMetadata: envelope })).toBe('7')
    expect(() => summaryMetadataRevision({ memberVaultMetadata: envelope })).toThrow(VaultSummaryAuthorityMissingError)
  })
})
