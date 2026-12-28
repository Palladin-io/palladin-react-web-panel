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
  await feedback().report(2, { vaultIds: ['v-board'] })
  expect(toast.success).toHaveBeenCalledWith('Accesses revoked: 2', { description: 'Key rotation recommended: Zarząd' })
})

it('names only the Vaults where the principal gained a rotation reason during the change', async () => {
  const { baseline, report } = feedback()
  listPendingRotations.mockResolvedValueOnce([
    { vaultId: 'v-board', reasons: [{ principalType: 'Agent', principalId: 'agent-1' }] },
  ])
  const before = await baseline('agent-1')
  listPendingRotations.mockResolvedValueOnce([
    { vaultId: 'v-board', reasons: [{ principalType: 'Agent', principalId: 'agent-1' }] },
    { vaultId: 'v-hr', reasons: [{ principalType: 'Agent', principalId: 'agent-1' }, { principalType: 'Agent', principalId: 'agent-2' }] },
  ])
  await report(0, { principalId: 'agent-1', baseline: before })
  expect(toast.info).toHaveBeenCalledWith('Key rotation recommended', { description: 'Kadry' })
})

it('does not repeat an earlier pending rotation after a change that caused none', async () => {
  const pending = [{ vaultId: 'v-board', reasons: [{ principalType: 'Agent', principalId: 'agent-1' }] }]
  listPendingRotations.mockResolvedValue(pending)
  const { baseline, report } = feedback()
  await report(0, { principalId: 'agent-1', baseline: await baseline('agent-1') })
  expect(toast.info).not.toHaveBeenCalled()
})

it('leaves out the description when no Vault is known', async () => {
  listPendingRotations.mockRejectedValue(new Error('offline'))
  const { baseline, report } = feedback()
  await report(1, { principalId: 'agent-1', baseline: await baseline('agent-1') })
  expect(toast.success).toHaveBeenCalledWith('Accesses revoked: 1', undefined)
  await report(0, { vaultIds: ['unknown'] })
  expect(toast.info).not.toHaveBeenCalled()
})
