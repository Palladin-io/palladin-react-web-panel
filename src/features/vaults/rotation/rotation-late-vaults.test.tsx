import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ pending: vi.fn(), others: vi.fn(), rotateVault: vi.fn() }))
vi.mock('./rotation-api', async (actual) => ({
  ...await actual<typeof import('./rotation-api')>(),
  listPendingRotations: mocks.pending, listOtherVaultRotations: mocks.others, listRecentRotations: async () => [],
}))
vi.mock('./rotation-engine', () => ({ rotateVault: mocks.rotateVault, RotationUncheckedError: class extends Error {} }))
vi.mock('../sync/member-sync-api', () => ({ authenticatedOrganizationId: () => 'org-1', readBoundedJson: vi.fn() }))
vi.mock('../components/vault-icon-circle', () => ({ VaultIconCircle: () => null }))
vi.mock('../use-vaults', () => ({ VAULTS_QUERY_KEY: ['vaults'] }))
vi.mock('../../../shared/api/organization-members-api', async (actual) => ({
  ...await actual<typeof import('../../../shared/api/organization-members-api')>(), getOrganizationMembers: async () => [],
}))
vi.mock('../../../shared/hooks/use-organization-member-directory', () => ({
  useOrganizationMemberDirectory: () => ({ nameById: { 'member-2': 'Ania' } }),
}))
vi.mock('../../auth', () => {
  const state = { permissions: 8, privateKey: { kind: 'member-private-key' }, userId: 'member-1', accessToken: `t.${btoa(JSON.stringify({ org_id: 'org-1' }))}.t` }
  return {
    useAuthStore: Object.assign((selector: (value: typeof state) => unknown) => selector(state), { getState: () => state }),
    memberKeyFor: () => ({}), unlockSessionSignal: () => ({ signal: new AbortController().signal, release: vi.fn() }),
  }
})

import { useMemberSyncStore } from '../sync/member-sync-store'
import { RotationHost } from './rotation-dialog'
import { useRotationStore } from './rotation-store'
import { useAccessRemovedPrompt } from './use-key-rotation'

const rotation = (vaultId: string) => ({
  id: `rotation-${vaultId}`, vaultId, triggeredAt: '2026-12-16T10:00:00Z', committedAt: null,
  reasons: [{ principalType: 'Agent', principalId: 'agent-1', principalName: 'Report bot', occurredAt: '2026-12-16T10:00:00Z' }],
})
const ania = [{
  principalType: 'Agent', principalId: 'agent-1', principalName: 'Report bot', pendingVaultCount: 1, rotatorMemberIds: ['member-2'], vaultsWithoutRotatorCount: 0,
}]

function Panel() {
  const prompt = useAccessRemovedPrompt()
  return <><button type="button" onClick={() => void prompt('deactivated', 'agent-1', 'Report bot')}>Deactivate</button><RotationHost /></>
}
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const click = async (name: string) => { fireEvent.click(screen.getByRole('button', { name })); await wait(0) }

describe('Vaults whose rotation appears late', () => {
  beforeEach(async () => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    useRotationStore.setState(useRotationStore.getInitialState())
    useMemberSyncStore.setState({ vaults: new Map([['vault-a', { metadata: { name: 'Team' } }], ['vault-b', { metadata: { name: 'Production' } }]]) as never })
    mocks.pending.mockResolvedValue([])
    mocks.others.mockResolvedValue([])
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } })
    render(<QueryClientProvider client={client}><Panel /></QueryClientProvider>)
    await wait(0)
  })
  afterEach(() => vi.useRealTimers())

  it('opens the prompt when the backend needs far longer than five seconds', async () => {
    await click('Deactivate')
    await wait(16_000)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    mocks.pending.mockResolvedValue([rotation('vault-a')])
    await wait(3_000)
    expect(screen.getByRole('dialog', { name: 'Agent deactivated' })).toBeInTheDocument()
  })

  it('adds late Vaults and other Members to the open dialog by itself', async () => {
    mocks.pending.mockResolvedValue([rotation('vault-a')])
    await click('Deactivate')
    await click('Rotate now')
    expect(screen.getByText('0 of 1 rotated')).toBeInTheDocument()

    mocks.pending.mockResolvedValue([rotation('vault-a'), rotation('vault-b')])
    mocks.others.mockResolvedValue(ania)
    await wait(2_500)

    expect(screen.getByRole('button', { name: 'Rotate 2 vaults' })).toBeInTheDocument()
    expect(screen.getByText('Needs to be rotated by: Ania')).toBeInTheDocument()
  })

  it('refreshes quickly for a bounded time only', async () => {
    mocks.pending.mockResolvedValue([rotation('vault-a')])
    await click('Deactivate')
    await wait(45_000)
    const before = mocks.pending.mock.calls.length
    await wait(60_000)
    expect(mocks.pending.mock.calls.length - before).toBeLessThanOrEqual(2)
  })

  it('lets the user retry a failed run without waiting for the lists', async () => {
    mocks.pending.mockResolvedValue([rotation('vault-a')])
    await click('Deactivate')
    await click('Rotate now')
    await wait(45_000)
    mocks.rotateVault.mockImplementation(async () => {
      mocks.pending.mockImplementation(() => new Promise(() => undefined))
      throw new Error('offline')
    })
    await click('Rotate 1 vault')
    await wait(100)

    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
  })

  it('goes straight on to a Vault that turned up during the run', async () => {
    mocks.pending.mockResolvedValue([rotation('vault-a')])
    await click('Deactivate')
    await click('Rotate now')
    await wait(45_000)
    mocks.rotateVault.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1_000))
      mocks.pending.mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 400))
        return [rotation('vault-b')]
      })
    })
    await click('Rotate 1 vault')
    for (let elapsed = 0; elapsed < 3_000; elapsed += 100) {
      await wait(100)
      // A finished dialog would offer only Close in between.
      expect(screen.getByRole('button', { name: /^(Rotating…|Rotate 1 vault)$/ })).toBeInTheDocument()
    }

    expect(screen.getByText('1 of 2 rotated')).toBeInTheDocument()
    expect(screen.getByText('To rotate')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Rotate 1 vault' })).toBeEnabled()
  })
})
