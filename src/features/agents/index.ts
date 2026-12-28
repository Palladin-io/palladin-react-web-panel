export { AgentsPage } from './agents-page'
export { AgentPairingPage } from './agent-pairing-page'
export { AddAgentDialog } from './components/add-agent-dialog'
export type {
  Agent,
  AgentStatus,
  UpdateAgentInput,
} from './api/agents-api'
export {
  AGENT_STATUS_ACTIVE,
  AGENT_STATUS_DEACTIVATED,
  AGENT_STATUS_DEACTIVATING,
  AGENT_STATUS_PENDING,
} from './api/agents-api'
export { getAgent, getAgents } from './api/agents-api'
export { useAgents, useAgentNames, AGENTS_QUERY_KEY } from './use-agents'
// Promoted for the API Keys → Agents tab: the tab reuses the agent card and the
// agent contract to list the agents that authenticated with a given key.
export { AgentCard } from './components/agent-card'
// Promoted for the Notification Center: the Inbox drives the existing
// agent approve/deactivate flows directly from an agent_pending card.
export { AgentApprovalRequiresUnlockError, useApproveAgent } from './use-approve-agent'
export type { AgentApprovalPhase, AgentApprovalResult } from './use-approve-agent'
export { useDeactivateAgent } from './use-deactivate-agent'
export { ApproveAgentDialog } from './components/approve-agent-dialog'
export type { ApproveAgentInput } from './api/agents-api'
// Guardianship surfaces hosted by Teams (member removal, member's Agents) and Vault settings.
export { RemoveMemberDialog, RemoveMemberZone } from './guardians/remove-member-dialog'
export { MemberAgentsTab } from './guardians/member-agents-tab'
export { VaultAgentsSection } from './guardians/vault-agents-section'
export { useGuardianship, useVaultAgentVisibility } from './guardians/use-guardianship'
export { useRevocationFeedback } from './guardians/use-revocation-feedback'
// Shared agent glyph reused by the Notification Center card header.
export { AgentAvatar } from './components/agent-avatar'
