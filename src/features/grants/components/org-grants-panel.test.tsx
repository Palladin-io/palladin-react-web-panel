import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PERMISSION_AGENT_OWN, PERMISSION_GRANT_MANAGE } from '../../../shared/lib/permissions'
import { useMemberSyncStore } from '../../vaults/sync/member-sync-store'
import { useLocatedOrgGrant, useOrgGrants } from '../use-org-grants'
import { formatGrantDate } from './grant-format'
import { OrgGrantsPanel } from './org-grants-panel'

const authState = vi.hoisted(() => ({ permissions: 0 }))
const getAgent = vi.hoisted(() => vi.fn())
const createGrantMutation = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false }))

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, params }: { children: React.ReactNode; to: string; params?: { agentId?: string } }) =>
    <span data-to={to.replace('$agentId', params?.agentId ?? '')}>{children}</span>,
}))
vi.mock('../../auth', () => ({
  useAuthStore: (selector: (state: { permissions: number }) => unknown) => selector(authState),
}))
vi.mock('../../agents', () => ({ getAgent }))
vi.mock('../use-org-grants', () => ({ useOrgGrants: vi.fn(), useLocatedOrgGrant: vi.fn(() => ({ data: undefined })) }))
vi.mock('../use-grant-reasons', () => ({
  useGrantReasons: () => new Map([
    ['["grant-1","vault-1","entry-1","agent-1"]', 'Deploy the release'],
  ]),
}))
vi.mock('../use-mcp-grant-scopes', () => ({ useMcpGrantScopes: () => new Map() }))
vi.mock('../use-create-grant', () => ({ useCreateGrant: () => createGrantMutation }))
vi.mock('../use-revoke-org-grant', () => ({
  useRevokeOrgGrant: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock('../../agents/components/agent-avatar', () => ({ AgentAvatar: () => <span /> }))
const mockOrgGrants = vi.mocked(useOrgGrants)
const expiredGrant = {
  id: 'grant-1',
  vaultId: 'vault-1',
  vaultName: 'Production',
  agentId: 'agent-1',
  agentName: 'Deploy Agent',
  agentPublicKey: 'public-key',
  type: 'granular' as const,
  status: 'expired' as const,
  entryId: 'entry-1',
  entryLabel: 'Deploy token',
  entryScopes: [{ entryId: 'entry-1', fieldIds: ['key.value'], fieldSelectionMode: 'selected', selectedFieldIds: ['key.value'] }],
  reason: null,
  expiresAt: '2026-07-01T00:00:00Z',
  queryLimit: null,
  queryCount: 0,
  expirySource: 'time',
  createdAt: '2026-06-01T00:00:00Z',
  createdByName: 'Alice',
  revokedByName: null,
  deniedByName: null,
  revokeReason: null,
  denyReason: null,
  lastAccessedAt: null,
  lastAccessIp: null,
  lastAccessHostname: null,
  canRevoke: false,
  canGrantAgain: true,
  activeCoveringGrantIds: [],
}

describe('OrgGrantsPanel footer actions', () => {
  beforeEach(() => {
    authState.permissions = PERMISSION_GRANT_MANAGE
    getAgent.mockReset()
    createGrantMutation.mutate.mockReset()
    useMemberSyncStore.setState({
      status: 'ready',
      vaults: new Map([['vault-1', {
        vaultId: 'vault-1',
        metadata: { name: 'Personal' },
        structure: {},
        entries: new Map(),
        appliedThroughSequence: '0',
        status: 'ready',
        failureKind: null,
      } as never]]),
    })
    mockOrgGrants.mockReturnValue({
      data: { items: [expiredGrant], nextCursor: null },
      isPending: false,
      isError: false,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useOrgGrants>)
  })

  it('lists an Agent\'s accesses for its owner or guardian without GrantManage, but no other scope', () => {
    authState.permissions = PERMISSION_AGENT_OWN
    mockOrgGrants.mockReturnValue({
      data: { items: [expiredGrant], nextCursor: null }, isPending: false, isError: false, refetch: vi.fn(),
    } as unknown as ReturnType<typeof useOrgGrants>)
    const { unmount } = render(<OrgGrantsPanel agentId="agent-1" />)
    expect(mockOrgGrants).toHaveBeenCalledWith({ agentId: 'agent-1' }, true)
    expect(screen.getByText('Deploy token')).toBeInTheDocument()
    unmount()

    render(<OrgGrantsPanel vaultId="vault-1" />)
    expect(mockOrgGrants).toHaveBeenCalledWith({ vaultId: 'vault-1' }, false)
  })

  it('opens the Agent from its name and shows no grant ID', () => {
    const { container } = render(<OrgGrantsPanel bare />)
    expect(screen.getByText('Deploy Agent')).toHaveAttribute('data-to', '/agents/agent-1')
    expect(container.innerHTML).not.toContain('grant-1')
  })

  it('selects and scrolls to the grant opened from an Inbox deep link', () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    const covering = { ...expiredGrant, id: 'grant-2', status: 'active' as const, canRevoke: true, canGrantAgain: false }
    mockOrgGrants.mockReturnValue({
      data: { items: [expiredGrant, covering], nextCursor: null },
      isPending: false,
      isError: false,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useOrgGrants>)
    const { container } = render(<OrgGrantsPanel vaultId="vault-1" highlightGrantId="grant-2" />)
    const selected = container.querySelectorAll('[aria-current="true"]')
    expect(selected).toHaveLength(1)
    expect(selected[0]).toHaveTextContent('Revoke')
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
  })

  it('selects a deep-linked grant that is beyond the first loaded page', () => {
    Element.prototype.scrollIntoView = vi.fn()
    const older = { ...expiredGrant, id: 'grant-older', entryLabel: 'Archived token' }
    vi.mocked(useLocatedOrgGrant).mockReturnValueOnce({ data: older } as unknown as ReturnType<typeof useLocatedOrgGrant>)
    const { container } = render(<OrgGrantsPanel vaultId="vault-1" highlightGrantId="grant-older" />)
    expect(useLocatedOrgGrant).toHaveBeenCalledWith({ vaultId: 'vault-1' }, 'grant-older', expect.anything(), true)
    expect(container.querySelector('[aria-current="true"]')).toHaveTextContent('Archived token')
  })

  it('shows the creation date in the details rather than repeating access status', () => {
    render(<OrgGrantsPanel vaultId="vault-1" />)
    const row = screen.getByText('Created').parentElement!
    expect(row.querySelector('time')).toHaveAttribute('dateTime', expiredGrant.createdAt)
    expect(screen.queryByText('Access', { exact: true })).not.toBeInTheDocument()
  })

  it('shows relative creation time with the exact date on hover and keyboard focus', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-06-01T02:00:00Z'))
    try {
      const user = userEvent.setup()
      render(<OrgGrantsPanel vaultId="vault-1" />)
      const time = within(screen.getByText('Created').parentElement!).getByText('2h ago')
      await user.hover(time)
      expect(await screen.findByRole('tooltip')).toHaveTextContent(formatGrantDate(expiredGrant.createdAt))
      await user.unhover(time)
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
      time.focus()
      expect(await screen.findByRole('tooltip')).toHaveTextContent(formatGrantDate(expiredGrant.createdAt))
    } finally {
      now.mockRestore()
    }
  })

  it('keeps an active MCP grant at four detail rows and shows its expiry on the status chip', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-06-30T00:30:00Z'))
    try {
      mockOrgGrants.mockReturnValue({
        data: { items: [{
          ...expiredGrant, type: 'mcpAccess', status: 'active', mcpScopeKind: 'readOnly', canRevoke: true, canGrantAgain: false,
        }], nextCursor: null },
        isPending: false, isError: false, refetch: vi.fn(),
      } as unknown as ReturnType<typeof useOrgGrants>)
      const user = userEvent.setup()
      render(<OrgGrantsPanel vaultId="vault-1" />)
      expect(screen.getByText('Read only')).toBeInTheDocument()
      expect(screen.queryByText('Access', { exact: true })).not.toBeInTheDocument()
      expect(screen.queryByText('Expires in 23h')).not.toBeInTheDocument()

      const expiry = `Expires in 23h · ${formatGrantDate(expiredGrant.expiresAt)}`
      const chip = screen.getByText('Active')
      expect(chip).toHaveAccessibleDescription(expiry)
      await user.hover(chip)
      expect(await screen.findByRole('tooltip')).toHaveTextContent(expiry)
      await user.unhover(chip)
      expect(chip).toHaveAttribute('tabindex', '0')
      chip.focus()
      expect(await screen.findByRole('tooltip')).toHaveTextContent(expiry)
    } finally {
      now.mockRestore()
    }
  })

  it('keeps a future grant type visible without offering an unsupported regrant flow', () => {
    mockOrgGrants.mockReturnValue({
      data: { items: [{ ...expiredGrant, type: 'future' }], nextCursor: null },
      isPending: false, isError: false, refetch: vi.fn(),
    } as unknown as ReturnType<typeof useOrgGrants>)
    render(<OrgGrantsPanel vaultId="vault-1" />)
    expect(screen.getByText('Deploy token')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Grant again' })).toBeDisabled()
  })

  it.each(['passkey', 'creditCard'])('offers no regrant of a %s', (entryType) => {
    useMemberSyncStore.setState({ vaults: new Map([[expiredGrant.vaultId, { entries: new Map([[expiredGrant.entryId, {
      corrupt: false, payload: { memberLabel: 'GitHub passkey', entryType } }]]) }]]) as never })
    try {
      render(<OrgGrantsPanel vaultId="vault-1" />)
      expect(screen.getByText('Deploy token')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Grant again' })).not.toBeInTheDocument()
    } finally {
      useMemberSyncStore.getState().clear()
    }
  })

  it('offers regrant on protocol 2 Vault tabs', () => {
    render(<OrgGrantsPanel vaultId="vault-1" />)

    expect(screen.getAllByText('Expired')).not.toHaveLength(0)
    expect(screen.getByText('Deploy token')).toBeInTheDocument()
    expect(screen.getByText('Deploy the release')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Grant again' })).toBeInTheDocument()
  })

  it('uses the Agent current recipient key for a granular regrant', async () => {
    getAgent.mockResolvedValue({
      publicKey: 'current-public-key', recipientKeyVersion: 7, accessEpoch: 3,
    })
    const user = userEvent.setup()
    render(<OrgGrantsPanel vaultId="vault-1" />)

    await user.click(screen.getByRole('button', { name: 'Grant again' }))
    await user.click(within(screen.getByRole('dialog', { name: 'Grant again' }))
      .getByRole('button', { name: 'Grant access' }))

    await waitFor(() => expect(createGrantMutation.mutate).toHaveBeenCalledTimes(1))
    expect(getAgent).toHaveBeenCalledWith('agent-1')
    expect(createGrantMutation.mutate.mock.calls[0][0]).not.toHaveProperty('fieldSelection')
    expect(createGrantMutation.mutate.mock.calls[0][0]).toEqual(expect.objectContaining({
      agentPublicKey: 'current-public-key',
      recipientAgentKeyVersion: 7,
      agentAccessEpoch: 3,
    }))
  })

  it('keeps the dialog locked while resolving the current Agent key', async () => {
    let resolveAgent!: (agent: {
      publicKey: string
      recipientKeyVersion: number
      accessEpoch: number
    }) => void
    getAgent.mockReturnValue(new Promise((resolve) => { resolveAgent = resolve }))
    const user = userEvent.setup()
    render(<OrgGrantsPanel vaultId="vault-1" />)

    await user.click(screen.getByRole('button', { name: 'Grant again' }))
    const dialog = screen.getByRole('dialog', { name: 'Grant again' })
    await user.click(within(dialog).getByRole('button', { name: 'Grant access' }))

    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled())
    expect(within(dialog).queryByRole('button', { name: 'Close' })).not.toBeInTheDocument()

    resolveAgent({ publicKey: 'current-public-key', recipientKeyVersion: 7, accessEpoch: 3 })
    await waitFor(() => expect(createGrantMutation.mutate).toHaveBeenCalledTimes(1))
  })

  it('names the entire Vault scope when confirming a FULL regrant', async () => {
    mockOrgGrants.mockReturnValue({
      data: {
        items: [{ ...expiredGrant, type: 'full', entryId: null, entryLabel: null }],
        nextCursor: null,
      },
      isPending: false,
      isError: false,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useOrgGrants>)
    const user = userEvent.setup()
    render(<OrgGrantsPanel vaultId="vault-1" />)

    await user.click(screen.getByRole('button', { name: 'Grant again' }))

    const dialog = within(screen.getByRole('dialog', { name: 'Grant again' }))
    expect(dialog.getByText('Personal').closest('p')).toHaveTextContent(
      'access to the entire vault Personal',
    )
    expect(dialog.queryByText('this entry')).not.toBeInTheDocument()
  })

  it('uses the Agent current key context for a FULL regrant', async () => {
    getAgent.mockResolvedValue({
      publicKey: 'current-public-key', recipientKeyVersion: 7, accessEpoch: 3,
    })
    mockOrgGrants.mockReturnValue({
      data: {
        items: [{ ...expiredGrant, type: 'full', entryId: null, entryLabel: null }],
        nextCursor: null,
      },
      isPending: false,
      isError: false,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useOrgGrants>)
    const user = userEvent.setup()
    render(<OrgGrantsPanel vaultId="vault-1" />)

    await user.click(screen.getByRole('button', { name: 'Grant again' }))
    await user.click(within(screen.getByRole('dialog', { name: 'Grant again' }))
      .getByRole('button', { name: 'Grant access' }))

    await waitFor(() => expect(createGrantMutation.mutate).toHaveBeenCalledTimes(1))
    expect(getAgent).toHaveBeenCalledWith('agent-1')
    expect(createGrantMutation.mutate.mock.calls[0][0]).toEqual(expect.objectContaining({
      type: 'full',
      agentPublicKey: 'current-public-key',
      recipientAgentKeyVersion: 7,
      agentAccessEpoch: 3,
    }))
  })

  it('resolves an encrypted FULL Vault name from the unlocked member store', () => {
    mockOrgGrants.mockReturnValue({
      data: {
        items: [{
          ...expiredGrant,
          type: 'full',
          status: 'active',
          vaultName: null,
          entryId: null,
          entryLabel: null,
          canRevoke: true,
          canGrantAgain: false,
        }],
        nextCursor: null,
      },
      isPending: false,
      isError: false,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useOrgGrants>)

    render(<OrgGrantsPanel vaultId="vault-1" />)

    expect(screen.getByText('Personal')).toBeInTheDocument()
    expect(screen.queryByText('Unknown')).not.toBeInTheDocument()
  })

  it('prefers the current decrypted Vault name over a stale projection name', () => {
    mockOrgGrants.mockReturnValue({
      data: {
        items: [{
          ...expiredGrant,
          type: 'full',
          status: 'active',
          vaultName: 'Old name',
          entryId: null,
          entryLabel: null,
          canRevoke: true,
          canGrantAgain: false,
        }],
        nextCursor: null,
      },
      isPending: false,
      isError: false,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useOrgGrants>)

    render(<OrgGrantsPanel vaultId="vault-1" />)

    expect(screen.getByText('Personal')).toBeInTheDocument()
    expect(screen.queryByText('Old name')).not.toBeInTheDocument()
  })

  it('links from terminal history to the newer active grant', () => {
    mockOrgGrants.mockReturnValue({
      data: {
        items: [{
          ...expiredGrant,
          canGrantAgain: false,
          activeCoveringGrantIds: ['11111111-1111-4111-8111-111111111111'],
        }],
        nextCursor: null,
      },
      isPending: false,
      isError: false,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useOrgGrants>)

    const { container } = render(<OrgGrantsPanel vaultId="vault-1" />)
    expect(screen.getByText('Active in a newer grant')).toBeInTheDocument()
    expect(screen.getByText('Show active grant')).toBeInTheDocument()
    expect(container.querySelectorAll('[class*="bg-[var(--cv-card-footer)]"]')).toHaveLength(1)
  })

  it('links to an Agent when regrant is otherwise unavailable', () => {
    mockOrgGrants.mockReturnValue({
      data: {
        items: [{ ...expiredGrant, canGrantAgain: false }],
        nextCursor: null,
      },
      isPending: false,
      isError: false,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useOrgGrants>)

    render(<OrgGrantsPanel vaultId="vault-1" />)
    expect(screen.getByText('Grant again unavailable')).toBeInTheDocument()
    expect(screen.getByText('View agent')).toBeInTheDocument()
  })

  it('does not infer terminal guidance from an additive grant state', () => {
    mockOrgGrants.mockReturnValue({
      data: {
        items: [{ ...expiredGrant, status: 'suspending', canGrantAgain: false }],
        nextCursor: null,
      },
      isPending: false,
      isError: false,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useOrgGrants>)

    render(<OrgGrantsPanel vaultId="vault-1" />)

    expect(screen.getByText('Unknown status')).toBeInTheDocument()
    expect(screen.queryByText('Grant again unavailable')).not.toBeInTheDocument()
    expect(screen.queryByText('Active in a newer grant')).not.toBeInTheDocument()
  })
})
