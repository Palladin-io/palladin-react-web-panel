import { render } from '@testing-library/react'
import type { ComponentType } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { AuditLogPage } from '../../features/audit'
import { Route } from './audit'

vi.mock('../../features/audit', () => ({ AuditLogPage: vi.fn(() => null) }))
vi.mock('../../features/auth', () => ({ useAuthStore: { getState: () => ({ permissions: 0 }) } }))

const mockPage = vi.mocked(AuditLogPage)
const validateSearch = Route.options.validateSearch as (search: Record<string, unknown>) => unknown

function renderWithSearch(search: Record<string, string>) {
  vi.spyOn(Route, 'useSearch').mockReturnValue(search as ReturnType<typeof Route.useSearch>)
  const AuditRoute = Route.options.component as ComponentType
  render(<AuditRoute />)
  return mockPage.mock.lastCall?.[0]
}

describe('/audit route', () => {
  it('keeps only string agent, user and event search params', () => {
    expect(validateSearch({ agent: 'agent-1', user: 42, event: 'grant.requested', other: 'x' }))
      .toEqual({ agent: 'agent-1', event: 'grant.requested' })
  })

  it('opens the log narrowed to the search params', () => {
    expect(renderWithSearch({ agent: 'agent-1', event: 'credential.accessed' })?.initialFilter).toEqual({
      agentId: ['agent-1'],
      eventType: ['credential.accessed'],
    })
    expect(renderWithSearch({ user: 'user-1' })?.initialFilter).toEqual({ userId: ['user-1'] })
    expect(renderWithSearch({})?.initialFilter).toEqual({})
  })
})
