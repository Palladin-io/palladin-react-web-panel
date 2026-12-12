import { useEffect, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { openEncryptedReason, type EncryptedReasonContract, type SigningKeyPublication } from '@palladin/crypto'
import { openMemberVaultKey } from '../../shared/crypto/vault-protocol'
import { memberKeyFor, useAuthStore } from '../auth'
import { getEncryptedVault } from '../vaults/sync/member-sync-api'
import {
  grantReasonCoordinateKey,
  type GrantReasonCoordinate,
} from './grant-reason-coordinate'
import { GRANT_REASONS_QUERY_KEY } from './query-keys'
import { releaseKey } from '../../shared/crypto/key-lifetime'
import type { SecretKeyHandle } from '@palladin/crypto'

export interface GrantReasonSource extends GrantReasonCoordinate {
  encryptedReason?: EncryptedReasonContract | null
  agentSigningPublicKey?: string | null
  agentSigningKeyVersion?: number | null
  agentSigningKeyFingerprint?: string | null
  agentSigningKey?: SigningKeyPublication | null
}

const EMPTY_REASONS: ReadonlyMap<string, string> = new Map()

/**
 * Opens access reasons for grant cards without ever sending plaintext to the
 * server. Results live only in TanStack Query's in-memory cache for the current
 * unlocked session and are removed as soon as the private key disappears.
 */
export function useGrantReasons(grants: readonly GrantReasonSource[]) {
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
      if (!sessionKey) return new Map<string, string>()
      const byVault = new Map<string, typeof eligible>()
      for (const grant of eligible) {
        const group = byVault.get(grant.vaultId)
        if (group) group.push(grant)
        else byVault.set(grant.vaultId, [grant])
      }
      const resolved = new Map<string, string>()

      await Promise.all([...byVault].map(async ([vaultId, vaultGrants]) => {
        let vaultKey: SecretKeyHandle | undefined
        try {
          const vault = await getEncryptedVault(vaultId)
          if (useAuthStore.getState().privateKey !== sessionKey) return
          vaultKey = await openMemberVaultKey(vault.memberVaultKey, memberKeyFor(sessionKey))
          for (const grant of vaultGrants) {
            try {
              const reason = await openEncryptedReason(
                grant.encryptedReason!,
                vault.vaultPrivateKeys,
                vaultKey,
                {
                  publicKey: grant.agentSigningPublicKey!,
                  keyVersion: grant.agentSigningKeyVersion!,
                  keyFingerprint: grant.agentSigningKeyFingerprint!,
                  current: grant.agentSigningKey,
                  // Read-only display: a frozen reason accepted before the Agent's hybrid rotation
                  // stays readable with its Ed25519 key. Approval never sets this.
                  acceptFrozenAfterRotation: true,
                },
                {
                  organizationId: vault.organizationId,
                  vaultId,
                  entryId: grant.entryId ?? undefined,
                  grantId: grant.id,
                  agentId: grant.agentId!,
                  vaultAgentMessageKeySuiteId: vault.vaultAgentMessageKeySuiteId,
                },
              )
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
