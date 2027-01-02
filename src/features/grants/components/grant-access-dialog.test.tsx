import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mutateMock = vi.fn()
let isPending = false
vi.mock('../use-create-grant', () => ({
  useCreateGrant: () => ({
    mutate: mutateMock,
    get isPending() {
      return isPending
    },
  }),
}))

const mcpMutate = vi.hoisted(() => vi.fn())
vi.mock('../use-mcp-grants', () => ({ useCreateMcpGrant: () => ({ mutate: mcpMutate, isPending: false }) }))
vi.mock('./mcp-server-scope-fields', () => ({ McpServerScopeFields: ({ entryId }: { entryId: string }) => <p>tools of {entryId}</p> }))

const getAgent = vi.hoisted(() => vi.fn())
vi.mock('../../agents', () => ({
  AGENT_STATUS_ACTIVE: 'active',
  getAgent,
  useAgents: () => ({
    data: [
      { agentId: 'a1', name: 'Deploy Bot', status: 'active' },
      { agentId: 'a2', name: 'Covered Bot', status: 'active' },
      { agentId: 'a3', name: 'Pending Bot', status: 'pending' },
      { agentId: 'a4', name: 'Unguarded Bot', status: 'active' },
    ],
  }),
  // a4 does not see this Vault, so nobody may grant it access here.
  useVaultAgentVisibility: () => ({
    data: ['a1', 'a2', 'a3'].map((agentId) => ({ agentId, visible: true, shownByMe: true, shownBy: [] })),
  }),
  useGuardianship: () => ({ data: { myVaults: ['v1', 'v2'].map((vaultId) => ({ vaultId, visible: true, shownByMe: true, shownBy: [] })) } }),
}))

// Active grant covering agent a2 in this vault.
vi.mock('../use-org-grants', () => ({
  useOrgGrants: () => ({
    data: { items: [{ id: 'g', vaultId: 'v1', agentId: 'a2', status: 'active', type: 'full' }] },
  }),
}))

const scriptCrypto = vi.hoisted(() => ({
  getEntry: vi.fn(),
  getVault: vi.fn(),
  openVaultKey: vi.fn(async () => new Uint8Array(32)),
  openSecret: vi.fn(),
  wipe: vi.fn(),
}))
vi.mock('../../vaults/api/vault-api', () => ({ getVaults: vi.fn(), getCanonicalEntry: scriptCrypto.getEntry }))
vi.mock('../../vaults/sync/member-sync-api', () => ({ getEncryptedVault: scriptCrypto.getVault }))
vi.mock('../../../shared/crypto/vault-protocol', () => ({ openMemberVaultKey: scriptCrypto.openVaultKey }))
vi.mock('../../../shared/crypto/entry-protocol', () => ({ openMemberSecret: scriptCrypto.openSecret }))
vi.mock('@palladin/crypto', async (importOriginal) => ({
  ...await importOriginal<typeof import('@palladin/crypto')>(),
  wipe: scriptCrypto.wipe,
}))
const localSearch = vi.hoisted(() => ({ entries: [] as Array<{
  id: string; vaultId: string; vaultName: string; label: string; type: number; username?: string
}> }))
vi.mock('../use-local-entry-search', () => ({ useLocalEntrySearch: () => localSearch.entries }))

const toastError = vi.hoisted(() => vi.fn())
const toastSuccess = vi.hoisted(() => vi.fn())
vi.mock('sonner', () => ({ toast: { error: toastError, success: toastSuccess } }))

import { GrantAccessDialog } from './grant-access-dialog'
import { useAuthStore } from '../../auth'
import { useMemberSyncStore } from '../../../shared/stores/member-sync-store'

describe('GrantAccessDialog (agent-for-vault)', () => {
  beforeEach(() => {
    mutateMock.mockReset()
    getAgent.mockReset()
    toastError.mockReset()
    toastSuccess.mockReset()
    isPending = false
    useAuthStore.setState({ memberKeyVersion: 1, privateKey: new Uint8Array(32).fill(3), permissions: 8 | 32 })
    scriptCrypto.getEntry.mockReset()
    scriptCrypto.getVault.mockReset()
    scriptCrypto.openSecret.mockReset()
    localSearch.entries = []
    useMemberSyncStore.setState({
      status: 'ready',
      vaults: new Map([['v1', {
        vaultId: 'v1', status: 'ready', entries: new Map(), failureKind: null,
        metadata: { name: 'Production Vault' },
        structure: { entryCount: 3 }, appliedThroughSequence: '0',
      } as never]]),
    })
  })

  function renderDialog() {
    render(
      <GrantAccessDialog mode={{ kind: 'agent-for-vault', vaultId: 'v1' }} onClose={vi.fn()} />,
    )
  }

  it('renders the title, agent picker, and access-type dropdown', () => {
    renderDialog()
    expect(screen.getByText('Grant Access')).toBeInTheDocument()
    const entryCount = screen.getByText('3')
    const vaultName = screen.getByText('“Production Vault”')
    expect(entryCount.tagName).toBe('STRONG')
    expect(vaultName.tagName).toBe('STRONG')
    expect(entryCount.parentElement).toHaveClass('text-meta')
    expect(entryCount.parentElement).toHaveTextContent(
      /access to all 3 current entries in vault “Production Vault”/i,
    )
    expect(screen.getByRole('combobox', { name: 'Agent' })).toBeInTheDocument()
    expect(screen.getByLabelText(/Access type/i)).toBeInTheDocument()
  })

  it('excludes agents already covered by an active grant, and pending agents', async () => {
    const user = userEvent.setup()
    renderDialog()
    await user.click(screen.getByRole('combobox', { name: 'Agent' }))
    expect(screen.getByText('Deploy Bot')).toBeInTheDocument()
    expect(screen.queryByText('Covered Bot')).not.toBeInTheDocument() // active grant
    expect(screen.queryByText('Pending Bot')).not.toBeInTheDocument() // not active
    expect(screen.queryByText('Unguarded Bot')).not.toBeInTheDocument() // does not see the Vault
  })

  it('happy path: resolves the authoritative FULL recipient before wrapping the Vault key', async () => {
    getAgent.mockResolvedValue({
      agentId: 'a1',
      publicKey: 'PUBKEY',
      recipientKeyVersion: 4,
      accessEpoch: 7,
    })
    const user = userEvent.setup()
    renderDialog()

    await user.click(screen.getByRole('combobox', { name: 'Agent' }))
    await user.click(screen.getByText('Deploy Bot'))
    expect(screen.getByRole('alert')).toHaveTextContent(
      /cryptographic access to every current and future entry/i,
    )
    expect(screen.getByRole('button', { name: /^grant access$/i })).toBeEnabled()
    // Default policy = Time Limited, pre-filled ~1 day ahead — already a valid future expiry.
    await user.click(screen.getByRole('button', { name: /^grant access$/i }))

    await waitFor(() => expect(mutateMock).toHaveBeenCalled())
    const input = mutateMock.mock.calls[0][0]
    expect(input.agentId).toBe('a1')
    expect(input.agentPublicKey).toBe('PUBKEY')
    expect(input.recipientAgentKeyVersion).toBe(4)
    expect(input.agentAccessEpoch).toBe(7)
    expect(input.type).toBe('full')
    expect(input.policy).toHaveProperty('expiresAt')
    expect(getAgent).toHaveBeenCalledWith('a1')
  })

  it.each(['creditCard', 'bankAccount'])('keeps the selected methods for a vault containing a %s', async (entryType) => {
    useMemberSyncStore.setState({
      vaults: new Map([['v1', {
        vaultId: 'v1', status: 'ready', failureKind: null, metadata: null, structure: {},
        appliedThroughSequence: '0', entries: new Map([['card', {
          state: 'active', corrupt: false, payload: { entryType },
        }]]),
      } as never]]),
    })
    getAgent.mockResolvedValue({ agentId: 'a1', publicKey: 'PUBKEY' })
    const user = userEvent.setup()
    renderDialog()

    await user.click(screen.getByRole('combobox', { name: 'Agent' }))
    await user.click(screen.getByText('Deploy Bot'))
    await user.click(screen.getByRole('button', { name: /^grant access$/i }))

    await waitFor(() => expect(mutateMock).toHaveBeenCalled())
    expect(mutateMock.mock.calls[0][0].methods).toEqual(['exec', 'inject'])
  })

  it('keeps method selection editable for a vault containing a script', async () => {
    useMemberSyncStore.setState({
      vaults: new Map([['v1', {
        vaultId: 'v1', status: 'ready', failureKind: null, metadata: null, structure: {},
        appliedThroughSequence: '0', entries: new Map([['script', {
          state: 'active', corrupt: false, payload: { entryType: 'script' },
        }]]),
      } as never]]),
    })
    getAgent.mockResolvedValue({ agentId: 'a1', publicKey: 'PUBKEY' })
    const user = userEvent.setup()
    renderDialog()

    await user.click(screen.getByRole('combobox', { name: 'Agent' }))
    await user.click(screen.getByText('Deploy Bot'))
    expect(screen.getByRole('combobox', { name: /^delivery$/i })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: /^grant access$/i }))

    await waitFor(() => expect(mutateMock).toHaveBeenCalled())
    expect(mutateMock.mock.calls[0][0].methods).toEqual(['exec', 'inject'])
  })

  it('does not enumerate or require Entry projections for a FULL grant', async () => {
    useMemberSyncStore.setState({
      vaults: new Map([['v1', {
        vaultId: 'v1', status: 'idle', failureKind: null, metadata: null, structure: {},
        appliedThroughSequence: '0', entries: new Map([['pending', {
          state: 'active', corrupt: false, payload: null,
        }]]),
      } as never]]),
    })
    const user = userEvent.setup()
    renderDialog()

    await user.click(screen.getByRole('combobox', { name: 'Agent' }))
    await user.click(screen.getByText('Deploy Bot'))

    expect(screen.getByText(/access to all current and future entries in this vault/i)).toBeInTheDocument()
    expect(screen.queryByText(/access to a credential/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^grant access$/i })).toBeEnabled()
  })

  it('does not offer a granular grant until its requested Entry projection exists', async () => {
    const user = userEvent.setup()
    render(
      <GrantAccessDialog
        mode={{ kind: 'agent-for-entry', vaultId: 'v1', entryId: 'missing' }}
        onClose={vi.fn()}
      />,
    )

    await user.click(screen.getByRole('combobox', { name: 'Agent' }))
    expect(screen.queryByText('Deploy Bot')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^grant access$/i }))
    expect(screen.getByText(/choose who or what to grant/i)).toBeInTheDocument()
    expect(mutateMock).not.toHaveBeenCalled()
  })

  it.each(['creditCard', 'bankAccount', 'mcp', 'unsupported'])('does not offer agents for a direct %s grant', async (entryType) => {
    useMemberSyncStore.setState({
      vaults: new Map([['v1', {
        vaultId: 'v1', status: 'ready', failureKind: null, metadata: null, structure: {},
        appliedThroughSequence: '0', entries: new Map([['card', {
          state: 'active', corrupt: false, payload: { entryType },
        }]]),
      } as never]]),
    })
    const user = userEvent.setup()
    render(<GrantAccessDialog
      mode={{ kind: 'agent-for-entry', vaultId: 'v1', entryId: 'card' }}
      onClose={vi.fn()}
    />)

    await user.click(screen.getByRole('combobox', { name: 'Agent' }))
    expect(screen.queryByText('Deploy Bot')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^grant access$/i })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: /^grant access$/i }))
    expect(mutateMock).not.toHaveBeenCalled()
  })

  it('excludes credit cards, bank accounts and unsupported types from cross-vault targets, offers passkeys, and grants an MCP server its tools', async () => {
    localSearch.entries = [
      { id: 'card', vaultId: 'v2', vaultName: 'Vault', label: 'Company card', type: 3 },
      { id: 'bank', vaultId: 'v2', vaultName: 'Vault', label: 'Deploy account', type: 7 },
      { id: 'future', vaultId: 'v2', vaultName: 'Vault', label: 'Deploy future', type: -1 },
      { id: 'passkey', vaultId: 'v2', vaultName: 'Vault', label: 'Deploy passkey', type: 4 },
      { id: 'mcp', vaultId: 'v2', vaultName: 'Vault', label: 'Deploy server', type: 5 },
      { id: 'credential', vaultId: 'v2', vaultName: 'Vault', label: 'Deploy login', type: 1 },
    ]
    const user = userEvent.setup()
    render(<GrantAccessDialog mode={{ kind: 'target-for-agent', agentId: 'a1' }} onClose={vi.fn()} />)

    await user.click(screen.getByRole('tab', { name: /^entry access$/i }))
    await user.type(screen.getByRole('combobox', { name: 'Entry' }), 'de')
    expect(screen.getByText('Deploy login')).toBeInTheDocument()
    expect(screen.queryByText('Company card')).not.toBeInTheDocument()
    expect(screen.queryByText('Deploy account')).not.toBeInTheDocument()
    expect(screen.queryByText('Deploy future')).not.toBeInTheDocument()
    expect(screen.getByText('Deploy passkey')).toBeInTheDocument()
    act(() => useMemberSyncStore.setState({ vaults: new Map([['v2', { entries: new Map([['mcp', { state: 'active', corrupt: false, payload: { entryType: 'mcp' } }]]), structure: {}, status: 'ready' }]]) as never }))
    await user.click(screen.getByText('Deploy server'))
    expect(screen.getByText('tools of mcp')).toBeInTheDocument()
    expect(screen.queryByText('Allowed methods')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /grant access/i }))
    expect(mcpMutate).toHaveBeenCalledWith(expect.objectContaining({ vaultId: 'v2', entryId: 'mcp', agentId: 'a1', scope: { kind: 'readOnly' } }), expect.anything())
    expect(mutateMock).not.toHaveBeenCalled()
  })

  it('lists Vaults by their decrypted names and filters them while typing', async () => {
    const vault = (vaultId: string, name: string) => [vaultId, {
      vaultId, status: 'ready', entries: new Map(), failureKind: null, metadata: { name }, structure: { entryCount: 0 },
    }] as const
    useMemberSyncStore.setState({ vaults: new Map([vault('v1', 'Production Vault'), vault('v2', 'Staging Vault'), vault('v3', 'Hidden Vault')]) as never })
    const user = userEvent.setup()
    render(<GrantAccessDialog mode={{ kind: 'target-for-agent', agentId: 'a1' }} onClose={vi.fn()} />)

    expect(screen.queryByText(/give an agent access/i)).not.toBeInTheDocument()
    await user.click(screen.getByRole('combobox', { name: 'Vault' }))
    expect(screen.getByText('Staging Vault')).toBeInTheDocument()
    expect(screen.queryByText('Production Vault')).not.toBeInTheDocument() // already granted
    expect(screen.queryByText('Hidden Vault')).not.toBeInTheDocument() // not visible to the Agent
    await user.type(screen.getByRole('combobox', { name: 'Vault' }), 'stag')
    expect(screen.getByText('Staging Vault')).toBeInTheDocument()
    await user.type(screen.getByRole('combobox', { name: 'Vault' }), 'x')
    expect(screen.queryByText('Staging Vault')).not.toBeInTheDocument()
  })

  it('shows the account name next to the Vault for each Entry', async () => {
    localSearch.entries = [
      { id: 'one', vaultId: 'v2', vaultName: 'Vault', label: 'GitHub', type: 1, username: 'ops@example.com' },
      { id: 'two', vaultId: 'v2', vaultName: 'Vault', label: 'GitHub', type: 1 },
    ]
    const user = userEvent.setup()
    render(<GrantAccessDialog mode={{ kind: 'target-for-agent', agentId: 'a1' }} onClose={vi.fn()} />)
    await user.click(screen.getByRole('tab', { name: /^entry access$/i }))
    await user.type(screen.getByRole('combobox', { name: 'Entry' }), 'gi')
    expect(screen.getByText('ops@example.com · Vault')).toBeInTheDocument()
    expect(screen.getByText('Vault')).toBeInTheDocument()
  })

  it('does not offer an MCP server to a member who cannot open it', async () => {
    useAuthStore.setState({ permissions: 32 })
    localSearch.entries = [
      { id: 'mcp', vaultId: 'v2', vaultName: 'Vault', label: 'Deploy server', type: 5 },
      { id: 'credential', vaultId: 'v2', vaultName: 'Vault', label: 'Deploy login', type: 1 },
    ]
    const user = userEvent.setup()
    render(<GrantAccessDialog mode={{ kind: 'target-for-agent', agentId: 'a1' }} onClose={vi.fn()} />)
    await user.click(screen.getByRole('tab', { name: /^entry access$/i }))
    await user.type(screen.getByRole('combobox', { name: 'Entry' }), 'de')
    expect(screen.getByText('Deploy login')).toBeInTheDocument()
    expect(screen.queryByText('Deploy server')).not.toBeInTheDocument()
  })

  it('summarizes a direct Script grant and fixes it to one Exec authorization', async () => {
    useMemberSyncStore.setState({
      vaults: new Map([['v1', {
        vaultId: 'v1', status: 'ready', failureKind: null, metadata: null, structure: {},
        appliedThroughSequence: '0', entries: new Map([['script', {
          state: 'active', corrupt: false, payload: { entryType: 'script' },
        }]]),
      } as never]]),
    })
    scriptCrypto.getVault.mockResolvedValue({ memberVaultKey: {} })
    scriptCrypto.getEntry.mockResolvedValue({
      organizationId: '11111111-1111-4111-8111-111111111111', currentRevision: '1',
      entryKey: {}, memberSecret: {},
    })
    scriptCrypto.openSecret.mockResolvedValue({
      entryType: 'script',
      content: {
        refs: [{
          env: 'TOKEN',
          vaultId: 'v1',
          entryId: '33333333-3333-4333-8333-333333333333',
          fieldId: 'credential.password',
        }],
        execution: {
          contractVersion: 1,
          description: 'Returns deployment status',
          parameters: [{ name: 'ENV', description: 'Environment', type: 'string', required: true }],
          returnResultToAgent: true,
        },
      },
    })
    getAgent.mockResolvedValue({
      agentId: 'a1', publicKey: 'PUBKEY', recipientKeyVersion: 4, accessEpoch: 7,
    })
    const user = userEvent.setup()
    render(<GrantAccessDialog
      mode={{ kind: 'agent-for-entry', vaultId: 'v1', entryId: 'script' }}
      onClose={vi.fn()}
    />)

    await user.click(screen.getByRole('combobox', { name: 'Agent' }))
    await user.click(screen.getByText('Deploy Bot'))
    expect(await screen.findByText('Returns deployment status')).toBeInTheDocument()
    expect(screen.getByText(/agent may receive stdout as result/i)).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: /^delivery$/i })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^grant access$/i })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: /^grant access$/i }))

    await waitFor(() => expect(mutateMock).toHaveBeenCalled())
    expect(mutateMock.mock.calls[0][0]).toMatchObject({
      type: 'scriptExecution',
      entryId: 'script',
      reviewedScriptRevision: '1',
      methods: ['exec'],
    })
  })

  it('blocks submit when no subject is chosen', async () => {
    const user = userEvent.setup()
    renderDialog()
    await user.click(screen.getByRole('button', { name: /^grant access$/i }))
    expect(screen.getByText(/choose who or what to grant/i)).toBeInTheDocument()
    expect(mutateMock).not.toHaveBeenCalled()
  })
})
