import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getOrgGrants, type OrgGrant, type OrgGrantPage } from './api/org-grants-api'
import { useLocatedOrgGrant } from './use-org-grants'

vi.mock('./api/org-grants-api', () => ({ getOrgGrants: vi.fn() }))

const grant = (id: string) => ({ id }) as OrgGrant
const page = (ids: string[], nextCursor: string | null): OrgGrantPage => ({ items: ids.map(grant), nextCursor })

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

describe('useLocatedOrgGrant', () => {
  beforeEach(() => vi.mocked(getOrgGrants).mockReset())

  it('follows the scoped cursor until the deep-linked grant is found', async () => {
    vi.mocked(getOrgGrants)
      .mockResolvedValueOnce(page(['b1', 'b2'], 'c2'))
      .mockResolvedValueOnce(page(['target'], 'c3'))
    const { result } = renderHook(() => useLocatedOrgGrant({ vaultId: 'v1' }, 'target', page(['a1'], 'c1')), { wrapper })
    await waitFor(() => expect(result.current.data).toEqual(grant('target')))
    expect(getOrgGrants).toHaveBeenNthCalledWith(1, { vaultId: 'v1', cursor: 'c1' })
    expect(getOrgGrants).toHaveBeenNthCalledWith(2, { vaultId: 'v1', cursor: 'c2' })
  })

  it('does not fetch when the grant is already on the first page or there are no more pages', () => {
    renderHook(() => useLocatedOrgGrant({ vaultId: 'v1' }, 'a1', page(['a1'], 'c1')), { wrapper })
    renderHook(() => useLocatedOrgGrant({ vaultId: 'v1' }, 'missing', page(['a1'], null)), { wrapper })
    expect(getOrgGrants).not.toHaveBeenCalled()
  })

  it('stops at the end of the list when the grant no longer exists', async () => {
    vi.mocked(getOrgGrants).mockResolvedValueOnce(page(['b1'], null))
    const { result } = renderHook(() => useLocatedOrgGrant({ vaultId: 'v1' }, 'gone', page(['a1'], 'c1')), { wrapper })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toBeNull()
  })
})
