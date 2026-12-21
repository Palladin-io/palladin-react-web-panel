import { api } from '../../../shared/api/client'
import type { AgentStatus, AgentViewerRole } from '../api/agents-api'

/** A Vault of the caller as the Agent sees it; names are decrypted locally from the member sync store. */
export interface GuardianshipVault {
  vaultId: string
  visible: boolean
  shownByMe: boolean
  shownBy: string[]
  activeGrantCount?: number
}

/** Vaults the caller is not a member of: only how many each person shows. */
export interface GuardianshipOtherVaults {
  shownBy: string
  vaultCount: number
}

export interface AgentGuardianship {
  agentId: string
  agentStatus: AgentStatus
  ownerId: string | null
  guardianIds: string[]
  viewerRole: AgentViewerRole | null
  myVaults: GuardianshipVault[]
  otherVaults: GuardianshipOtherVaults[]
}

/** Accesses a change would revoke; Entry ids only for the caller's Vaults, the rest is a count of Vaults. */
export interface RevocationPreview {
  /** Every access the change revokes, in all Vaults. */
  revokedGrantCount: number
  revokedGrants: { grantId: string; vaultId: string; entryId: string | null }[]
  foreignVaultCount: number
}

export interface ReassignPreview extends RevocationPreview {
  newOwnerVaultCount: number
}

export interface HideVaultResult {
  visible: boolean
  revokedGrantCount: number
  rotationRequired: boolean
}

export interface VaultAgentVisibility {
  agentId: string
  visible: boolean
  shownByMe: boolean
  shownBy: string[]
}

/** `guardian`: not yet the owner or a guardian; `owner`: anyone but the current owner. */
export type CandidatePurpose = 'guardian' | 'owner'

export interface GuardianCandidate {
  userId: string
  displayName: string
}

const agentPath = (agentId: string) => `api/agents/${encodeURIComponent(agentId)}`

export function getAgentGuardianship(agentId: string, signal?: AbortSignal): Promise<AgentGuardianship> {
  return api.get(`${agentPath(agentId)}/guardianship`, { signal }).json<AgentGuardianship>()
}

export async function showVault(agentId: string, vaultId: string): Promise<void> {
  await api.put(`${agentPath(agentId)}/visible-vaults/${encodeURIComponent(vaultId)}`)
}

export function hideVault(agentId: string, vaultId: string): Promise<HideVaultResult> {
  return api.delete(`${agentPath(agentId)}/visible-vaults/${encodeURIComponent(vaultId)}`).json<HideVaultResult>()
}

export async function addGuardians(agentId: string, userIds: string[], hiddenVaultIds: string[]): Promise<void> {
  await api.post(`${agentPath(agentId)}/guardians`, { json: { userIds, hiddenVaultIds } })
}

/** What a change did once committed. */
export interface RevocationResult {
  hiddenVaultCount: number
  revokedGrantCount: number
}

export function removeGuardian(agentId: string, userId: string): Promise<RevocationResult> {
  return api.delete(`${agentPath(agentId)}/guardians/${encodeURIComponent(userId)}`).json<RevocationResult>()
}

export async function handOverAgent(agentId: string, newOwnerId: string, hiddenVaultIds: string[]): Promise<void> {
  await api.post(`${agentPath(agentId)}/owner/hand-over`, { json: { newOwnerId, hiddenVaultIds } })
}

export function reassignAgentOwner(agentId: string, newOwnerId: string): Promise<RevocationResult> {
  return api.post(`${agentPath(agentId)}/owner/reassign`, { json: { newOwnerId } }).json<RevocationResult>()
}

// Read-only previews (contract v1.1). The backend computes them with the same rules as the change itself.
export function previewHideVault(agentId: string, vaultId: string, signal?: AbortSignal): Promise<RevocationPreview> {
  return api.get(`${agentPath(agentId)}/visible-vaults/${encodeURIComponent(vaultId)}/hide-preview`, { signal })
    .json<RevocationPreview>()
}

export function previewRemoveGuardian(agentId: string, userId: string, signal?: AbortSignal): Promise<RevocationPreview> {
  return api.get(`${agentPath(agentId)}/guardians/${encodeURIComponent(userId)}/removal-preview`, { signal })
    .json<RevocationPreview>()
}

export function previewHandOver(agentId: string, newOwnerId: string, hiddenVaultIds: string[], signal?: AbortSignal): Promise<RevocationPreview> {
  return api.post(`${agentPath(agentId)}/owner/hand-over/preview`, { json: { newOwnerId, hiddenVaultIds }, signal })
    .json<RevocationPreview>()
}

export function previewAddGuardians(agentId: string, userIds: string[], hiddenVaultIds: string[], signal?: AbortSignal): Promise<RevocationPreview> {
  return api.post(`${agentPath(agentId)}/guardians/preview`, { json: { userIds, hiddenVaultIds }, signal })
    .json<RevocationPreview>()
}

export function previewReassign(agentId: string, newOwnerId: string, signal?: AbortSignal): Promise<ReassignPreview> {
  return api.post(`${agentPath(agentId)}/owner/reassign/preview`, { json: { newOwnerId }, signal })
    .json<ReassignPreview>()
}

export function getVaultAgentVisibility(vaultId: string, signal?: AbortSignal): Promise<VaultAgentVisibility[]> {
  return api.get(`api/vaults/${encodeURIComponent(vaultId)}/agent-visibility`, { signal })
    .json<{ items: VaultAgentVisibility[] }>()
    .then((response) => response.items)
}

export function getGuardianCandidates(agentId: string, purpose: CandidatePurpose, signal?: AbortSignal): Promise<GuardianCandidate[]> {
  return api.get(`${agentPath(agentId)}/guardian-candidates`, { searchParams: { purpose }, signal }).json<GuardianCandidate[]>()
}
