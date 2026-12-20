import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render as renderBare, screen, waitFor } from '@testing-library/react'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { VaultMembersTab } from './vault-members-tab'

const memberHooks = vi.hoisted(() => ({
  useVaultMembers: vi.fn(),
  useRequestMemberRemoval: vi.fn(),
}))
const pendingRotations = vi.hoisted(() => vi.fn())
const rotationStore = vi.hoisted(() => vi.fn())
const revocationFeedback = vi.hoisted(() => ({ baseline: vi.fn(async () => new Map()), report: vi.fn() }))
const toastMocks = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn() }))
const promptRotation = vi.hoisted(() => vi.fn())

vi.mock('../use-vault-members', () => memberHooks)
vi.mock('../use-pending-rotations', () => ({ usePendingRotations: pendingRotations }))
vi.mock('../rotation/rotation-store', () => ({
  useRotationStore: (selector: (state: { steps: Record<string, string> }) => unknown) => selector({ steps: rotationStore() }),
}))
// The removal dialog (Agents, revoked accesses) has its own tests; here it only confirms.
vi.mock('../../agents', () => ({
  RemoveMemberDialog: ({ name, onConfirm }: { name: string; onConfirm: (reassignments: never[], revoked: number) => void }) => (
    <div role="dialog" aria-label={`Remove from organization: ${name}`}>
      <button type="button" onClick={() => onConfirm([], 2)}>Remove from organization</button>
    </div>
  ),
  useRevocationFeedback: () => revocationFeedback,
}))
vi.mock('../rotation/use-key-rotation', () => ({ useAccessRemovedPrompt: () => promptRotation }))
vi.mock('sonner', () => ({ toast: toastMocks }))
vi.mock('../../auth', () => ({
  useAuthStore: (selector: (state: { permissions: number }) => unknown) =>
    selector({ permissions: 10 }),
}))

const render = (ui: ReactElement) => renderBare(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>)

const activeMember = {
  memberId: '123e4567-e89b-42d3-a456-426614174000',
  memberName: 'Alice Admin',
  addedAt: '2026-07-26T09:00:00Z',
  deprovisioningStatus: 'Active' as const,
  rotationId: null,
}

function membersResult(member = activeMember) {
  return {
    data: { pages: [{ items: [member], nextAfterId: null }] },
    isPending: false,
    isError: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    isFetchNextPageError: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
  }
}

describe('VaultMembersTab', () => {
  const mutate = vi.fn()

  beforeEach(() => {
    mutate.mockReset()
    toastMocks.info.mockReset()
    toastMocks.error.mockReset()
    memberHooks.useVaultMembers.mockReturnValue(membersResult())
    memberHooks.useRequestMemberRemoval.mockReturnValue({
      mutate,
      isPending: false,
    })
    pendingRotations.mockReturnValue({ data: [] })
    promptRotation.mockReset()
    rotationStore.mockReturnValue({})
  })

  it('keeps a waiting member visible and states that access is still effective', () => {
    memberHooks.useVaultMembers.mockReturnValue(membersResult({
      ...activeMember,
      deprovisioningStatus: 'WaitingForRotation',
      rotationId: '223e4567-e89b-42d3-a456-426614174000',
    }))

    render(<VaultMembersTab vaultId="vault-1" memberCount={2} />)

    expect(screen.getByText('Alice Admin')).toBeInTheDocument()
    expect(screen.getByText('Rotation pending')).toBeInTheDocument()
    expect(screen.getByText(/Access remains effective until this Vault's rotation commits/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove' })).toBeDisabled()
  })

  it('renders the last-capable-member blocker and cannot bypass it', () => {
    memberHooks.useVaultMembers.mockReturnValue(membersResult({
      ...activeMember,
      deprovisioningStatus: 'BlockedLastMember',
    }))

    render(<VaultMembersTab vaultId="vault-1" memberCount={1} />)

    expect(screen.getByText('Safety blocked')).toBeInTheDocument()
    expect(screen.getByText(/leave no capable member/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove' })).toBeDisabled()
    expect(screen.queryByText(/A staged removal is in progress/)).not.toBeInTheDocument()
  })

  it('renders an additive member state neutrally without invented rotation guidance', () => {
    memberHooks.useVaultMembers.mockReturnValue(membersResult({
      ...activeMember,
      deprovisioningStatus: 'AwaitingExternalApproval',
    }))

    render(<VaultMembersTab vaultId="vault-1" memberCount={2} />)

    expect(screen.getByText('Unknown state')).toBeInTheDocument()
    expect(screen.getByText(/state is not recognized/i)).toBeInTheDocument()
    expect(screen.queryByText(/request is staged/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove' })).toBeDisabled()
  })

  it('submits the removal, closes the dialog, and offers the rotation it requires', async () => {
    render(<VaultMembersTab vaultId="vault-1" memberCount={2} />)
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))

    expect(screen.getByRole('dialog', { name: 'Remove from organization: Alice Admin' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Remove from organization' }))

    await waitFor(() => expect(mutate).toHaveBeenCalledWith({ memberId: activeMember.memberId, agentOwnerReassignments: [] }, expect.any(Object)))
    const callbacks = mutate.mock.calls[0][1] as { onSuccess: () => void }
    act(() => callbacks.onSuccess())
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(promptRotation).toHaveBeenCalledWith('member', activeMember.memberId, 'Alice Admin')
    expect(revocationFeedback.report).toHaveBeenCalledWith(2, { principalId: activeMember.memberId, baseline: new Map() })
  })

  it('keeps the dialog open and reports a failed removal request', async () => {
    render(<VaultMembersTab vaultId="vault-1" memberCount={2} />)
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove from organization' }))

    await waitFor(() => expect(mutate).toHaveBeenCalled())
    const callbacks = mutate.mock.calls[0][1] as { onError: () => void }
    act(() => callbacks.onError())
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(toastMocks.error).toHaveBeenCalledWith(expect.stringMatching(/could not be requested/i))
  })

  it('shows local rotation errors as retry-required instead of processing', () => {
    const rotationId = '223e4567-e89b-42d3-a456-426614174000'
    memberHooks.useVaultMembers.mockReturnValue(membersResult({
      ...activeMember,
      deprovisioningStatus: 'WaitingForRotation',
      rotationId,
    }))
    rotationStore.mockReturnValue({ 'vault-1': 'failed' })

    render(<VaultMembersTab vaultId="vault-1" memberCount={2} />)

    expect(screen.getByText(/needs a safe retry/)).toBeInTheDocument()
    expect(screen.queryByText(/Rotation is processing/)).not.toBeInTheDocument()
  })
})
