/** The sync summary carries no `metadataRevision` until the backend publishes it (CVT-690, backend #92). */
export class VaultSummaryAuthorityMissingError extends Error {
  constructor() {
    super('Vault summary carries no metadataRevision authority')
    this.name = 'VaultSummaryAuthorityMissingError'
  }
}

/**
 * The outer `metadataRevision` of a summary Vault, independent of its metadata envelope. Fails
 * closed until the summary response carries it; never substitutes the envelope's own revision.
 */
export function summaryMetadataRevision(vault: object): string {
  const revision = (vault as { metadataRevision?: unknown }).metadataRevision
  if (typeof revision !== 'string') throw new VaultSummaryAuthorityMissingError()
  return revision
}
