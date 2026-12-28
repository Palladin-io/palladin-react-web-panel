import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { useAuthStore } from '../auth/stores/auth-store'
import { PERMISSION_AGENT_MANAGE, PERMISSION_AGENT_OWN } from '../../shared/lib/permissions'

const getAgents = vi.hoisted(() => vi.fn(async () => []))
vi.mock('./api/agents-api', () => ({ getAgents }))

const { useAgentNames } = await import('./use-agents')

const render = () => renderHook(() => useAgentNames(), {
  wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>,
})

beforeEach(() => vi.clearAllMocks())

it('resolves every Agent in the organization for an Agents administrator', async () => {
  useAuthStore.setState({ permissions: PERMISSION_AGENT_MANAGE })
  const { result } = render()
  await waitFor(() => expect(getAgents).toHaveBeenCalledWith('all'))
  expect(result.current.queryKey).toEqual(['agents', 'all'])
})

it('resolves only own and guarded Agents for everyone else', async () => {
  useAuthStore.setState({ permissions: PERMISSION_AGENT_OWN })
  const { result } = render()
  await waitFor(() => expect(getAgents).toHaveBeenCalledWith('mine'))
  expect(result.current.queryKey).toEqual(['agents'])
})
