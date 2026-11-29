import { createFileRoute, redirect } from '@tanstack/react-router'
import { AuditLogPage } from '../../features/audit'
import { useAuthStore } from '../../features/auth'
import { PERMISSION_AUDIT_VIEW } from '../../shared/lib/permissions'

interface AuditSearch {
  agent?: string
  user?: string
  event?: string
}

export const Route = createFileRoute('/_authenticated/audit')({
  validateSearch: (search: Record<string, unknown>): AuditSearch => ({
    ...(typeof search.agent === 'string' ? { agent: search.agent } : {}),
    ...(typeof search.user === 'string' ? { user: search.user } : {}),
    ...(typeof search.event === 'string' ? { event: search.event } : {}),
  }),
  beforeLoad: () => {
    const { permissions } = useAuthStore.getState()
    if ((permissions & PERMISSION_AUDIT_VIEW) === 0) {
      throw redirect({ to: '/vaults' })
    }
  },
  component: AuditRoute,
})

function AuditRoute() {
  const { agent, user, event } = Route.useSearch()
  return (
    <AuditLogPage
      key={`${agent ?? ''}|${user ?? ''}|${event ?? ''}`}
      initialFilter={{
        ...(agent ? { agentId: [agent] } : {}),
        ...(user ? { userId: [user] } : {}),
        ...(event ? { eventType: [event] } : {}),
      }}
    />
  )
}
