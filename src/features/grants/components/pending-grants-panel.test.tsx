import type { ReactNode } from 'react'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { PendingGrantsPanel } from './pending-grants-panel'
import { useMemberSyncStore } from '../../../shared/stores/member-sync-store'

const grant = {
  type: 'granular',
  id: 'g1',
  vaultId: 'v1',
  agentName: 'Deploy Bot',
  entryLabel: 'Gmail',
  createdAt: '2026-06-01T10:00:00Z',
}

vi.mock('../use-pending-grants', () => ({
  usePendingGrants: () => ({
    data: [grant],
    isPending: false,
    isError: false,
    refetch: vi.fn(),
  }),
}))
vi.mock('../use-approve-grant', () => ({
  useApproveGrant: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock('../use-grant-approval-review', () => ({
  useGrantApprovalReview: () => ({ data: undefined, isPending: false, isError: false }),
}))
vi.mock('../use-grant-reasons', () => ({
  useGrantReasons: () => new Map([['["g1","v1",null,null]', 'Deploy the release']]),
}))
vi.mock('../use-deny-grant', () => ({
  useDenyGrant: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock('./approve-grant-dialog', () => ({ ApproveGrantDialog: () => null }))
vi.mock('./deny-grant-dialog', () => ({ DenyGrantDialog: () => null }))
vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-router')>()
  return { ...actual, Link: ({ children }: { children: ReactNode }) => children }
})

describe('PendingGrantsPanel — carousel variant', () => {
  it('keeps unknown requests visible and denyable with approval disabled', () => {
    grant.type = 'future'
    try {
      render(<PendingGrantsPanel />)
      expect(screen.getByText('Deploy Bot')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Deny' })).toBeEnabled()
    } finally { grant.type = 'granular' }
  })
  it.each([['unsupported', /Unsupported type/], ['creditCard', /Credit card/], ['bankAccount', /Bank account/]])('lets a request for an Entry of type %s only be denied', (entryType, label) => {
    Object.assign(grant, { entryId: 'e1' })
    useMemberSyncStore.setState({ vaults: new Map([['v1', { entries: new Map([['e1', {
      corrupt: false, payload: { memberLabel: 'Future entry', entryType } }]]) }]]) as never })
    try {
      render(<PendingGrantsPanel />)
      expect(screen.getByText(label)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Deny' })).toBeEnabled()
    } finally {
      Object.assign(grant, { entryId: undefined })
      useMemberSyncStore.getState().clear()
    }
  })
  it('renders the view-all link and reuses the pending grant card', () => {
    render(<PendingGrantsPanel variant="carousel" viewAllTo="/inbox" />)
    // Display names are resolved only from decrypted local MemberSync state;
    // the untrusted server label is intentionally ignored in this unit setup.
    expect(screen.getByText('Deploy Bot')).toBeInTheDocument()
    expect(screen.getByText('Unknown')).toBeInTheDocument()
    expect(screen.getByText('Deploy the release')).toBeInTheDocument()
    expect(screen.getByText('View all →')).toBeInTheDocument()
  })
})
