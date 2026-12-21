import { createFileRoute, redirect } from '@tanstack/react-router'
import { AgentsPage } from '../../features/agents'
import { AgentLogsTab } from '../../features/audit'
import { useAuthStore } from '../../features/auth'
import {
  canPairAgent,
  canUseAgents,
  PERMISSION_WRITE_API_KEY,
} from '../../shared/lib/permissions'

export const Route = createFileRoute('/_authenticated/agents_/$agentId')({
  beforeLoad: () => {
    const { permissions } = useAuthStore.getState()
    if (!canUseAgents(permissions)) {
      throw redirect({ to: '/vaults' })
    }
  },
  component: AgentDetailRoute,
})

function AgentDetailRoute() {
  const { agentId } = Route.useParams()
  const permissions = useAuthStore((state) => state.permissions)
  return (
    <AgentsPage
      agentId={agentId}
      canStartPairing={canPairAgent(permissions)}
      canCreateApiKey={(permissions & PERMISSION_WRITE_API_KEY) !== 0}
      renderLogs={(selectedAgentId) => (
        <AgentLogsTab key={selectedAgentId} agentId={selectedAgentId} />
      )}
    />
  )
}
