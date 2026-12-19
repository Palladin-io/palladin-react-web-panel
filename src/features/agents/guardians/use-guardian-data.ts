import { useCallback, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getOrganizationMembers, ORGANIZATION_MEMBERS_QUERY_KEY } from '../../../shared/api/organization-members-api'
import { organizationIdFromAccessToken } from '../../../shared/lib/organization-scope'
import { canAdministerAgents, canUseAgents } from '../../../shared/lib/permissions'
import { useMemberSyncStore } from '../../../shared/stores/member-sync-store'
import { useAuthStore } from '../../auth/stores/auth-store'
import { DEFAULT_VAULT_COLOR, DEFAULT_VAULT_ICON } from '../../vaults/components/vault-presentation'
import { buildMemberVaultList } from '../../vaults/sync/member-vault-list'
import type { Agent } from '../api/agents-api'
import type { AgentGuardianship } from './guardianship-api'

export interface GuardianPerson {
  id: string
  name: string
  email: string
  /** Only people with an Agents permission can own or look after an Agent. */
  usesAgents: boolean
}

export interface VaultPresentation {
  id: string
  name: string
  icon: string
  color: string
  entryCount: number
}

export function useGuardianPeople() {
  const accessToken = useAuthStore((state) => state.accessToken)
  const organizationId = organizationIdFromAccessToken(accessToken)
  const members = useQuery({
    queryKey: [...ORGANIZATION_MEMBERS_QUERY_KEY, organizationId ?? 'session'],
    queryFn: getOrganizationMembers,
    staleTime: 30_000,
    enabled: organizationId !== null,
  })
  const people = useMemo<GuardianPerson[]>(() => (members.data ?? [])
    .filter((member) => member.status.toLowerCase() === 'active')
    .map((member) => ({
      id: member.userId,
      name: member.displayName.trim() || member.email,
      email: member.email,
      usesAgents: canUseAgents(member.effectivePermissions),
    })), [members.data])
  const byId = useMemo(() => new Map(people.map((person) => [person.id, person])), [people])
  return { people, byId, isPending: members.isPending }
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
