import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { ORGANIZATION_MEMBERS_QUERY_KEY } from '../../shared/api/organization-members-api'
import { emitRealtimeHint } from '../../shared/lib/realtime-hints'
import { pendingRotationsQueryKey } from './use-pending-rotations'
import { useRequestMemberRemoval, useVaultMembers, vaultMembersQueryKey } from './use-vault-members'

const api = vi.hoisted(() => ({ delete: vi.fn(), get: vi.fn() }))
vi.mock('../../shared/api/client', () => ({ api }))

describe('useRequestMemberRemoval', () => {
  it('invalidates Vault members, organization members and pending rotations after a request', async () => {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
    const invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined)
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    api.delete.mockResolvedValue(undefined)
    const { result } = renderHook(() => useRequestMemberRemoval('vault-1'), { wrapper })

    await act(() => result.current.mutateAsync({ memberId: 'member-1', agentOwnerReassignments: [] }))

    expect(api.delete).toHaveBeenCalledWith('api/organization/members/member-1', { json: { agentOwnerReassignments: [] } })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: vaultMembersQueryKey('vault-1') })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ORGANIZATION_MEMBERS_QUERY_KEY })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: pendingRotationsQueryKey })
  })
})

describe('useVaultMembers', () => {
  it('refreshes the Vault member directory on a Vault sync hint instead of waiting for the poll', () => {
    const client = new QueryClient()
    const invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined)
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    const { unmount } = renderHook(() => useVaultMembers('vault-1', false), { wrapper })

    act(() => emitRealtimeHint('vault-sync'))

    expect(invalidate).toHaveBeenCalledWith({ queryKey: vaultMembersQueryKey('vault-1') })
    unmount()
  })
})
