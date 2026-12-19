import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mcpSubmission } from '../../test/mcp-submission-fixture'
import { testKey } from '../../test/test-keys'

const mocks = vi.hoisted(() => ({ approve: vi.fn(), open: vi.fn() }))
vi.mock('./mcp-submission-approval', () => ({ approveAsMcpServer: mocks.approve }))
vi.mock('./api/submissions-api', async (original) => ({ ...await original<object>(), getSubmission: async () => ({ submission: { submissionId: 's', target: {} } }) }))
vi.mock('./approver-keys', () => ({ loadOwnApproverKeys: async () => ({ keys: {}, authority: { organizationId: 'org' } }) }))
vi.mock('../../shared/crypto/agent-submission', async (original) => ({ ...await original<object>(), openSubmissionAsApprover: mocks.open, wipeApproverKeys: vi.fn() }))

import { useAuthStore } from '../auth'
import type { SubmissionListItem } from './api/submissions-api'
import { useApproveMcpSubmission, useSubmissionReview } from './use-submissions'

const item = { submissionId: 's', agentId: 'agent', state: 'pending', approverKeyVersion: 1 } as SubmissionListItem
const decision = { item, vaultId: 'vault', grant: null }
const SECRETS = /synthetic|example\.com|Analytics/

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const hook = renderHook(() => ({ review: useSubmissionReview(item), approve: useApproveMcpSubmission() }), { wrapper })
  const cached = () => JSON.stringify(client.getMutationCache().getAll().map(({ state }) => state))
  return { ...hook, client, cached }
}

beforeEach(() => {
  useAuthStore.setState({ privateKey: testKey(1) })
  mocks.open.mockReset().mockResolvedValue(mcpSubmission('header'))
  mocks.approve.mockReset().mockResolvedValue({ vaultId: 'vault', entryId: 'entry' })
})

describe('approving an MCP submission', () => {
  it('reads the plaintext from the review and never caches it with the mutation', async () => {
    const { result, client, cached, unmount } = setup()
    await waitFor(() => expect(result.current.review.isSuccess).toBe(true))
    act(() => result.current.approve.mutate(decision))
    await waitFor(() => expect(result.current.approve.isSuccess).toBe(true))
    expect(mocks.approve.mock.calls[0][0]).toMatchObject({ submissionId: 's', agentId: 'agent', keyLabel: 'Analytics API key', payload: { content: { apiKey: { value: 'synthetic-api-key' } } } })
    expect(cached()).not.toMatch(SECRETS)
    unmount()
    await waitFor(() => expect(client.getMutationCache().getAll()).toEqual([]))
  })

  it('approves nothing and keeps nothing once the Vault is locked', async () => {
    const { result, cached } = setup()
    await waitFor(() => expect(result.current.review.isSuccess).toBe(true))
    act(() => useAuthStore.getState().lockVault())
    act(() => result.current.approve.mutate(decision))
    await waitFor(() => expect(result.current.approve.isPending).toBe(false))
    expect(mocks.approve).not.toHaveBeenCalled()
    expect(cached()).not.toMatch(SECRETS)
  })
})
