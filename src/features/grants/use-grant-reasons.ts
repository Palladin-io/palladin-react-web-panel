import { useEffect, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { openEncryptedReason, openMcpAccessReason, type EncryptedReasonContract, type SigningKeyPublication } from '@palladin/crypto'
import type { McpScope } from '../../shared/crypto/mcp-grant'
import { openMemberVaultKey } from '../../shared/crypto/vault-protocol'
import { memberKeyFor, useAuthStore } from '../auth'
import { getEncryptedVault } from '../vaults/sync/member-sync-api'
import { GRANT_TYPE_MCP_ACCESS } from './api/org-grants-api'
import {
  grantReasonCoordinateKey,
  type GrantReasonCoordinate,
} from './grant-reason-coordinate'
import { GRANT_REASONS_QUERY_KEY } from './query-keys'
import { releaseKey } from '../../shared/crypto/key-lifetime'
import type { SecretKeyHandle } from '@palladin/crypto'

export interface GrantReasonSource extends GrantReasonCoordinate {
  type?: string
  encryptedReason?: EncryptedReasonContract | null
  agentSigningPublicKey?: string | null
  agentSigningKeyVersion?: number | null
  agentSigningKeyFingerprint?: string | null
  agentSigningKey?: SigningKeyPublication | null
}

export interface OpenedGrantReason {
  reason: string
  /** The tools an MCP access request asks for. */
  mcpScope?: McpScope
}

const EMPTY_REASONS: ReadonlyMap<string, OpenedGrantReason> = new Map()

/** The reason texts of {@link useOpenedGrantReasons}. */
export function useGrantReasons(grants: readonly GrantReasonSource[]): ReadonlyMap<string, string> {
  const opened = useOpenedGrantReasons(grants)
  return useMemo(() => new Map([...opened].map(([key, { reason }]) => [key, reason])), [opened])
}

/**
 * Opens access reasons for grant cards without ever sending plaintext to the
 * server. Results live only in TanStack Query's in-memory cache for the current
 * unlocked session and are removed as soon as the private key disappears.
 */
export function useOpenedGrantReasons(grants: readonly GrantReasonSource[]): ReadonlyMap<string, OpenedGrantReason> {
  const sessionKey = useAuthStore((state) => state.privateKey)
  const queryClient = useQueryClient()
  const eligible = useMemo(() => grants.filter(hasReasonMaterial), [grants])
  const reasonCoordinates = useMemo(
    () => eligible.map((grant) => [
      grantReasonCoordinateKey(grant),
      grant.encryptedReason!.descriptor.resourceRevision,
      grant.agentSigningKeyFingerprint,
      grant.agentSigningKey.publicKey,
    ] as const),
    [eligible],
  )

  const query = useQuery({
    queryKey: [...GRANT_REASONS_QUERY_KEY, reasonCoordinates] as const,
    enabled: Boolean(sessionKey && eligible.length > 0),
    staleTime: 0,
    gcTime: 0,
    queryFn: async () => {
      if (!sessionKey) return new Map<string, OpenedGrantReason>()
      const byVault = new Map<string, typeof eligible>()
      for (const grant of eligible) {
        const group = byVault.get(grant.vaultId)
        if (group) group.push(grant)
        else byVault.set(grant.vaultId, [grant])
      }
      const resolved = new Map<string, OpenedGrantReason>()

      await Promise.all([...byVault].map(async ([vaultId, vaultGrants]) => {
        let vaultKey: SecretKeyHandle | undefined
        try {
          const vault = await getEncryptedVault(vaultId)
          if (useAuthStore.getState().privateKey !== sessionKey) return
          vaultKey = await openMemberVaultKey(vault.memberVaultKey, memberKeyFor(sessionKey))
          for (const grant of vaultGrants) {
            try {
              const signing = {
                publicKey: grant.agentSigningPublicKey!,
                keyVersion: grant.agentSigningKeyVersion!,
                keyFingerprint: grant.agentSigningKeyFingerprint!,
                current: grant.agentSigningKey,
                // Read-only display: a frozen reason accepted before the Agent's hybrid rotation
                // stays readable with its Ed25519 key. Approval never sets this.
                acceptFrozenAfterRotation: true,
              }
              const expected = {
                organizationId: vault.organizationId,
                vaultId,
                entryId: grant.entryId ?? undefined,
                grantId: grant.id,
                agentId: grant.agentId!,
                vaultAgentMessageKeySuiteId: vault.vaultAgentMessageKeySuiteId,
              }
              const reason: OpenedGrantReason = grant.type === GRANT_TYPE_MCP_ACCESS
                ? openMcpAccessReason(grant.encryptedReason!, vault.vaultPrivateKeys, vaultKey, signing, expected)
                : { reason: await openEncryptedReason(grant.encryptedReason!, vault.vaultPrivateKeys, vaultKey, signing, expected) }
              if (useAuthStore.getState().privateKey !== sessionKey) return
              resolved.set(grantReasonCoordinateKey(grant), reason)
            } catch {
              // Fail closed per grant. Never log the envelope, coordinates, or
              // crypto error because they can contain attacker-controlled data.
            }
          }
        } catch {
          // A locked/stale Vault leaves its reasons unavailable without
          // suppressing the structural grants list.
        } finally {
          releaseKey(vaultKey)
        }
      }))

      return resolved
    },
  })

  useEffect(() => {
    if (!sessionKey) queryClient.removeQueries({ queryKey: GRANT_REASONS_QUERY_KEY })
  }, [queryClient, sessionKey])

  return sessionKey ? query.data ?? EMPTY_REASONS : EMPTY_REASONS
}

function hasReasonMaterial(grant: GrantReasonSource): grant is GrantReasonSource & {
  entryId?: string
  agentId: string
  encryptedReason: EncryptedReasonContract
  agentSigningPublicKey: string
  agentSigningKeyVersion: number
  agentSigningKeyFingerprint: string
  agentSigningKey: SigningKeyPublication
} {
  // Without the Agent's current key publication the reason has no independent signing authority (mobile parity).
  return Boolean(
    grant.agentId
    && grant.encryptedReason
    && grant.agentSigningPublicKey
    && grant.agentSigningKeyVersion
    && grant.agentSigningKeyFingerprint
    && grant.agentSigningKey,
  )
}
