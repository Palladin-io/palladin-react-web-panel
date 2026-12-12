import { expect, it, vi } from 'vitest'
import { recoverAccount, type RecoverAccountPayload } from './account-api'

const client = vi.hoisted(() => ({ put: vi.fn() }))
vi.mock('./client', () => ({ api: client }))

it('sends the irreversible single-use recovery without an automatic retry', async () => {
  client.put.mockReturnValue({ json: async () => undefined })
  const payload = { recoveryProof: 'proof' } as RecoverAccountPayload
  await recoverAccount(payload)
  expect(client.put).toHaveBeenCalledWith('api/account/recovery', { json: payload, retry: 0 })
})
