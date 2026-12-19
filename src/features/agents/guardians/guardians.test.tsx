import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore } from '../../auth/stores/auth-store'
import { PERMISSION_AGENT_MANAGE, PERMISSION_AGENT_OWN } from '../../../shared/lib/permissions'
import { useMemberSyncStore } from '../../../shared/stores/member-sync-store'
import type { Agent } from '../api/agents-api'
import type { AgentGuardianship } from './guardianship-api'

const api = vi.hoisted(() => ({
  getAgentGuardianship: vi.fn(),
  addGuardians: vi.fn(),
  hideVault: vi.fn(),
  previewHideVault: vi.fn(),
  previewRemoveGuardian: vi.fn(),
  removeGuardian: vi.fn(),
  getMembers: vi.fn(),
  preflight: vi.fn(),
  getAgents: vi.fn(),
}))
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn() }))

vi.mock('./guardianship-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./guardianship-api')>()),
  getAgentGuardianship: api.getAgentGuardianship,
  addGuardians: api.addGuardians,
  hideVault: api.hideVault,
  previewHideVault: api.previewHideVault,
  previewRemoveGuardian: api.previewRemoveGuardian,
  removeGuardian: api.removeGuardian,
}))
vi.mock('../../../shared/api/organization-members-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../shared/api/organization-members-api')>()),
  getOrganizationMembers: api.getMembers,
}))
vi.mock('../../vaults/rotation/rotation-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../vaults/rotation/rotation-api')>()),
  getMemberRemovalPreflight: api.preflight,
}))
vi.mock('../api/agents-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/agents-api')>()),
  getAgents: api.getAgents,
}))
vi.mock('../../../shared/lib/organization-scope', () => ({ organizationIdFromAccessToken: () => 'org-1' }))
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}))
vi.mock('sonner', () => ({ toast }))

const { GuardiansActions, GuardiansTab } = await import('./guardians-tab')
const { AgentVaultsTab } = await import('./visible-vaults')
const { RemoveMemberDialog } = await import('./remove-member-dialog')
const { MemberAgentsTab } = await import('./member-agents-tab')

const member = (userId: string, displayName: string, permissions = PERMISSION_AGENT_OWN) => ({
  userId, displayName, email: `${userId}@example.com`, publicKey: null, roles: [], effectivePermissions: permissions,
  isOwner: false, joinedAt: '2026-01-01T00:00:00Z', status: 'Active',
})

const agent: Agent = {
  agentId: 'agent-1', name: 'Deploy Bot', status: 'active', type: null, iconKey: null, iconColor: null,
  publicKeyPrefix: 'pk', publicKeySuffix: 'xx', recipientKeyVersion: 1, accessEpoch: 1, createdAt: '2026-01-01T00:00:00Z',
  enrolledAt: null, enrolledByName: null, deactivatedAt: null, deactivatedByName: null, reactivatedAt: null,
  reactivatedByName: null, description: null, lastIp: null, lastHostname: null,
  ownerId: 'me', ownerName: 'Me Owner', guardians: [{ userId: 'piotr', displayName: 'Piotr Nowak' }], viewerRole: 'owner',
}

const guardianship = (overrides: Partial<AgentGuardianship> = {}): AgentGuardianship => ({
  agentId: 'agent-1', agentStatus: 'active', ownerId: 'me', guardianIds: ['piotr'], viewerRole: 'owner',
  myVaults: [{ vaultId: 'v-board', visible: true, shownByMe: true, shownBy: ['me', 'piotr'] }],
  otherVaults: [], ...overrides,
})

function vault(vaultId: string, name: string, entries: [string, string][] = []) {
  return [vaultId, {
    vaultId,
    metadata: { name, description: null, icon: null, color: null },
    structure: { isDefault: false, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', memberCount: 2, entryCount: entries.length, activeGrantCount: 0 },
    entries: new Map(entries.map(([entryId, memberLabel]) => [entryId, {
      entryId, state: 'active', updatedAt: '', currentRevision: '1', memberIndexRevision: '1', currentKeyVersion: 1,
      payload: { memberLabel }, corrupt: false,
    }])),
    appliedThroughSequence: '1', status: 'ready', failureKind: null,
  }] as const
}

function renderWithQueries(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}

beforeEach(() => {
  vi.clearAllMocks()
  useAuthStore.setState({ userId: 'me', permissions: PERMISSION_AGENT_OWN })
  api.getMembers.mockResolvedValue([
    member('me', 'Me Owner'), member('piotr', 'Piotr Nowak'), member('ania', 'Ania Kowalska'),
    member('ola', 'Ola Wiśniewska'), member('hr', 'Ewa HR', 1 | 2),
  ])
  api.getAgentGuardianship.mockResolvedValue(guardianship())
  useMemberSyncStore.setState({
    vaults: new Map([vault('v-board', 'Zarząd', [['e-bank', 'Bank firmowy']])]) as never,
  })
})

describe('Guardians tab', () => {
  it('names the owner and guardians with their roles and offers the owner its actions', async () => {
    renderWithQueries(<GuardiansTab agent={agent} />)
    expect(await screen.findByText('piotr@example.com · Guardian')).toBeInTheDocument()
    expect(screen.getByText('me@example.com · Owner')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hand over' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument()
  })

  it('lets a guardian step down but not hand the Agent over', async () => {
    useAuthStore.setState({ userId: 'piotr' })
    api.getAgentGuardianship.mockResolvedValue(guardianship({ viewerRole: 'guardian' }))
    renderWithQueries(<GuardiansTab agent={{ ...agent, viewerRole: 'guardian' }} />)
    expect(await screen.findByRole('button', { name: 'Step down' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Hand over' })).not.toBeInTheDocument()
  })

  it('warns about revoked accesses before removing a guardian and reports a failure', async () => {
    api.previewRemoveGuardian.mockResolvedValue({
      revokedGrantCount: 3, revokedGrants: [{ grantId: 'g1', vaultId: 'v-board', entryId: 'e-bank' }], foreignVaultCount: 2,
    })
    api.removeGuardian.mockRejectedValue(new Error('offline'))
    renderWithQueries(<GuardiansTab agent={agent} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }))
    const dialog = await screen.findByRole('dialog', { name: 'Remove guardian' })
    // The count covers every Vault; only Entries in the caller's own Vaults are named.
    expect(await within(dialog).findByText('Accesses to revoke: 3')).toBeInTheDocument()
    expect(within(dialog).getByText(/The Agent will lose access to: Bank firmowy\. The Agent will lose access to 2 Vaults you can't access\./)).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(api.removeGuardian).toHaveBeenCalledWith('agent-1', 'piotr'))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(screen.getByRole('dialog', { name: 'Remove guardian' })).toBeInTheDocument()
  })
})

describe('Adding guardians', () => {
  it('keeps a selection across searches and adds everyone chosen', async () => {
    const user = userEvent.setup()
    api.addGuardians.mockResolvedValue(undefined)
    renderWithQueries(<GuardiansActions agent={agent} initiallyAdding />)
    const dialog = await screen.findByRole('dialog', { name: 'Add guardian' })
    // People without an Agents permission cannot look after an Agent.
    expect(within(dialog).queryByRole('checkbox', { name: 'Ewa HR' })).not.toBeInTheDocument()
    await user.click(await within(dialog).findByRole('checkbox', { name: 'Ania Kowalska' }))
    await user.type(within(dialog).getByPlaceholderText('Search people'), 'ola')
    await user.click(within(dialog).getByRole('checkbox', { name: 'Ola Wiśniewska' }))
    await user.clear(within(dialog).getByPlaceholderText('Search people'))
    expect(within(dialog).getByRole('checkbox', { name: 'Ania Kowalska' })).toBeChecked()
    await user.click(within(dialog).getByRole('button', { name: 'Add (2)' }))
    await waitFor(() => expect(api.addGuardians).toHaveBeenCalledWith('agent-1', ['ania', 'ola'], []))
  })
})

describe('Visible Vaults', () => {
  it('hides a Vault at once when nothing is revoked', async () => {
    api.previewHideVault.mockResolvedValue({ revokedGrantCount: 0, revokedGrants: [], foreignVaultCount: 0 })
    api.hideVault.mockResolvedValue({ visible: false, revokedGrantCount: 0, rotationRequired: true })
    renderWithQueries(<AgentVaultsTab agent={agent} />)
    expect(await screen.findByText('1 entry · Also shown by Piotr Nowak')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Hide Vault: Zarząd' }))
    await waitFor(() => expect(api.hideVault).toHaveBeenCalledWith('agent-1', 'v-board'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('asks first when hiding revokes access', async () => {
    api.previewHideVault.mockResolvedValue({ revokedGrantCount: 1, revokedGrants: [{ grantId: 'g1', vaultId: 'v-board', entryId: 'e-bank' }], foreignVaultCount: 0 })
    api.hideVault.mockResolvedValue({ visible: false, revokedGrantCount: 1, rotationRequired: true })
    renderWithQueries(<AgentVaultsTab agent={agent} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Hide Vault: Zarząd' }))
    const dialog = await screen.findByRole('dialog', { name: 'Hide Vault' })
    expect(within(dialog).getByText('The Agent will lose access to: Bank firmowy.')).toBeInTheDocument()
    expect(api.hideVault).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hide Vault' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Accesses revoked: 1', { description: 'Key rotation recommended: Zarząd' }))
  })
})

describe('Removing a member', () => {
  it('decides only for active Agents and sends the chosen owners', async () => {
    useAuthStore.setState({ permissions: PERMISSION_AGENT_MANAGE })
    api.getAgents.mockResolvedValue([])
    api.preflight.mockResolvedValue({
      vaultCount: 3, deletedVaultCount: 1,
      ownedAgents: [{ agentId: 'a1', name: 'Deploy Bot', status: 'active', revokedGrantCount: 2 }, { agentId: 'a2', name: 'Old Bot', status: 'deactivated' }],
      revokedGrantCount: 4, revokedGrants: [{ grantId: 'g1', vaultId: 'v-board', entryId: 'e-bank' }], foreignVaultCount: 0,
    })
    const onConfirm = vi.fn()
    renderWithQueries(<RemoveMemberDialog memberId="piotr" name="Piotr Nowak" isPending={false} onConfirm={onConfirm} onCancel={vi.fn()} />)
    expect(await screen.findByText('Owner of 1 Agent')).toBeInTheDocument()
    expect(screen.queryByText('Old Bot')).not.toBeInTheDocument()
    expect(screen.getByText('Vaults only this person can access')).toBeInTheDocument()
    expect(screen.getByText('4')).toBeInTheDocument()
    fireEvent.change(await screen.findByRole('combobox', { name: 'What happens to Deploy Bot' }), { target: { value: 'ania' } })
    await waitFor(() => expect(api.preflight).toHaveBeenLastCalledWith('piotr', [{ agentId: 'a1', newOwnerId: 'ania' }], expect.anything()))
    fireEvent.click(screen.getByRole('button', { name: 'Remove from organization' }))
    expect(onConfirm).toHaveBeenCalledWith([{ agentId: 'a1', newOwnerId: 'ania' }])
  })
})

describe('A member\'s Agents', () => {
  it('lists the Agents the member owns or looks after and filters them by status', async () => {
    useAuthStore.setState({ permissions: PERMISSION_AGENT_MANAGE })
    api.getAgents.mockResolvedValue([
      { ...agent, agentId: 'a1', name: 'Deploy Bot', ownerId: 'piotr', guardians: [] },
      { ...agent, agentId: 'a2', name: 'Cleanup Bot', status: 'deactivated', ownerId: 'me', guardians: [{ userId: 'piotr', displayName: 'Piotr' }] },
      { ...agent, agentId: 'a3', name: 'Other Bot', ownerId: 'me', guardians: [] },
    ])
    const user = userEvent.setup()
    renderWithQueries(<MemberAgentsTab memberId="piotr" />)
    expect(await screen.findByText('Deploy Bot')).toBeInTheDocument()
    expect(screen.getByText('Guardian')).toBeInTheDocument()
    expect(screen.queryByText('Other Bot')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Status' }))
    await user.click(screen.getByRole('option', { name: 'Deactivated' }))
    expect(screen.queryByText('Deploy Bot')).not.toBeInTheDocument()
    expect(screen.getByText('Cleanup Bot')).toBeInTheDocument()
  })
})
