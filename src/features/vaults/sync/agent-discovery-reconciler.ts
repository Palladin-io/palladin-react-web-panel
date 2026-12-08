import { openVaultDerivedEnvelope, openMemberVaultKey } from '../../../shared/crypto/vault-protocol'
import { AgentSigningKeyUnavailableError, createAgentDiscoveryMaterial } from '../../../shared/crypto/vault-v2-rotation'
import { wipeVaultSigningKey, type VaultSigningKey } from '../../../shared/crypto/vault-signing-key'
import { loadVaultSigningKey } from '../signing-key-migration/vault-signing-key-migration'
import { wipe } from '../../../shared/crypto/sodium'
import {
  DISCOVERY_STATUS_PENDING,
  getAgentDiscoveryProvisioning,
  provisionAgentDiscovery,
  type AgentDiscoveryProvisioningItem,
} from '../api/agent-discovery-api'
import { getEncryptedVault, listEncryptedVaults } from './member-sync-api'
import { isKeyMigrationPending } from '../../../shared/crypto/key-wrapper'
import { memberKeyFor } from '../../auth'

const AGENT_MESSAGE_PRIVATE_PURPOSE = 3
export const AGENT_DISCOVERY_RECONCILE_EVENT = 'palladin:agent-discovery-reconcile'

let activeReconciliation: Promise<void> | null = null

async function listPendingAgents(
  vaultId: string,
  signal: AbortSignal,
): Promise<AgentDiscoveryProvisioningItem[]> {
  const pending: AgentDiscoveryProvisioningItem[] = []
  let afterId: string | undefined
  do {
    signal.throwIfAborted()
    const page = await getAgentDiscoveryProvisioning(vaultId, afterId, signal)
    pending.push(...page.items.filter((agent) => agent.status === DISCOVERY_STATUS_PENDING))
    afterId = page.nextAfterId ?? undefined
  } while (afterId)
  return pending
}

/**
 * Reconciles organization-wide Discovery eligibility while the Vault is
 * unlocked. The lightweight provisioning list is read first; full Vault key
 * material is fetched and opened only for a Vault with a pending Agent. The
 * server supplies only public Agent keys; every VDK wrapper and manifest
 * signature is produced in-browser and secret key material is wiped after
 * each Vault.
 */
async function reconcileAgentDiscoveryPass(
  memberPrivateKey: Uint8Array,
  signal: AbortSignal,
): Promise<void> {
  const vaults = await listEncryptedVaults(signal)
  for (const summary of vaults) {
    const pendingAgents = await listPendingAgents(summary.id, signal)
    if (pendingAgents.length === 0) continue
    signal.throwIfAborted()
    const memberVault = await getEncryptedVault(summary.id, signal)
    let vaultKey: Uint8Array | undefined
    let vdk: Uint8Array | undefined
    let agentMessagePrivateKey: Uint8Array | undefined
    let manifestSigning: VaultSigningKey | undefined
    try {
      vaultKey = await openMemberVaultKey(memberVault.memberVaultKey, memberKeyFor(memberPrivateKey))
      const { vault, signing } = await loadVaultSigningKey(summary.id, vaultKey, signal)
      manifestSigning = signing
      vdk = await openVaultDerivedEnvelope(vault.discoveryKey, vaultKey)
      const agentMessageEnvelope = vault.vaultPrivateKeys.find(
        (candidate) => candidate.descriptor.purpose === AGENT_MESSAGE_PRIVATE_PURPOSE,
      )
      if (!agentMessageEnvelope) throw new Error('Vault Discovery signing material is incomplete')
      agentMessagePrivateKey = await openVaultDerivedEnvelope(agentMessageEnvelope, vaultKey)
      if (vdk.length !== 32 || agentMessagePrivateKey.length !== 32) {
        throw new Error('Vault Discovery key material has an invalid length')
      }

      for (const agent of pendingAgents) {
        signal.throwIfAborted()
        let material
        try {
          material = await createAgentDiscoveryMaterial(agent, {
            organizationId: vault.organizationId,
            vaultId: vault.id,
          }, {
            vdkVersion: vault.currentKeyEpoch.vdkVersion,
            agentMessageKeyVersion: vault.currentKeyEpoch.agentMessageKeyVersion,
          }, {
            vdk,
            agentMessagePrivateKey,
            agentMessageKeySuiteId: vault.vaultAgentMessageKeySuiteId,
            manifestSigning,
          })
        } catch (error) {
          // An Agent still on a read-only key suite, or without a published signing key, is provisioned later.
          if (isKeyMigrationPending(error) || error instanceof AgentSigningKeyUnavailableError) continue
          throw error
        }
        await provisionAgentDiscovery(vault.id, agent.agentId, material, signal)
      }
    } finally {
      if (vaultKey) wipe(vaultKey)
      if (vdk) wipe(vdk)
      if (agentMessagePrivateKey) wipe(agentMessagePrivateKey)
      wipeVaultSigningKey(manifestSigning)
    }
  }
}

/**
 * Serializes reconciliation across approval, Vault creation and the background
 * provider. A pass queued behind an older one runs afterwards so an Agent that
 * became active during the older snapshot cannot be missed.
 */
export async function reconcileAgentDiscovery(
  memberPrivateKey: Uint8Array,
  signal: AbortSignal,
): Promise<void> {
  while (activeReconciliation) {
    await activeReconciliation.catch(() => undefined)
    signal.throwIfAborted()
  }

  const pass = reconcileAgentDiscoveryPass(memberPrivateKey, signal)
  activeReconciliation = pass
  try {
    await pass
  } finally {
    if (activeReconciliation === pass) activeReconciliation = null
  }
}
