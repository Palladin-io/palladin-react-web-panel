import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  rotateVault: vi.fn(),
  startRotation: vi.fn(),
  pending: vi.fn(),
  pendingQuery: vi.fn(),
  refetch: vi.fn(),
  history: vi.fn(),
  others: vi.fn(),
  recent: vi.fn(),
  members: vi.fn(),
}))
vi.mock('./rotation-engine', async () => ({
  rotateVault: mocks.rotateVault, RotationUncheckedError: (await vi.importActual<typeof import('./rotation-unchecked-error')>('./rotation-unchecked-error')).RotationUncheckedError,
}))
vi.mock('./rotation-api', () => ({
  RotationHttpError: class extends Error {},
  startRotation: mocks.startRotation, listRotationHistory: () => mocks.history(),
  listOtherVaultRotations: async () => mocks.others(), listRecentRotations: async () => mocks.recent(),
}))
vi.mock('../../../shared/api/organization-members-api', async (actual) => ({
  ...await actual<typeof import('../../../shared/api/organization-members-api')>(), getOrganizationMembers: async () => mocks.members(),
}))
vi.mock('../use-pending-rotations', () => ({
  rotationsQueryKey: ['vault-key-rotations'],
  pendingRotationsQueryKey: ['vault-key-rotations', 'pending'],
  otherVaultsQueryKey: ['vault-key-rotations', 'other-vaults'],
  usePendingRotations: () => mocks.pendingQuery() ?? { data: mocks.pending(), isError: false, refetch: mocks.refetch },
}))
vi.mock('../use-vaults', () => ({ VAULTS_QUERY_KEY: ['vaults'] }))
vi.mock('../sync/member-sync-api', () => ({ authenticatedOrganizationId: () => 'org-1' }))
vi.mock('../components/vault-icon-circle', () => ({ VaultIconCircle: () => null }))
vi.mock('../../../shared/hooks/use-organization-member-directory', () => ({
  useOrganizationMemberDirectory: () => ({ nameById: { 'member-9': 'Anna Kowalska', 'member-2': 'Piotr Nowak' } }),
}))
vi.mock('../../auth', () => {
  const state = { permissions: 8, privateKey: { kind: 'member-private-key' }, userId: 'member-1', accessToken: `t.${btoa(JSON.stringify({ org_id: 'org-1' }))}.t` }
  return {
    useAuthStore: Object.assign((selector: (value: typeof state) => unknown) => selector(state), { getState: () => state }),
    memberKeyFor: () => ({ keySuiteId: 'palladin-xwing-v1', keyVersion: 1, privateKey: state.privateKey }),
    unlockSessionSignal: () => ({ signal: new AbortController().signal, release: vi.fn() }),
  }
})

import { AllKeysZone, VaultKeyZone } from './rotation-actions'
import { RotationHost } from './rotation-dialog'
import { RotationUncheckedError } from './rotation-unchecked-error'
import { closeRotation, openManualRotation, openRotation, showAccessRemoved, useRotationStore } from './rotation-store'
import { useMemberSyncStore } from '../sync/member-sync-store'
import { pendingRotationCount, useRotationNotifications } from './use-key-rotation'

// Vault names exist only as decrypted Member metadata; the REST Vault list carries no plaintext.
const vault = (id: string, name: string) => [id, { vaultId: id, metadata: { name, icon: null, color: null } }] as const
const rotation = (id: string, vaultId: string) => ({
  id, vaultId, triggeredAt: '2026-12-15T10:00:00Z',
  reasons: [
    { principalType: 'Agent', principalId: 'agent-1', principalName: 'Build bot', occurredAt: '2026-12-15T10:00:00Z' },
    { principalType: 'OrganizationMember', principalId: 'member-9', principalName: null, occurredAt: '2026-12-15T10:00:00Z' },
  ],
})

function renderHost() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return render(<RotationHost />, { wrapper })
}

/** Footer actions by text; a finished dialog offers only Close. */
const actions = () => within(screen.getByRole('dialog')).getAllByRole('button').map((button) => button.textContent)
  .filter((text) => text && /^(Close|Later|Try again|Rotat)/.test(text))

describe('RotationHost', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useRotationStore.setState({ dialogOpen: false, removal: null, manualVaultIds: null, steps: {}, running: false, runRemoved: null })
    useMemberSyncStore.setState({ vaults: new Map([vault('vault-a', 'Team'), vault('vault-b', 'Production')]) as never })
    mocks.pending.mockReturnValue([rotation('rotation-a', 'vault-a'), rotation('rotation-b', 'vault-b')])
    mocks.others.mockReturnValue([])
    mocks.recent.mockReturnValue([])
    mocks.members.mockReturnValue([])
    mocks.pendingQuery.mockReturnValue(undefined)
  })

  it('lists the removed principals and the Vaults to rotate without starting anything', () => {
    act(() => openRotation())
    renderHost()

    expect(screen.getByRole('dialog', { name: 'Rotate keys' })).toBeInTheDocument()
    expect(screen.getByText('Build bot, Anna Kowalska')).toBeInTheDocument()
    expect(screen.getByText('Team')).toBeInTheDocument()
    expect(screen.getByText('Production')).toBeInTheDocument()
    expect(screen.getAllByText('To rotate')).toHaveLength(2)
    expect(screen.getByText('0 of 2 rotated')).toBeInTheDocument()
    expect(mocks.rotateVault).not.toHaveBeenCalled()
  })

  it('keeps a Vault whose name is not decrypted yet instead of reporting completion', () => {
    useMemberSyncStore.setState({ vaults: new Map() })
    mocks.pending.mockReturnValue([rotation('rotation-a', '01a27eef-44cf-70cd-860b-9d255297a7ba')])
    act(() => openRotation())
    renderHost()

    expect(screen.getByText('0 of 1 rotated')).toBeInTheDocument()
    expect(screen.getByText('01a27eef…97a7ba')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Rotate 1 vault' })).toBeEnabled()
  })

  it('rotates each Vault in turn only after the user confirms', async () => {
    mocks.rotateVault.mockImplementation(async ({ onStep }: { onStep: (step: string) => void }) => {
      onStep('verify')
      onStep('check')
    })
    act(() => openRotation())
    renderHost()

    fireEvent.click(screen.getByRole('button', { name: 'Rotate 2 vaults' }))

    await waitFor(() => expect(actions()).toEqual(['Close']))
    expect(screen.getByText('2 of 2 rotated')).toBeInTheDocument()
    expect(mocks.rotateVault.mock.calls.map(([input]) => [input.vaultId, input.rotationId]))
      .toEqual([['vault-a', 'rotation-a'], ['vault-b', 'rotation-b']])
    expect(mocks.startRotation).not.toHaveBeenCalled()
    expect(screen.getAllByText('Rotated')).toHaveLength(2)
  })

  it('keeps naming the removed principals once their rotation is no longer pending', async () => {
    mocks.rotateVault.mockImplementation(async () => { mocks.pending.mockReturnValue([]) })
    mocks.pending.mockReturnValue([rotation('rotation-a', 'vault-a')])
    act(() => openRotation())
    renderHost()

    fireEvent.click(screen.getByRole('button', { name: 'Rotate 1 vault' }))

    await waitFor(() => expect(actions()).toEqual(['Close']))
    expect(screen.getByText('1 of 1 rotated')).toBeInTheDocument()
    expect(screen.getByText('Build bot, Anna Kowalska')).toBeInTheDocument()
  })

  it('stops at a failed Vault, keeps its key and offers a retry', async () => {
    mocks.rotateVault.mockRejectedValueOnce(new Error('offline'))
    act(() => openRotation())
    renderHost()

    fireEvent.click(screen.getByRole('button', { name: 'Rotate 2 vaults' }))

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('The current key still works'))
    expect(mocks.rotateVault).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Not rotated')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
  })

  it('repeats only the check when the keys switched but could not be read back', async () => {
    const check = vi.fn().mockResolvedValue(undefined)
    mocks.pending.mockReturnValue([rotation('rotation-a', 'vault-a')])
    mocks.rotateVault.mockImplementation(async () => { mocks.pending.mockReturnValue([]); throw new RotationUncheckedError(check) })
    act(() => openRotation())
    renderHost()
    fireEvent.click(screen.getByRole('button', { name: 'Rotate 1 vault' }))

    expect(await screen.findByRole('button', { name: 'Try again' })).toBeEnabled()
    expect(screen.getByText('Checking…')).toBeInTheDocument()
    expect(screen.queryByText('Not rotated')).not.toBeInTheDocument()
    expect(screen.getByText('0 of 1 rotated')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText('1 of 1 rotated')).toBeInTheDocument()
    await waitFor(() => expect(actions()).toEqual(['Close']))
    expect(check).toHaveBeenCalledOnce()
    expect(mocks.rotateVault).toHaveBeenCalledOnce()
    expect(mocks.startRotation).not.toHaveBeenCalled()
  })

  it('starts a manual rotation for the chosen Vault when none is pending', async () => {
    mocks.pending.mockReturnValue([])
    mocks.startRotation.mockResolvedValue({ id: 'rotation-manual' })
    mocks.rotateVault.mockResolvedValue(undefined)
    act(() => openManualRotation(['vault-b'], false))
    renderHost()

    expect(screen.queryByText('Revoked')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Rotate 1 vault' }))

    await waitFor(() => expect(mocks.rotateVault).toHaveBeenCalledWith(expect.objectContaining({
      vaultId: 'vault-b', rotationId: 'rotation-manual',
    })))
    expect(mocks.startRotation).toHaveBeenCalledWith('vault-b', expect.any(AbortSignal))
  })

  it('offers rotation after access was removed and opens it on request', () => {
    act(() => showAccessRemoved('deactivated', 'Build bot'))
    renderHost()

    expect(screen.getByRole('dialog', { name: 'Agent deactivated' })).toHaveTextContent('Build bot no longer has access.')
    fireEvent.click(screen.getByRole('button', { name: 'Rotate now' }))

    expect(screen.getByRole('dialog', { name: 'Rotate keys' })).toBeInTheDocument()
  })

  const elsewhere = (overrides: object = {}) => ({
    principalType: 'OrganizationMember', principalId: 'member-9', principalName: null,
    pendingVaultCount: 2, rotatorMemberIds: ['member-2'], vaultsWithoutRotatorCount: 0, ...overrides,
  })

  it('counts the Vaults other Members must rotate and keeps listing them after the own run', async () => {
    mocks.others.mockReturnValue([elsewhere(), elsewhere({ principalType: 'Agent', principalId: 'agent-1', pendingVaultCount: 1 })])
    mocks.rotateVault.mockImplementation(async () => { mocks.pending.mockReturnValue([]) })
    mocks.pending.mockReturnValue([rotation('rotation-a', 'vault-a')])
    act(() => openRotation())
    renderHost()

    expect(await screen.findByText('2 vaults')).toBeInTheDocument()
    expect(screen.getByText('Needs to be rotated by: Piotr Nowak')).toBeInTheDocument()
    expect(screen.getByText('Waiting')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Rotate 1 vault' }))

    await waitFor(() => expect(actions()).toEqual(['Close']))
    expect(screen.getByText('1 of 1 rotated')).toBeInTheDocument()
    expect(screen.getByText('Needs to be rotated by: Piotr Nowak')).toBeInTheDocument()
  })

  it('names the Member who needs the permission when nobody with access can rotate', async () => {
    mocks.others.mockReturnValue([elsewhere({ pendingVaultCount: 1 })])
    mocks.members.mockReturnValue([{ userId: 'member-2', effectivePermissions: 0 }])
    act(() => openRotation())
    renderHost()

    expect(await screen.findByText('No one with access can rotate it. Give Piotr Nowak the Manage vaults permission.')).toBeInTheDocument()
    expect(screen.getByText('Needs permission')).toBeInTheDocument()
  })

  it('separates Vaults without any remaining Member', async () => {
    mocks.others.mockReturnValue([elsewhere({ pendingVaultCount: 0, rotatorMemberIds: [], vaultsWithoutRotatorCount: 1 })])
    act(() => openRotation())
    renderHost()

    expect(await screen.findByText('No remaining member has access.')).toBeInTheDocument()
    expect(screen.queryByText('Waiting')).not.toBeInTheDocument()
  })

  it('keeps listing Vaults nobody can rotate after the own run', async () => {
    mocks.others.mockReturnValue([elsewhere({ pendingVaultCount: 0, rotatorMemberIds: [], vaultsWithoutRotatorCount: 1 })])
    mocks.rotateVault.mockResolvedValue(undefined)
    act(() => openRotation())
    renderHost()
    await screen.findByText('No remaining member has access.')
    fireEvent.click(screen.getByRole('button', { name: 'Rotate 2 vaults' }))

    await waitFor(() => expect(screen.getAllByText('Rotated')).toHaveLength(2))
    expect(await screen.findByText('2 of 2 rotated')).toBeInTheDocument()
    expect(screen.getByText('No remaining member has access.')).toBeInTheDocument()
  })

  it('shows no section for a removal that affects no other Vault', async () => {
    mocks.others.mockReturnValue([elsewhere({ pendingVaultCount: 0, rotatorMemberIds: [] })])
    act(() => openRotation())
    renderHost()

    await waitFor(() => expect(mocks.others).toHaveBeenCalled())
    expect(screen.getByRole('button', { name: 'Rotate 2 vaults' })).toBeInTheDocument()
    expect(screen.queryByText('Vaults you cannot rotate')).not.toBeInTheDocument()
  })

  it('offers a new rotation for a Vault this tab already rotated for an earlier removal', async () => {
    let finish = () => {}
    mocks.rotateVault.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve }))
    mocks.pending.mockReturnValue([rotation('rotation-a', 'vault-a')])
    act(() => openRotation())
    renderHost()
    fireEvent.click(screen.getByRole('button', { name: 'Rotate 1 vault' }))
    await waitFor(() => expect(mocks.rotateVault).toHaveBeenCalled())
    act(() => closeRotation())
    await act(async () => finish())
    await waitFor(() => expect(useRotationStore.getState()).toMatchObject({ running: false, steps: {} }))

    mocks.pending.mockReturnValue([rotation('rotation-later', 'vault-a')])
    act(() => openRotation())

    expect(screen.getByText('To rotate')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Rotate 1 vault' })).toBeEnabled()
  })

  it('drops finished progress when another removal arrives while the dialog is open', async () => {
    mocks.rotateVault.mockImplementation(async () => { mocks.pending.mockReturnValue([rotation('rotation-later', 'vault-a')]) })
    mocks.pending.mockReturnValue([rotation('rotation-a', 'vault-a')])
    act(() => openRotation())
    renderHost()
    fireEvent.click(screen.getByRole('button', { name: 'Rotate 1 vault' }))

    expect(await screen.findByRole('button', { name: 'Rotate 1 vault' })).toBeEnabled()
    expect(screen.getByText('0 of 1 rotated')).toBeInTheDocument()
  })

  it('reports nothing as rotated until the pending rotations are known', () => {
    mocks.pendingQuery.mockReturnValue({ data: undefined, isError: false, refetch: mocks.refetch })
    act(() => openRotation())
    renderHost()

    expect(screen.queryByText(/rotated$/i)).not.toBeInTheDocument()
  })

  it('offers a retry when the pending rotations cannot be loaded', () => {
    mocks.pendingQuery.mockReturnValue({ data: undefined, isError: true, refetch: mocks.refetch })
    act(() => openRotation())
    renderHost()

    expect(screen.getByRole('alert')).toHaveTextContent('Connection lost.')
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(mocks.refetch).toHaveBeenCalledOnce()
    expect(mocks.rotateVault).not.toHaveBeenCalled()
  })

  it('shows no own Vaults and no counter when the caller has none affected', async () => {
    mocks.pending.mockReturnValue([])
    act(() => openRotation())
    renderHost()

    await waitFor(() => expect(mocks.others).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByText('Vaults you can rotate')).not.toBeInTheDocument())
    expect(screen.queryByText(/rotated$/)).not.toBeInTheDocument()
  })

  it('shows only the Vaults others must rotate when none of the own ones is affected', async () => {
    mocks.pending.mockReturnValue([])
    mocks.others.mockReturnValue([elsewhere()])
    act(() => openRotation())
    renderHost()

    expect(await screen.findByText('Needs to be rotated by: Piotr Nowak')).toBeInTheDocument()
    expect(screen.queryByText('Vaults you can rotate')).not.toBeInTheDocument()
    expect(screen.queryByText(/rotated$/)).not.toBeInTheDocument()
  })

  it('leaves a manual rotation free of other Members\' work', async () => {
    mocks.pending.mockReturnValue([])
    mocks.recent.mockReturnValue([{ ...rotation('rotation-old', 'vault-a'), committedAt: '2026-12-15T11:00:00Z' }])
    mocks.others.mockReturnValue([elsewhere()])
    act(() => openManualRotation(['vault-b'], false))
    renderHost()

    await screen.findByText('Production')
    expect(screen.queryByText('Vaults you cannot rotate')).not.toBeInTheDocument()
    expect(screen.queryByText('Team')).not.toBeInTheDocument()
  })
})

describe('rotation entry points while another Vault is pending', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useRotationStore.setState(useRotationStore.getInitialState())
    useMemberSyncStore.setState({ vaults: new Map([vault('vault-a', 'Team'), vault('vault-b', 'Production')]) as never })
    mocks.pendingQuery.mockReturnValue(undefined)
    mocks.pending.mockReturnValue([rotation('rotation-a', 'vault-a')])
    mocks.others.mockReturnValue([])
    mocks.recent.mockReturnValue([])
    mocks.history.mockResolvedValue({ items: [] })
    mocks.rotateVault.mockResolvedValue(undefined)
    mocks.startRotation.mockResolvedValue({ id: 'rotation-b' })
  })
  const renderWith = (zone: ReactNode) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return render(<QueryClientProvider client={client}>{zone}<RotationHost /></QueryClientProvider>)
  }

  it('rotates the chosen Vault, not the pending one', async () => {
    renderWith(<VaultKeyZone vaultId="vault-b" />)
    fireEvent.click(screen.getByRole('button', { name: 'Rotate keys' }))
    const dialog = screen.getByRole('dialog', { name: 'Rotate keys' })
    expect(dialog).toHaveTextContent('Production')
    expect(dialog).not.toHaveTextContent('Team')
    fireEvent.click(screen.getByRole('button', { name: 'Rotate 1 vault' }))

    await waitFor(() => expect(screen.getByText('1 of 1 rotated')).toBeInTheDocument())
    expect(mocks.rotateVault.mock.calls.map(([input]) => [input.vaultId, input.rotationId])).toEqual([['vault-b', 'rotation-b']])
    await waitFor(() => expect(actions()).toEqual(['Close']))
  })

  it('joins the pending rotation from the settings of the pending Vault', () => {
    renderWith(<VaultKeyZone vaultId="vault-a" />)
    fireEvent.click(screen.getByRole('button', { name: 'Rotate keys' }))
    expect(screen.getByRole('dialog', { name: 'Rotate keys' })).toHaveTextContent('Build bot, Anna Kowalska')
  })

  it('rotates every Vault from the security settings, reusing the pending rotation', async () => {
    renderWith(<AllKeysZone />)
    fireEvent.click(screen.getByRole('button', { name: 'Rotate all keys' }))
    expect(screen.getByText('Build bot, Anna Kowalska')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Rotate 2 vaults' }))

    await waitFor(() => expect(mocks.rotateVault.mock.calls.map(([input]) => [input.vaultId, input.rotationId]))
      .toEqual([['vault-a', 'rotation-a'], ['vault-b', 'rotation-b']]))
    expect(mocks.startRotation).toHaveBeenCalledExactlyOnceWith('vault-b', expect.anything())
  })
})

describe('useRotationNotifications', () => {
  const committed = { ...rotation('rotation-a', 'vault-a'), committedAt: '2026-12-15T11:00:00Z' }
  const cards = () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return renderHook(() => useRotationNotifications(), {
      wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    })
  }
  beforeEach(() => {
    useRotationStore.setState({ manualVaultIds: null, steps: {}, runRemoved: null })
    useMemberSyncStore.setState({ vaults: new Map([vault('vault-a', 'Team')]) as never })
    mocks.pending.mockReturnValue([])
    mocks.others.mockReturnValue([])
    mocks.pendingQuery.mockReturnValue(undefined)
    mocks.recent.mockReturnValue([committed, { ...committed, id: 'manual', reasons: [] }])
  })

  it('asks for action only while an own Vault is left to rotate', async () => {
    const waiting = [{
      principalType: 'Agent', principalId: 'agent-1', principalName: 'Build bot', pendingVaultCount: 1, rotatorMemberIds: ['member-2'], vaultsWithoutRotatorCount: 0,
    }]
    mocks.others.mockReturnValue(waiting)
    mocks.pending.mockReturnValue([rotation('rotation-b', 'vault-b')])
    const own = cards()
    await waitFor(() => expect(own.result.current[0]?.metadata).toHaveProperty('waitingFor'))
    expect(own.result.current).toMatchObject([{ category: 'actionRequired', actionState: 'pending' }])
    expect(pendingRotationCount(own.result.current)).toBe(1)
    own.unmount()

    mocks.pending.mockReturnValue([])
    const others = cards()
    await waitFor(() => expect(others.result.current).toMatchObject([{ type: 'key_rotation_required', category: 'update', metadata: { waitingFor: 'Piotr Nowak' } }]))
    expect(pendingRotationCount(others.result.current)).toBe(0)
    others.unmount()

    mocks.others.mockReturnValue([{ ...waiting[0], pendingVaultCount: 0, rotatorMemberIds: [], vaultsWithoutRotatorCount: 1 }])
    const orphaned = cards()
    await waitFor(() => expect(orphaned.result.current).toMatchObject([{ type: 'key_rotation_required', category: 'update', metadata: { orphaned: 'true' } }]))
    expect(pendingRotationCount(orphaned.result.current)).toBe(0)
  })

  it('asks to rotate the one Vault hidden from an Agent and names the Agent', async () => {
    mocks.recent.mockReturnValue([])
    mocks.pending.mockReturnValue([{
      ...rotation('rotation-hidden', 'vault-a'),
      cause: 'AgentVaultHidden',
      reasons: [{ principalType: 'Agent', principalId: 'agent-1', principalName: 'Build bot', occurredAt: '2026-12-15T10:00:00Z' }],
    }])
    const { result } = cards()
    await waitFor(() => expect(result.current).toMatchObject([{
      type: 'key_rotation_required', actionState: 'pending', metadata: { removed: 'Build bot', vaults: 'Team' },
    }]))
  })

  it.each(['failed', 'unchecked', 'prepare'] as const)('keeps asking for action while an own Vault is %s', async (step) => {
    mocks.others.mockReturnValue([{
      principalType: 'Agent', principalId: 'agent-1', principalName: 'Build bot', pendingVaultCount: 1, rotatorMemberIds: ['member-2'], vaultsWithoutRotatorCount: 0,
    }])
    useRotationStore.setState({ steps: { 'vault-a': step }, stepRotationIds: { 'vault-a': 'rotation-a' } })
    const { result } = cards()

    await waitFor(() => expect(result.current).toMatchObject([{ category: 'actionRequired', actionState: 'pending', metadata: { waitingFor: 'Piotr Nowak' } }]))
  })

  it('keeps the completed card from the recent removal rotations, without manual ones', async () => {
    const { result } = cards()

    await waitFor(() => expect(result.current).toMatchObject([{
      type: 'key_rotation_completed', occurredAt: '2026-12-15T11:00:00Z', metadata: { removed: 'Build bot, Anna Kowalska', vaults: 'Team', startedAt: committed.triggeredAt },
    }]))
  })

  it('shows no completed card while the pending rotations are unknown', async () => {
    mocks.pendingQuery.mockReturnValue({ data: undefined, isError: true, refetch: mocks.refetch })
    const { result } = cards()

    await waitFor(() => expect(mocks.recent).toHaveBeenCalled())
    await act(async () => { await Promise.resolve() })
    expect(result.current).toEqual([])
  })

  it('never names a Vault or a Member by its ID', async () => {
    mocks.pending.mockReturnValue([rotation('rotation-hidden', '11112233-4455-4677-8899-aabbccddeeff')])
    mocks.others.mockReturnValue([{
      principalType: 'Agent', principalId: 'agent-1', principalName: 'Build bot', pendingVaultCount: 1,
      rotatorMemberIds: ['22222233-4455-4677-8899-aabbccddeeff'], vaultsWithoutRotatorCount: 0,
    }])
    const { result } = cards()
    await waitFor(() => expect(result.current[0]?.metadata).toMatchObject({ vaults: '', waitingFor: 'Unknown user' }))
  })

  it('keeps waiting for other Members after the own rotation left the recent list', async () => {
    mocks.recent.mockReturnValue([])
    mocks.others.mockReturnValue([{
      principalType: 'OrganizationMember', principalId: 'member-9', principalName: null, pendingVaultCount: 1, rotatorMemberIds: ['member-2'], vaultsWithoutRotatorCount: 0,
    }])
    const { result } = cards()

    await waitFor(() => expect(result.current).toMatchObject([{
      type: 'key_rotation_required', occurredAt: '', readAt: expect.stringMatching(/.+/), metadata: { ready: '0', waitingFor: 'Piotr Nowak', removed: 'Anna Kowalska' },
    }]))
  })

  it('keeps waiting for other Members while a manual rotation of another Vault is open or running', async () => {
    mocks.others.mockReturnValue([{
      principalType: 'Agent', principalId: 'agent-1', principalName: 'Build bot', pendingVaultCount: 1, rotatorMemberIds: ['member-2'], vaultsWithoutRotatorCount: 0,
    }])
    const { result } = cards()
    await waitFor(() => expect(result.current).toMatchObject([{ type: 'key_rotation_required' }]))
    const before = result.current

    act(() => openManualRotation(['vault-b'], false))
    act(() => useRotationStore.setState({ running: true, steps: { 'vault-b': 'prepare' } }))
    act(() => closeRotation())

    expect(result.current).toEqual(before)
  })

  it('marks the card when only Vaults without a remaining Member are left', async () => {
    mocks.others.mockReturnValue([{
      principalType: 'Agent', principalId: 'agent-1', principalName: 'Build bot', pendingVaultCount: 0, rotatorMemberIds: [], vaultsWithoutRotatorCount: 1,
    }])
    const { result } = cards()

    await waitFor(() => expect(result.current).toMatchObject([{ type: 'key_rotation_required', metadata: { ready: '0', orphaned: 'true' } }]))
    expect(result.current[0].metadata).not.toHaveProperty('waitingFor')
  })

  it('waits for other Members instead of reporting completion', async () => {
    mocks.others.mockReturnValue([{
      principalType: 'Agent', principalId: 'agent-1', principalName: 'Build bot', pendingVaultCount: 1, rotatorMemberIds: ['member-2'], vaultsWithoutRotatorCount: 0,
    }])
    const { result } = cards()

    await waitFor(() => expect(result.current).toMatchObject([{
      type: 'key_rotation_required', metadata: { ready: '0', waitingFor: 'Piotr Nowak', removed: 'Build bot, Anna Kowalska' },
    }]))
  })
})
