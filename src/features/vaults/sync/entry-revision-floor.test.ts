import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { runAccountRemovalCleanups, runClientProfileCleanups } from '../../../shared/lib/client-profile-cleanup'
import { memberSyncCache } from './member-sync-cache'

describe('revision floor of an account', () => {
  it('outlives sign-out and goes when the account is removed from this device', async () => {
    const cache = memberSyncCache!
    await cache.raiseRevisionFloor('user-1', 'vault-1', 'entry-1', '5')
    await runClientProfileCleanups('user-1')
    expect(await cache.readRevisionFloor('user-1', 'vault-1', 'entry-1')).toBe('5')
    await runAccountRemovalCleanups('user-1')
    expect(await cache.readRevisionFloor('user-1', 'vault-1', 'entry-1')).toBeNull()
  })
})
