import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { HTTPError, type NormalizedOptions } from 'ky'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ pending: vi.fn(), others: vi.fn(), session: new AbortController(), permissions: 8 }))
vi.mock('./rotation-api', async (actual) => ({
  ...await actual<typeof import('./rotation-api')>(), listPendingRotations: mocks.pending, listOtherVaultRotations: mocks.others,
}))
vi.mock('./rotation-engine', () => ({ rotateVault: vi.fn() }))
vi.mock('../../auth', () => {
  const state = () => ({ permissions: mocks.permissions, privateKey: { kind: 'member-private-key' } })
  return {
    useAuthStore: Object.assign((selector: (value: ReturnType<typeof state>) => unknown) => selector(state()), { getState: state }),
    memberKeyFor: vi.fn(), unlockSessionSignal: () => ({ signal: mocks.session.signal, release: vi.fn() }),
  }
})

import { useRotationStore } from './rotation-store'
import { useAccessRemovedPrompt } from './use-key-rotation'

const own = (principalId: string) => ({ id: 'r', vaultId: 'v', reasons: [{ principalType: 'Agent', principalId, principalName: null }] })
const elsewhere = (overrides: object = {}) => ({
  principalType: 'Agent', principalId: 'agent-1', principalName: null, pendingVaultCount: 1, rotatorMemberIds: ['m'], vaultsWithoutRotatorCount: 0, ...overrides,
})
const forbidden = () => new HTTPError(new Response(null, { status: 403 }), new Request('https://api.test'), {} as NormalizedOptions)
const removal = () => useRotationStore.getState().removal
const requests = () => mocks.pending.mock.calls.length

async function removeAgent() {
  const client = new QueryClient()
  const { result } = renderHook(() => useAccessRemovedPrompt(), {
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  })
  act(() => { void result.current('deactivated', 'agent-1', 'Build bot') })
  await act(() => vi.advanceTimersByTimeAsync(0))
}
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

describe('useAccessRemovedPrompt', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    useRotationStore.setState(useRotationStore.getInitialState())
    mocks.pending.mockResolvedValue([])
    mocks.others.mockResolvedValue([])
    mocks.session = new AbortController()
    mocks.permissions = 8
  })
  afterEach(() => vi.useRealTimers())

  it('waits for the rotation the removal creates a moment later', async () => {
    await removeAgent()
    expect(removal()).toBeNull()

    mocks.pending.mockResolvedValue([own('agent-1')])
    await wait(2_000)
    expect(removal()).toEqual({ kind: 'deactivated', name: 'Build bot' })
  })

  it('opens when only other Members have Vaults to rotate', async () => {
    mocks.others.mockResolvedValue([elsewhere()])
    await removeAgent()
    expect(removal()).not.toBeNull()
  })

  it.each([
    ['nothing is affected', [], []],
    ['only an earlier removal is pending', [own('agent-9')], [elsewhere({ principalId: 'agent-9' })]],
    ['the principal has no Vault left to rotate', [], [elsewhere({ pendingVaultCount: 0, rotatorMemberIds: [] })]],
  ])('stays closed and stops asking when %s', async (_case, pending, others) => {
    mocks.pending.mockResolvedValue(pending)
    mocks.others.mockResolvedValue(others)
    await removeAgent()
    await wait(30_000)
    const asked = requests()
    await wait(60_000)

    expect(removal()).toBeNull()
    expect(asked).toBeGreaterThan(1)
    expect(requests()).toBe(asked)
  })

  it('asks once when the caller may not see rotations', async () => {
    mocks.pending.mockRejectedValue(forbidden())
    mocks.others.mockRejectedValue(forbidden())
    await removeAgent()
    await wait(60_000)
    expect(removal()).toBeNull()
    expect(requests()).toBe(1)
  })

  it('survives a transient failure', async () => {
    mocks.pending.mockRejectedValueOnce(new TypeError('offline')).mockResolvedValue([own('agent-1')])
    await removeAgent()
    await wait(2_000)
    expect(removal()).not.toBeNull()
  })

  it('stops when the panel locks', async () => {
    await removeAgent()
    mocks.session.abort()
    mocks.pending.mockResolvedValue([own('agent-1')])
    await wait(30_000)
    expect(removal()).toBeNull()
  })
})
