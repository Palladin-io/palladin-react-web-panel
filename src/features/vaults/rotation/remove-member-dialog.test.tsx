import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const getMemberRemovalPreflight = vi.hoisted(() => vi.fn())
vi.mock('./rotation-api', () => ({ getMemberRemovalPreflight }))

import { RemoveMemberDialog } from './remove-member-dialog'

const onConfirm = vi.fn()
const confirm = () => screen.getByRole('button', { name: 'Remove member' })

function renderDialog() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RemoveMemberDialog memberId="member-9" name="Anna Kowalska" isPending={false} onConfirm={onConfirm} onCancel={vi.fn()} />
    </QueryClientProvider>,
  )
}

describe('RemoveMemberDialog', () => {
  beforeEach(() => vi.clearAllMocks())

  it('removes a Member whose Vaults all have someone else', async () => {
    getMemberRemovalPreflight.mockResolvedValue({ blockedByLastMember: false, lastMemberVaultCount: 0 })
    renderDialog()

    expect(confirm()).toBeDisabled()
    await waitFor(() => expect(confirm()).toBeEnabled())
    fireEvent.click(confirm())
    expect(onConfirm).toHaveBeenCalledOnce()
  })

  it('blocks removing the only person with access', async () => {
    getMemberRemovalPreflight.mockResolvedValue({ blockedByLastMember: true, lastMemberVaultCount: 2 })
    renderDialog()

    expect(await screen.findByText('Only person with access')).toBeInTheDocument()
    expect(screen.getByText(/Anna Kowalska is the only member of 2 vaults/)).toBeInTheDocument()
    expect(confirm()).toBeDisabled()
  })

  it('does not hold back cutting access when the advisory check fails', async () => {
    getMemberRemovalPreflight.mockRejectedValue(new Error('offline'))
    renderDialog()

    await waitFor(() => expect(confirm()).toBeEnabled())
  })
})
