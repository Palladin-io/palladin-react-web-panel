import { buildGrantEnvelope, grantDeliveryPolicy } from '../../shared/crypto/grant-envelope'
import { randomUuid } from '../../shared/crypto/random-uuid'
import type { GrantFieldSelection } from '../../shared/types/grant-field-selection'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { memberKeyFor, useAuthStore } from '../auth'
import { openMemberSecret } from '../../shared/crypto/entry-protocol'
import {
  listGrantableFields, grantPayloadPolicyFieldId, wipeVaultSigningKey,
  buildAgentWrappedVaultKey, KEY_WRAPPER_SUITE, type SecretKeyHandle } from '@palladin/crypto'
import { openMemberVaultKey } from '../../shared/crypto/vault-protocol'
import { loadOwnedVaultSigningKey } from '../vaults/signing-key-migration/vault-signing-key-migration'
import { getCanonicalEntry } from '../vaults/api/vault-api'
import { getEncryptedVault } from '../vaults/sync/member-sync-api'
import { useMemberSyncStore } from '../../shared/stores/member-sync-store'
import {
  GRANT_TYPE_FULL,
  GRANT_TYPE_SCRIPT_EXECUTION,
  createFullGrant,
  createGranularGrant,
  createScriptExecutionGrant,
  isCreatableGrantType,
  type CreateFullGrantBody,
  type CreateGranularGrantBody,
  type CreateScriptExecutionGrantBody,
  type GrantType,
} from './api/org-grants-api'
import type { GrantPolicyBody } from './grant-policy'
import {
  GRANT_METHOD_EXEC,
  grantMethodsFromMask,
  grantMethodsMask,
  PASSKEY_GRANT_METHODS,
  serializeGrantMethods,
  type GrantMethod,
} from './grant-methods'
import { MissingGrantMaterialError, VaultLockedError } from './use-approve-grant'
import { GRANT_MUTATION_INVALIDATION_KEYS } from './query-keys'
import { buildCompleteScriptExecutionPackage } from '../vaults/script-execution-package'
import { ENTRY_TYPE_CREDIT_CARD, normalizeEntryType } from '../../shared/types/entry-type'
import { releaseKey } from '../../shared/crypto/key-lifetime'

export interface CreateGrantInput {
  vaultId: string
  agentId: string
  agentPublicKey: string | null | undefined
  /** Suite of the Agent's published encryption key; absent means the legacy suite. */
  agentKeySuiteId?: string | null
  recipientAgentKeyVersion: number | null | undefined
  agentAccessEpoch: number | null | undefined
  type: GrantType
  entryId?: string
  fieldSelection?: GrantFieldSelection
  reviewedScriptRevision?: string
  policy: GrantPolicyBody
  methods: GrantMethod[]
}

function assertCurrentUnlockSession(privateKey: SecretKeyHandle): void {
  if (useAuthStore.getState().privateKey !== privateKey) throw new VaultLockedError()
}

export function useCreateGrant() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({
      vaultId,
      agentId,
      agentPublicKey,
      agentKeySuiteId,
      recipientAgentKeyVersion,
      agentAccessEpoch,
      type,
      entryId,
      reviewedScriptRevision,
      fieldSelection = { mode: 'all' },
      policy,
      methods,
    }: CreateGrantInput) => {
      if (!isCreatableGrantType(type)) throw new MissingGrantMaterialError()
      const privateKey = useAuthStore.getState().privateKey
      if (!privateKey) throw new VaultLockedError()
      const requestedMethods = grantMethodsMask(methods)
      if (requestedMethods === 0) throw new MissingGrantMaterialError()
      const grantId = randomUuid()

      if (!agentPublicKey || !recipientAgentKeyVersion || !agentAccessEpoch
        || (type !== GRANT_TYPE_FULL && !entryId)) {
        throw new MissingGrantMaterialError()
      }

      const vault = await getEncryptedVault(vaultId)
      const vaultKey = await openMemberVaultKey(vault.memberVaultKey, memberKeyFor(privateKey))
      try {
        if (type === GRANT_TYPE_FULL) {
          assertCurrentUnlockSession(privateKey)
          const { vault: signingVault, signing } = await loadOwnedVaultSigningKey(vaultId, vaultKey, privateKey)
          let agentWrappedVaultKey
          try {
            agentWrappedVaultKey = await buildAgentWrappedVaultKey({
              vaultKey,
              organizationId: signingVault.organizationId,
              vaultId,
              grantId,
              agentId,
              agentAccessEpoch,
              vaultKeyVersion: signingVault.currentKeyEpoch.vaultKeyVersion,
              recipientAgentKeyVersion,
              agentPublicKey,
              agentKeySuiteId: agentKeySuiteId ?? KEY_WRAPPER_SUITE.legacy,
              vaultSigning: signing,
            })
          } finally {
            wipeVaultSigningKey(signing)
          }
          const body: CreateFullGrantBody = {
            grantId,
            agentId,
            agentWrappedVaultKey,
            ...policy,
            methods: serializeGrantMethods(methods),
          }
          assertCurrentUnlockSession(privateKey)
          await createFullGrant(vaultId, body)
          return
        }

        if (type === GRANT_TYPE_SCRIPT_EXECUTION) {
          if (methods.length !== 1 || methods[0] !== GRANT_METHOD_EXEC
            || !entryId || !reviewedScriptRevision) {
            throw new MissingGrantMaterialError()
          }
          const { signing } = await loadOwnedVaultSigningKey(vaultId, vaultKey, privateKey)
          let scriptPackage
          try {
            scriptPackage = await buildCompleteScriptExecutionPackage({
              organizationId: vault.organizationId,
              vaultId,
              scriptEntryId: entryId,
              agentId,
              agentAccessEpoch,
              grantId,
              packageRevision: '1',
              recipientAgentKeyVersion,
              agentPublicKey,
              agentKeySuiteId: agentKeySuiteId ?? KEY_WRAPPER_SUITE.legacy,
              vaultKey,
              vaultSigning: signing,
            })
          } finally {
            wipeVaultSigningKey(signing)
          }
          if (scriptPackage.scriptRevision !== reviewedScriptRevision) {
            throw new MissingGrantMaterialError()
          }
          const body: CreateScriptExecutionGrantBody = {
            grantId,
            agentId,
            scriptPackage,
            ...policy,
            methods: serializeGrantMethods([GRANT_METHOD_EXEC]),
          }
          assertCurrentUnlockSession(privateKey)
          await createScriptExecutionGrant(vaultId, entryId, body)
          return
        }

        const syncedVault = useMemberSyncStore.getState().vaults.get(vaultId)
        if (!syncedVault || syncedVault.status !== 'ready') throw new MissingGrantMaterialError()

        const granularEntryId = entryId!
        const detail = await getCanonicalEntry(vaultId, granularEntryId)
        const memberSecret = await openMemberSecret(detail.entryKey, detail.memberSecret, vaultKey, {
          organizationId: detail.organizationId, vaultId, entryId: granularEntryId,
          revision: detail.currentRevision,
        })
        if (normalizeEntryType(memberSecret.entryType) === ENTRY_TYPE_CREDIT_CARD) {
          throw new MissingGrantMaterialError()
        }
        const approvedMethods = requestedMethods
        // A passkey Grant is exactly Inject over the whole passkey; the core refuses anything else too.
        if (memberSecret.entryType === 'passkey'
          && (approvedMethods !== grantMethodsMask(PASSKEY_GRANT_METHODS) || fieldSelection.mode !== 'all')) {
          throw new MissingGrantMaterialError()
        }
        const grantableFieldIds = listGrantableFields(memberSecret).map((field) => field.id)
        const selectedFieldIds = fieldSelection.mode === 'selected'
          ? fieldSelection.fieldIds.map((id) => grantPayloadPolicyFieldId(memberSecret.entryType, id)) : []
        if (new Set(selectedFieldIds).size !== selectedFieldIds.length) throw new MissingGrantMaterialError()
        const approvedFieldIds = fieldSelection.mode === 'all' ? grantableFieldIds
          : selectedFieldIds.filter((id) => grantableFieldIds.includes(id))
        if (approvedMethods === 0 || approvedFieldIds.length === 0) {
          throw new MissingGrantMaterialError()
        }
        const envelope = await buildGrantEnvelope({
          secret: memberSecret,
          agentPublicKey,
          agentKeySuiteId: agentKeySuiteId ?? KEY_WRAPPER_SUITE.legacy,
          organizationId: detail.organizationId, vaultId, grantId, agentId, entryId: granularEntryId,
          entryRevision: detail.currentRevision, grantEnvelopeRevision: '1', grantKeyVersion: 1,
          memberKeyGeneration: vault.memberKeyGeneration, recipientKeyVersion: recipientAgentKeyVersion,
          approvedMethods, approvedFieldIds,
          deliveryPolicy: grantDeliveryPolicy(detail.deliveryPolicy),
          ...policy, ...('queryLimit' in policy ? { remainingUses: policy.queryLimit } : {}),
        })

        const body: CreateGranularGrantBody = {
          grantId,
          agentId,
          grantEntry: envelope,
          fieldSelectionMode: fieldSelection.mode,
          ...policy,
          methods: serializeGrantMethods(grantMethodsFromMask(approvedMethods)),
        }
        assertCurrentUnlockSession(privateKey)
        await createGranularGrant(vaultId, granularEntryId, body)
      } finally {
        releaseKey(vaultKey)
      }
    },
    onSuccess: () => {
      for (const queryKey of GRANT_MUTATION_INVALIDATION_KEYS) {
        queryClient.invalidateQueries({ queryKey })
      }
    },
  })
}
