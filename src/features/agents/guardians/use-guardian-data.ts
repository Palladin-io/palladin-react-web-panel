import { useCallback, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useOrganizationMemberDirectory } from '../../../shared/hooks/use-organization-member-directory'
import { organizationIdFromAccessToken } from '../../../shared/lib/organization-scope'
import { canAdministerAgents } from '../../../shared/lib/permissions'
import { useMemberSyncStore } from '../../../shared/stores/member-sync-store'
import { useAuthStore } from '../../auth/stores/auth-store'
import { DEFAULT_VAULT_COLOR, DEFAULT_VAULT_ICON } from '../../vaults/components/vault-presentation'
import { buildMemberVaultList } from '../../vaults/sync/member-vault-list'
import type { Agent } from '../api/agents-api'
import { getGuardianCandidates, type AgentGuardianship, type CandidatePurpose } from './guardianship-api'

/** A person as the clients know them: the member directory has no e-mail addresses. */
export interface GuardianPerson {
  id: string
  name: string
}

export interface VaultPresentation {
  id: string
  name: string
  icon: string
  color: string
  entryCount: number
}

/** Names of known people (owner, guardians, people who show Vaults) from the shared member directory. */
export function usePersonNames(userIds: readonly string[]) {
  const accessToken = useAuthStore((state) => state.accessToken)
  const directory = useOrganizationMemberDirectory(organizationIdFromAccessToken(accessToken), userIds)
  return useCallback((userId: string): GuardianPerson => ({ id: userId, name: directory.nameById[userId] ?? '' }), [directory.nameById])
}

/** Current members with an Agents permission who can become a guardian or the owner of this Agent. */
export function useGuardianCandidates(agentId: string, purpose: CandidatePurpose) {
  const query = useQuery({
    queryKey: ['agents', agentId, 'guardian-candidates', purpose],
    queryFn: ({ signal }) => getGuardianCandidates(agentId, purpose, signal),
    staleTime: 0,
  })
  const people = useMemo<GuardianPerson[]>(() => (query.data ?? []).map((candidate) => ({
    id: candidate.userId,
    name: candidate.displayName,
  })), [query.data])
  return { people, isPending: query.isPending }
}

/** The caller's Vaults with names decrypted locally by the member sync store. */
export function useMyVaults() {
  const vaults = useMemberSyncStore((state) => state.vaults)
  const list = useMemo<VaultPresentation[]>(() => buildMemberVaultList(vaults).map((vault) => ({
    id: vault.id,
    name: vault.name ?? '',
    icon: vault.icon ?? DEFAULT_VAULT_ICON,
    color: vault.color ?? DEFAULT_VAULT_COLOR,
    entryCount: vault.entryCount,
  })), [vaults])
  const byId = useMemo(() => new Map(list.map((vault) => [vault.id, vault])), [list])
  // An Entry without a readable label is named by its Vault.
  const entryName = useCallback((vaultId: string, entryId: string | null) => {
    const vault = vaults.get(vaultId)
    const entry = entryId ? vault?.entries.get(entryId) : undefined
    return (!entry?.corrupt && entry?.payload?.memberLabel) || byId.get(vaultId)?.name || ''
  }, [vaults, byId])
  return { list, byId, entryName }
}

export interface AgentRole {
  owns: boolean
  guards: boolean
  /** Owner or administrator: edits the Agent, changes its owner and removes guardians. */
  administers: boolean
  admin: boolean
  ownerless: boolean
}

/** UX only: the backend authorizes every guardianship change on its own. */
export function useAgentRole(agent: Pick<Agent, 'viewerRole' | 'ownerId'>, guardianship?: AgentGuardianship): AgentRole {
  const permissions = useAuthStore((state) => state.permissions)
  const role = guardianship?.viewerRole ?? agent.viewerRole ?? null
  const admin = canAdministerAgents(permissions)
  const owns = role === 'owner'
  return {
    owns,
    guards: owns || role === 'guardian',
    administers: owns || admin,
    admin,
    ownerless: (guardianship ? guardianship.ownerId : agent.ownerId) === null,
  }
}
