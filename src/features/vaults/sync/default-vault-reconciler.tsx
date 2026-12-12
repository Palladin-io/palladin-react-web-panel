import type { SecretKeyHandle } from '@palladin/crypto'
import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { createDefaultVaultSafe, DEFAULT_VAULT_CREATED_EVENT } from '../../../shared/lib/create-default-vault-safe'
import i18n from '../../../shared/lib/i18n'
import { ensureAgentTestsVault } from '../agent-tests/ensure-agent-tests-vault'
import { useMemberSyncStore } from './member-sync-store'

const RETRY_DELAYS_MS = [0, 250, 750] as const

interface DefaultVaultReconcilerProps {
  enabled: boolean
  memberPrivateKey: SecretKeyHandle | null
}

/**
 * Repairs the required default-Vault invariant after an interrupted onboarding
 * attempt. It runs only after an authoritative member sync proves that no
 * default Vault exists and while the private key is available in memory.
 */
export function DefaultVaultReconciler({ enabled, memberPrivateKey }: DefaultVaultReconcilerProps) {
  const status = useMemberSyncStore((state) => state.status)
  const vaults = useMemberSyncStore((state) => state.vaults)
  const inFlight = useRef(false)
  const conflictSeen = useRef(false)

  const hasDefaultVault = Array.from(vaults.values()).some((vault) => vault.structure.isDefault)

  // Onboarding and this repair both report a newly created default Vault through the shared event.
  useEffect(() => {
    if (!enabled || !memberPrivateKey) return
    const seedAgentTests = () => { void ensureAgentTestsVault(memberPrivateKey) }
    window.addEventListener(DEFAULT_VAULT_CREATED_EVENT, seedAgentTests)
    return () => window.removeEventListener(DEFAULT_VAULT_CREATED_EVENT, seedAgentTests)
  }, [enabled, memberPrivateKey])

  useEffect(() => {
    if (!enabled || !memberPrivateKey || hasDefaultVault) conflictSeen.current = false
  }, [enabled, hasDefaultVault, memberPrivateKey])

  useEffect(() => {
    if (!enabled || !memberPrivateKey || status !== 'ready'
      || hasDefaultVault || conflictSeen.current || inFlight.current) return

    let cancelled = false
    inFlight.current = true
    const reconcile = async () => {
      for (let attempt = 0; attempt < RETRY_DELAYS_MS.length && !cancelled; attempt++) {
        if (RETRY_DELAYS_MS[attempt] > 0) {
          await new Promise((resolve) => window.setTimeout(resolve, RETRY_DELAYS_MS[attempt]))
        }
        if (cancelled) break
        const result = await createDefaultVaultSafe(memberPrivateKey, i18n.t('vault.defaultName'))
        if (result === 'created') {
          if (!cancelled) useMemberSyncStore.getState().retry()
          return
        }
        if (result === 'already-exists') {
          conflictSeen.current = true
          if (!cancelled) useMemberSyncStore.getState().retry()
          return
        }
      }
      if (!cancelled) toast.error(i18n.t('vault.errorCreate'))
    }
    void reconcile().finally(() => {
      inFlight.current = false
    })
    return () => {
      cancelled = true
      inFlight.current = false
    }
  }, [enabled, hasDefaultVault, memberPrivateKey, status])

  return null
}
