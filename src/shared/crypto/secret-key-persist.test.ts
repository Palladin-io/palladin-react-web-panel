import { afterEach, expect, it, vi } from 'vitest'

vi.mock('@palladin/crypto', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@palladin/crypto')>()),
  storeAccountSecretOnDevice: vi.fn(async () => undefined),
  loadAccountSecretFromDevice: vi.fn(async () => new Uint8Array(32)),
}))

const { loadDeviceSecretKey, storeDeviceSecretKey } = await import('./secret-key')
const accountId = '11111111-1111-4111-8111-111111111111'

afterEach(() => vi.unstubAllGlobals())

it('asks the browser to keep the stored Secret Key out of storage-pressure eviction', async () => {
  const persist = vi.fn(async () => true)
  vi.stubGlobal('navigator', { ...navigator, storage: { persist } })

  await storeDeviceSecretKey(accountId, new Uint8Array(32))
  await loadDeviceSecretKey(accountId)

  expect(persist).toHaveBeenCalledTimes(2)
})

it('keeps working where persistent storage is unavailable or refused', async () => {
  vi.stubGlobal('navigator', { ...navigator, storage: { persist: vi.fn(async () => { throw new Error('denied') }) } })
  await expect(storeDeviceSecretKey(accountId, new Uint8Array(32))).resolves.toBeUndefined()
  vi.stubGlobal('navigator', { ...navigator, storage: undefined })
  await expect(loadDeviceSecretKey(accountId)).resolves.toHaveLength(32)
})
