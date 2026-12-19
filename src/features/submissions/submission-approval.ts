import {
  mergeSubmissionUpdate,
  newEntrySecretFromSubmission,
  type AgentSubmissionPayload,
} from '../../shared/crypto/agent-submission'
import { openMemberSecret } from '../../shared/crypto/entry-protocol'
import { sealEntryShareCopy } from '../../shared/crypto/entry-share-copy-encryption'
import { listGrantableFields, parsePublicAssetIconReference, type MemberSecretV1, KEY_WRAPPER_SUITE, type SecretKeyHandle } from '@palladin/crypto'
import { buildGranularGrantEnvelope } from '../../shared/crypto/grant-envelope'
import { randomUuid } from '../../shared/crypto/random-uuid'
import { openVaultProjection } from '../../shared/crypto/vault-protocol'
import { organizationIdFromAccessToken } from '../../shared/lib/organization-scope'
import { memberKeyFor, useAuthStore } from '../auth'
import { GRANT_METHOD_INJECT, grantMethodsMask, serializeGrantMethods } from '../grants/grant-methods'
import { getCanonicalEntry, issueEntryCreationChallenge } from '../vaults/api/vault-api'
import { getEncryptedVault } from '../vaults/sync/member-sync-api'
import { prepareCanonicalEntryUpdate } from '../vaults/use-update-canonical-entry'
import {
  approveSubmissionAsNewEntry,
  approveSubmissionAsUpdate,
  type ApproveSubmissionResponse,
  type SubmissionGrantBody,
} from './api/submissions-api'
import { releaseKey } from '../../shared/crypto/key-lifetime'

export class SubmissionApprovalLockedError extends Error {
  constructor() {
    super('Vault lock session changed')
    this.name = 'SubmissionApprovalLockedError'
  }
}

export class SubmissionTargetMismatchError extends Error {
  constructor() {
    super('The Vault or Entry response does not match the signed target and authenticated organization')
    this.name = 'SubmissionTargetMismatchError'
  }
}

export class StaleSubmissionTargetError extends Error {
  constructor() {
    super('The target Entry moved past the submission revision')
    this.name = 'StaleSubmissionTargetError'
  }
}

/** The submitting Agent's current authoritative recipient key and its published suite. */
export interface SubmissionGrantRecipient {
  agentId: string
  publicKey: string
  /** Absent means the legacy suite (recipient-key-publication v1). */
  publicKeySuiteId?: string | null
  recipientKeyVersion: number
}

const DEFAULT_METHODS = [GRANT_METHOD_INJECT]

async function buildDefaultGrant(
  secret: MemberSecretV1,
  agent: SubmissionGrantRecipient,
  scope: { organizationId: string; vaultId: string; entryId: string; entryRevision: string; memberKeyGeneration: number },
): Promise<SubmissionGrantBody> {
  const grantId = randomUuid()
  const approvedFieldIds = listGrantableFields(secret).map((field) => field.id)
  if (approvedFieldIds.length === 0) throw new Error('The Entry has no grantable field')
  const grantEntry = await buildGranularGrantEnvelope({
    secret,
    agentPublicKey: agent.publicKey,
    agentKeySuiteId: agent.publicKeySuiteId ?? KEY_WRAPPER_SUITE.legacy,
    organizationId: scope.organizationId,
    vaultId: scope.vaultId,
    grantId,
    agentId: agent.agentId,
    entryId: scope.entryId,
    entryRevision: scope.entryRevision,
    grantEnvelopeRevision: '1',
    grantKeyVersion: 1,
    memberKeyGeneration: scope.memberKeyGeneration,
    recipientKeyVersion: agent.recipientKeyVersion,
    approvedMethods: grantMethodsMask(DEFAULT_METHODS),
    approvedFieldIds,
  })
  return {
    grantId,
    vaultId: scope.vaultId,
    entryId: scope.entryId,
    agentId: agent.agentId,
    grantEntry,
    fieldSelectionMode: 'all',
    methods: serializeGrantMethods(DEFAULT_METHODS),
  }
}

/** Independent authority for key use: the JWT organization and principal plus the in-memory Member key. */
export function currentAuthority(): { privateKey: SecretKeyHandle; organizationId: string; memberId: string } {
  const { privateKey, accessToken, userId } = useAuthStore.getState()
  const organizationId = organizationIdFromAccessToken(accessToken)
  if (!privateKey || !organizationId || !userId) throw new SubmissionApprovalLockedError()
  return { privateKey, organizationId, memberId: userId }
}

export function assertSession(privateKey: SecretKeyHandle): void {
  if (useAuthStore.getState().privateKey !== privateKey) throw new SubmissionApprovalLockedError()
}

export interface ApproveAsNewEntryInput {
  submissionId: string
  vaultId: string
  payload: AgentSubmissionPayload
  label: string
  /** Public website icon shown during review; only a public-asset reference is stored. */
  iconReference?: string
  /** Absent when the Agent is inactive or existing access already covers the target. */
  agent?: SubmissionGrantRecipient
}

export async function approveAsNewEntry(input: ApproveAsNewEntryInput): Promise<ApproveSubmissionResponse> {
  const { privateKey, organizationId, memberId } = currentAuthority()
  const websiteIcon = parsePublicAssetIconReference(input.iconReference)
  const secret = websiteIcon
    ? { ...newEntrySecretFromSubmission(input.payload, input.label), icon: websiteIcon }
    : newEntrySecretFromSubmission(input.payload, input.label)
  const [vault, challenge] = await Promise.all([
    getEncryptedVault(input.vaultId),
    issueEntryCreationChallenge(input.vaultId),
  ])
  // Same binding as saving a shared copy: the Vault response must be the selected Vault in the JWT
  // organization with current key coordinates, and the Member wrapper must address this principal.
  const material = await sealEntryShareCopy(secret, vault,
    { organizationId, memberId, vaultId: input.vaultId, entryId: challenge.entryId }, memberKeyFor(privateKey), new AbortController().signal)
  const grant = input.agent ? await buildDefaultGrant(secret, input.agent, {
    organizationId, vaultId: input.vaultId, entryId: challenge.entryId, entryRevision: '1',
    memberKeyGeneration: vault.memberKeyGeneration,
  }) : undefined
  assertSession(privateKey)
  return approveSubmissionAsNewEntry(input.submissionId, {
    vaultId: input.vaultId,
    entry: { vaultId: input.vaultId, entryId: challenge.entryId, deliveryPolicy: 'standard', ...material },
    ...(grant ? { grant } : {}),
  })
}

export interface ApproveAsUpdateInput {
  submissionId: string
  vaultId: string
  entryId: string
  expectedEntryRevision: string
  payload: AgentSubmissionPayload
  label?: string
  agent?: SubmissionGrantRecipient
}

export async function approveAsUpdate(input: ApproveAsUpdateInput): Promise<ApproveSubmissionResponse> {
  const { privateKey, organizationId, memberId } = currentAuthority()
  const [detail, vault] = await Promise.all([
    getCanonicalEntry(input.vaultId, input.entryId),
    getEncryptedVault(input.vaultId),
  ])
  // The signed target and the JWT organization are the authority; both responses must match them.
  if (detail.organizationId !== organizationId || detail.vaultId !== input.vaultId || detail.id !== input.entryId
    || vault.id !== input.vaultId || vault.organizationId !== organizationId) throw new SubmissionTargetMismatchError()
  // The backend rejects a moved target too; failing here avoids opening keys for a stale revision.
  if (detail.currentRevision !== input.expectedEntryRevision) throw new StaleSubmissionTargetError()
  const { vaultKey } = await openVaultProjection(vault, memberKeyFor(privateKey), memberId)
  let current: MemberSecretV1
  try {
    current = await openMemberSecret(detail.entryKey, detail.memberSecret, vaultKey, {
      organizationId, vaultId: input.vaultId, entryId: input.entryId, revision: detail.currentRevision,
    })
  } finally {
    releaseKey(vaultKey)
  }
  const next = mergeSubmissionUpdate(current, input.payload, input.label)
  const prepared = await prepareCanonicalEntryUpdate(input.vaultId, {
    detail,
    vault,
    previousCanonicalMemberSecret: current,
    nextCanonicalMemberSecret: next,
  }, input.entryId)
  const grant = input.agent ? await buildDefaultGrant(prepared.nextSecret, input.agent, {
    organizationId: detail.organizationId, vaultId: input.vaultId, entryId: input.entryId,
    entryRevision: prepared.nextRevision, memberKeyGeneration: prepared.memberKeyGeneration,
  }) : undefined
  assertSession(privateKey)
  return approveSubmissionAsUpdate(input.submissionId, {
    entry: { vaultId: input.vaultId, entryId: input.entryId, ...prepared.material },
    ...(grant ? { grant } : {}),
  })
}
