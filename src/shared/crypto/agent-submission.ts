import { AgentSubmissionCryptoError, type AgentSubmissionErrorCode, type MemberSecretV1, type TotpParams } from '@palladin/crypto'
import { ENTRY_TYPE_CREDENTIAL, ENTRY_TYPE_KEY } from '../types/entry-type'
import { defaultAgentVisibilityPolicy, toMemberSecret } from './entry-draft'

export {
  AgentSubmissionCryptoError, APPROVER_MANIFEST_SCHEMA, APPROVER_MANIFEST_SCHEMA_V2, APPROVER_MANIFEST_SCHEMA_V3,
  buildApproverKeySetChange, computeApproverSetDigest, SUBMISSION_SCHEMA, SUBMISSION_SCHEMA_V2, SUBMISSION_SCHEMA_V3,
  openOwnApproverKeys, openSubmissionAsApprover, verifyApproverManifest, verifyApproverManifestChain,
  wipeApproverKeys,
} from '@palladin/crypto'
export type {
  AgentSubmissionErrorCode, ApproverKeySetChangeKind, ApproverKeyWrap, ApproverMemberAuthority, ApproverRecipient,
  OpenedApproverKeys, OrganizationApproverManifest, PinnedApproverManifest, SubmissionApproverAuthority,
} from '@palladin/crypto'
import { urlCredentialHost } from '../lib/credential-host'

// Frozen by palladin-protocol contracts/agent-submission; payload v2 adds typed custom fields, v4 is v2 with any address in `url`.
const SUBMISSION_PAYLOAD_V1_SCHEMA = 'palladin.agent-submission-payload.v1'
const SUBMISSION_PAYLOAD_V2_SCHEMA = 'palladin.agent-submission-payload.v2'
const SUBMISSION_PAYLOAD_V4_SCHEMA = 'palladin.agent-submission-payload.v4'

export const SUBMISSION_KIND = { new: 1, update: 2 } as const
export const SUBMISSION_ENTRY_TYPE = { key: 0, credential: 1, mcp: 5 } as const

export const SUBMISSION_TRANSPORT_FIELDS = [
  'schema', 'contractVersion', 'protocolVersion', 'organizationId', 'submissionId', 'agentId',
  'submissionKind', 'entryType', 'target', 'submissionRevision', 'agentAccessEpoch', 'agentKeyVersion',
  'agentKeyFingerprint', 'approverKeyVersion', 'approverMessageKeyFingerprint', 'approverManifestRevision',
  'encodedPayload', 'encodedAgentWrappedDek', 'encodedApproverWrappedDek', 'agentSignature',
] as const
export const SUBMISSION_IDENTITY_FIELDS = [
  'contractVersion', 'protocolVersion', 'organizationId', 'submissionId', 'agentId', 'submissionKind',
  'entryType', 'target',
] as const
export const SUBMISSION_LIMITS = {
  labelUtf8Bytes: 256,
  usernameUtf8Bytes: 1024,
  passwordUtf8Bytes: 4096,
  keyValueUtf8Bytes: 16384,
  urlUtf8Bytes: 2048,
  notesUtf8Bytes: 8192,
  payloadPlaintextBytes: 32768,
} as const
export interface AgentSubmissionTarget {
  kind: string
  suggestedVaultId?: string
  vaultId?: string
  entryId?: string
  expectedEntryRevision?: string
}

export interface AgentEntrySubmission {
  schema: string
  contractVersion: number
  protocolVersion: number
  organizationId: string
  submissionId: string
  agentId: string
  submissionKind: number
  entryType: number
  target: AgentSubmissionTarget
  submissionRevision: string
  agentAccessEpoch: string
  agentKeyVersion: number
  agentKeyFingerprint: string
  approverKeyVersion: number
  approverMessageKeyFingerprint: string
  approverManifestRevision: string
  encodedPayload: string
  encodedAgentWrappedDek: string
  encodedApproverWrappedDek: string
  agentSignature: string
  /** Successor (v2, v3) only. */
  agentWrappedDekSuiteId?: string
  approverWrappedDekSuiteId?: string
  /** Hybrid (v3) only: the Agent signing key that signed the submission. */
  signatureSuiteId?: string
  agentSigningKeyVersion?: number
}

export type SubmissionContentField = 'value' | 'username' | 'password' | 'url' | 'notes'

export interface AgentSubmissionPayload {
  schema: string
  identity: Record<string, unknown>
  label?: string
  description?: string
  content: Partial<Record<SubmissionContentField, string>> & { customFields?: SubmissionCustomField[] }
}

export type SubmissionCustomField =
  | { id: string; label?: string; type: 'text' | 'multiline' | 'concealed'; value: string }
  | { id: string; label?: string; type: 'totp'; value: TotpParams }

function fail(code: AgentSubmissionErrorCode): never {
  throw new AgentSubmissionCryptoError(code)
}

export function submissionIdentity(submission: AgentEntrySubmission): Record<string, unknown> {
  return Object.fromEntries(SUBMISSION_IDENTITY_FIELDS.map((key) => [key, submission[key]]))
}

export function submissionKindName(kind: number): 'new' | 'update' | null {
  return kind === SUBMISSION_KIND.new ? 'new' : kind === SUBMISSION_KIND.update ? 'update' : null
}

export function submissionEntryTypeName(entryType: number): 'key' | 'credential' | null {
  return entryType === SUBMISSION_ENTRY_TYPE.key ? 'key'
    : entryType === SUBMISSION_ENTRY_TYPE.credential ? 'credential' : null
}

/**
 * Secrets enter the Entry exactly as the Agent sent them. Vault protocol 2 fails
 * closed on non-NFC MemberSecret strings (vault-v2 README, `normalizedString` in
 * the MemberSecret schema), so such a submission is refused rather than altered.
 */
function assertNfcSecrets(content: AgentSubmissionPayload['content']): void {
  for (const value of Object.values(content)) {
    if (typeof value === 'string' && value !== value.normalize('NFC')) fail('secret-not-nfc')
  }
}

/** Builds a complete new Entry with the canonical default Agent Visibility Policy. */
function newEntrySecretFromV1Submission(payload: AgentSubmissionPayload, label: string): MemberSecretV1 {
  const type = submissionEntryTypeName(payload.identity.entryType as number)
  const content = payload.content
  assertNfcSecrets(content)
  const name = label.trim()
  if (!name) fail('missing-field')
  if (type === 'credential') {
    return toMemberSecret({
      label: name, agentLabel: name, type: ENTRY_TYPE_CREDENTIAL,
      payload: {
        type: ENTRY_TYPE_CREDENTIAL, username: content.username ?? '', password: content.password ?? '',
        url: content.url, notes: content.notes, fields: [],
      },
      policy: defaultAgentVisibilityPolicy(ENTRY_TYPE_CREDENTIAL),
    })
  }
  if (type === 'key') {
    return toMemberSecret({
      label: name, agentLabel: name, type: ENTRY_TYPE_KEY,
      payload: { type: ENTRY_TYPE_KEY, value: content.value ?? '', url: content.url, notes: content.notes, fields: [] },
      policy: defaultAgentVisibilityPolicy(ENTRY_TYPE_KEY),
    })
  }
  fail('unsupported-entry-type')
}

/**
 * Applies only the fields present in an update submission to the decrypted
 * target revision. Custom fields, TOTP and the Agent Visibility Policy of
 * existing fields are never changed.
 */
function mergeV1SubmissionUpdate(
  current: MemberSecretV1,
  payload: AgentSubmissionPayload,
  label?: string,
): MemberSecretV1 {
  const type = submissionEntryTypeName(payload.identity.entryType as number)
  if (type !== current.entryType) fail('entry-type-mismatch')
  const content = payload.content
  assertNfcSecrets(content)
  const memberLabel = label?.trim() ? label.trim().normalize('NFC') : current.memberLabel
  if (current.entryType === 'credential') {
    const url = 'url' in content ? content.url! : current.content.url
    return {
      ...current,
      memberLabel,
      content: {
        ...current.content,
        password: content.password ?? current.content.password,
        username: content.username ?? current.content.username,
        url,
        urlDomain: 'url' in content ? urlCredentialHost(url) : current.content.urlDomain,
        notes: 'notes' in content ? content.notes! : current.content.notes,
      },
    }
  }
  if (current.entryType === 'key') {
    const addsUrl = 'url' in content && !('key.url' in current.agentFieldAccess)
    return {
      ...current,
      memberLabel,
      // The schema requires a key.url entry once a URL exists; a submission never widens Agent access.
      agentFieldAccess: addsUrl ? { ...current.agentFieldAccess, 'key.url': 'never' } : current.agentFieldAccess,
      content: {
        ...current.content,
        value: content.value ?? current.content.value,
        url: 'url' in content ? content.url! : current.content.url,
        notes: 'notes' in content ? content.notes! : current.content.notes,
      },
    }
  }
  fail('entry-type-mismatch')
}

/** Additive payload v2: stable-ID upserts, no deletion and no permission widening. */
function applyV2Fields(secret: MemberSecretV1, payload: AgentSubmissionPayload): MemberSecretV1 {
  const fields = secret.content.customFields.map(field => ({ ...field }))
  const access = { ...secret.agentFieldAccess }
  if (secret.entryType === 'key' && typeof secret.content.url === 'string') access['key.url'] ??= 'never'
  for (const proposed of payload.content.customFields ?? []) {
    const index = fields.findIndex(field => field.id === proposed.id)
    const existing = fields[index]
    if (existing && existing.type !== proposed.type) fail('invalid-field')
    const label = proposed.label ?? existing?.label
    if (!label) fail('missing-field')
    const next = { ...proposed, label }
    if (existing) fields[index] = next
    else { fields.push(next); access[proposed.id] = 'never' }
  }
  return { ...secret, description: payload.description ?? secret.description,
    agentFieldAccess: access, content: { ...secret.content, customFields: fields } } as MemberSecretV1
}

/** Payloads whose description, custom fields and sparse content add to an Entry. */
export function isAdditiveSubmission({ schema }: Pick<AgentSubmissionPayload, 'schema'>): boolean {
  return schema === SUBMISSION_PAYLOAD_V2_SCHEMA || schema === SUBMISSION_PAYLOAD_V4_SCHEMA
}

function assertKnownSchema(payload: AgentSubmissionPayload): void {
  if (payload.schema !== SUBMISSION_PAYLOAD_V1_SCHEMA && !isAdditiveSubmission(payload)) fail('unsupported-version')
}

export function newEntrySecretFromSubmission(payload: AgentSubmissionPayload, label: string): MemberSecretV1 {
  assertKnownSchema(payload)
  if (!isAdditiveSubmission(payload)) return newEntrySecretFromV1Submission(payload, label)
  if (!submissionCanCreateEntry(payload)) fail('missing-field')
  return applyV2Fields(newEntrySecretFromV1Submission(payload, label), payload)
}

export function mergeSubmissionUpdate(current: MemberSecretV1, payload: AgentSubmissionPayload, label?: string): MemberSecretV1 {
  assertKnownSchema(payload)
  if (!isAdditiveSubmission(payload)) return mergeV1SubmissionUpdate(current, payload, label)
  return applyV2Fields(mergeV1SubmissionUpdate(current, payload, label), payload)
}

/** Sparse updates can only be saved as new when all required values and labels exist. */
export function submissionCanCreateEntry(payload: AgentSubmissionPayload): boolean {
  if (!isAdditiveSubmission(payload)) return true
  return Boolean(payload.identity.entryType === 1 ? payload.content.username && payload.content.password : payload.content.value)
    && (payload.content.customFields ?? []).every(field => Boolean(field.label))
}
