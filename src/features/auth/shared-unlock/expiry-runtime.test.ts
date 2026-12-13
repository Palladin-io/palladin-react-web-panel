import { afterEach, expect, it, vi } from 'vitest'
import { useAuthStore } from '../stores/auth-store'
import { sharedUnlockExpiry } from './expiry-runtime'
import { testKey, isFreed } from '../../../test/test-keys'
vi.mock('../../../shared/lib/env', () => ({ env: { apiUrl: 'https://api.example.test' } }))
const scope = { apiUrl: 'https://api.example.test', accountId: '11111111-1111-4111-8111-111111111111' }
afterEach(() => { useAuthStore.getState().logout(); localStorage.clear(); vi.unstubAllGlobals() })
it.each(['lockVault', 'expireSession'] as const)('handles %s without retaining keys', async action => {
  vi.stubGlobal('navigator', { locks: { request: async (_name: string, callback: () => Promise<unknown>) => callback() } })
  useAuthStore.setState({ userId: scope.accountId })
  useAuthStore.getState().unlockVault(testKey(7), testKey(8))
  sharedUnlockExpiry.remember(scope, 5)
  const previous = useAuthStore.getState()
  previous[action]()
  expect(isFreed(previous.masterKey!)).toBe(true)
  expect(isFreed(previous.privateKey!)).toBe(true)
  expect(useAuthStore.getState().masterKey).toBeNull()
  if (action === 'expireSession') await expect(sharedUnlockExpiry.assertFresh(scope, 5)).resolves.toBeUndefined()
  else await expect(sharedUnlockExpiry.assertFresh(scope, 5)).rejects.toThrow('retired locally')
})
