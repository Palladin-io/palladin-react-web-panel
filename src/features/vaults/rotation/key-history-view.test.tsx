import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'

const listRotationHistory = vi.hoisted(() => vi.fn())
vi.mock('./rotation-api', () => ({ listRotationHistory }))
vi.mock('../../../shared/hooks/use-organization-member-directory', () => ({
  useOrganizationMemberDirectory: () => ({ nameById: { 'member-1': 'Demo user', 'member-2': 'Anna Kowalska' } }),
}))
vi.mock('../../auth', () => ({ useAuthStore: (selector: (state: { accessToken: null }) => unknown) => selector({ accessToken: null }) }))

import { KeyHistoryView } from './key-history-view'

const item = (id: string, committedAt: string | null, reasons: unknown[] = []) => ({
  id, committedAt, committedBy: committedAt ? 'member-2' : null, reasons, triggeredAt: '2026-08-03T14:00:00Z',
})

function renderView() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return render(<KeyHistoryView vault={{ id: 'vault-1', name: 'Team' }} />, { wrapper })
}

describe('KeyHistoryView', () => {
  it('lists a pending rotation, committed rotations newest first and the initial key', async () => {
    listRotationHistory.mockResolvedValue({
      vaultCreatedBy: 'member-1', vaultCreatedAt: '2026-05-20T08:12:00Z', hasMore: false,
      items: [
        item('pending', null, [{ principalType: 'Agent', principalId: 'agent-2', principalName: 'Build bot' }]),
        item('manual', '2026-10-12T09:41:00Z'),
        item('agent', '2026-08-03T14:05:00Z', [{ principalType: 'Agent', principalId: 'agent-1', principalName: 'Deploy bot' }]),
      ],
    })

    renderView()

    const rows = await screen.findAllByRole('row')
    const body = rows.slice(1)
    expect(body).toHaveLength(4)
    expect(within(body[0]).getByText('v4')).toBeInTheDocument()
    expect(body[0]).toHaveTextContent('To rotate')
    expect(body[1]).toHaveTextContent('Manual rotation')
    expect(body[1]).toHaveTextContent('Anna Kowalska')
    expect(body[1]).toHaveTextContent('Current')
    expect(body[2]).toHaveTextContent('Agent access removed: Deploy bot')
    expect(body[2]).toHaveTextContent('Replaced')
    expect(body[3]).toHaveTextContent('Vault created')
    expect(body[3]).toHaveTextContent('Demo user')
  })
})
