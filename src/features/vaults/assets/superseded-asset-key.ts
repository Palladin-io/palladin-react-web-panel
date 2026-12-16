const MAXIMUM_ATTEMPTS = 3

/** A key rotation committed between reading the Vault and finalizing the icon; the backend dropped the upload. */
export class SupersededAssetKeyError extends Error {
  constructor() {
    super('Encrypted asset targets a superseded Vault key')
    this.name = 'SupersededAssetKeyError'
  }
}

/** Each attempt must read the Vault again: everything sealed next to the icon used the superseded keys too. */
export async function retrySupersededAssetKey<T>(attempt: () => Promise<T>): Promise<T> {
  for (let attemptNumber = 1; ; attemptNumber++) {
    try {
      return await attempt()
    } catch (error) {
      if (!(error instanceof SupersededAssetKeyError) || attemptNumber >= MAXIMUM_ATTEMPTS) throw error
    }
  }
}
