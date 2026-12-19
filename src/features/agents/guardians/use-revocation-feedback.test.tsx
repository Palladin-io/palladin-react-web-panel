import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { useMemberSyncStore } from '../../../shared/stores/member-sync-store'

const toast = vi.hoisted(() => ({ success: vi.fn(), info: vi.fn() }))
const listPendingRotations = vi.hoisted(() => vi.fn())
vi.mock('sonner', () => ({ toast }))
vi.mock('../../vaults/rotation/rotation-api', () => ({ listPendingRotations }))

const { useRevocationFeedback } = await import('./use-revocation-feedback')

const feedback = () => renderHook(() => useRevocationFeedback(), {
  wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>,
}).result.current

beforeEach(() => {
  vi.clearAllMocks()
  useMemberSyncStore.setState({
    vaults: new Map([['v-board', { vaultId: 'v-board', metadata: { name: 'Zarząd' } }], ['v-hr', { vaultId: 'v-hr', metadata: { name: 'Kadry' } }]]) as never,
  })
})

it('names the Vaults the change reports for rotation', async () => {
  await feedback()(2, { vaultIds: ['v-board'] })
  expect(toast.success).toHaveBeenCalledWith('Accesses revoked: 2', { description: 'Key rotation recommended: Zarząd' })
})

it('finds the Vaults in the pending rotations caused by the principal', async () => {
  listPendingRotations.mockResolvedValue([
    { vaultId: 'v-hr', reasons: [{ principalType: 'Agent', principalId: 'agent-1' }] },
    { vaultId: 'v-board', reasons: [{ principalType: 'Agent', principalId: 'agent-2' }] },
  ])
  await feedback()(0, { principalId: 'agent-1' })
  expect(toast.info).toHaveBeenCalledWith('Key rotation recommended', { description: 'Kadry' })
})

it('leaves out the description when no Vault is known', async () => {
  listPendingRotations.mockRejectedValue(new Error('offline'))
  await feedback()(1, { principalId: 'agent-1' })
  expect(toast.success).toHaveBeenCalledWith('Accesses revoked: 1', undefined)
  await feedback()(0, { vaultIds: ['unknown'] })
  expect(toast.info).not.toHaveBeenCalled()
})
