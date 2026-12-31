import { isTotpField, type CustomField, type EntryPlaintext, type ScriptRef } from '../../features/vaults/types'
import {
  SIGN_IN_FIELD_TYPE, SIGN_IN_FIELD_TYPE_V2, defaultCredentialAgentFieldAccess, signInAllowedAccess,
  signInV2AllowedAccess, parseOtpauthUri, formatOtpauthUri, encodeMemberSecret, parsePublicAssetIconReference,
  publicAssetIconReference, type AgentFieldAccess, type MemberSecretV1,
} from '@palladin/crypto'
import { ENTRY_TYPE_BANK_ACCOUNT, ENTRY_TYPE_CREDENTIAL, ENTRY_TYPE_CREDIT_CARD, ENTRY_TYPE_KEY, ENTRY_TYPE_PASSKEY, ENTRY_TYPE_SCRIPT, type EntryType } from '../types/entry-type'
import { urlCredentialHost } from '../lib/credential-host'

export interface AgentVisibilityPolicy {
  discoverable: boolean
  fields: Record<string, AgentFieldAccess>
}

export interface EntryDraft {
  memberLabel: string; agentLabel: string; description?: string; iconReference?: string; color?: string
  entryType: EntryType; content: EntryPlaintext; policy: AgentVisibilityPolicy
}

export interface MemberSecretView {
  memberLabel: string; agentLabel: string; description?: string; iconReference?: string; color?: string
  entryType: EntryType; content: EntryPlaintext; agentVisibilityPolicy: AgentVisibilityPolicy
}

export type { AgentFieldAccess }

const DISCOVERY_OR_NEVER = ['never', 'discovery'] as const
const VALUE_OR_NEVER = ['never', 'onGrantValue'] as const
const RUNTIME_OR_NEVER = ['never', 'onGrantRuntime'] as const

export function allowedAgentFieldAccess(
  type: EntryType, fieldId: string, customType?: CustomField['type'], customValue?: unknown,
): readonly AgentFieldAccess[] {
  if (type === ENTRY_TYPE_BANK_ACCOUNT) return ['never']
  if (fieldId === ENTRY_FIELD.agentLabel || fieldId === ENTRY_FIELD.description) return DISCOVERY_OR_NEVER
  if (type === ENTRY_TYPE_CREDIT_CARD || type === ENTRY_TYPE_PASSKEY) return ['never']
  if (fieldId === ENTRY_FIELD.notes) return type === 2 ? RUNTIME_OR_NEVER : VALUE_OR_NEVER
  if (fieldId === ENTRY_FIELD.totp || customType === 'totp') return ['never', 'onGrantDerived']
  if (fieldId.startsWith('custom:')) {
    if (customType === SIGN_IN_FIELD_TYPE || customType === SIGN_IN_FIELD_TYPE_V2) return signInFieldAccess(type, customValue, customType, fieldId)
    if (customType !== undefined && !isStandardValueField(customType)) return ['never']
    return type === 2 ? RUNTIME_OR_NEVER : ['never', 'discovery', 'onGrantValue']
  }
  if (type === ENTRY_TYPE_KEY && fieldId === ENTRY_FIELD.value) return VALUE_OR_NEVER
  if (type === ENTRY_TYPE_CREDENTIAL) {
    if (fieldId === ENTRY_FIELD.username) return ['never', 'discovery', 'onGrantValue']
    if (fieldId === ENTRY_FIELD.urlDomain) return DISCOVERY_OR_NEVER
    if (fieldId === ENTRY_FIELD.url || fieldId === ENTRY_FIELD.password) return VALUE_OR_NEVER
  }
  if (type === 2) {
    if (fieldId === ENTRY_FIELD.interpreter) return DISCOVERY_OR_NEVER
    if (fieldId === ENTRY_FIELD.script || fieldId === ENTRY_FIELD.refs) return RUNTIME_OR_NEVER
  }
  return ['never']
}

// Canonical policy admits only `never` for other non-standard custom types.
function isStandardValueField(customType: string): boolean {
  return customType === 'text' || customType === 'multiline' || customType === 'concealed'
}

/** A sign-in method may reach Discovery only on a Credential with a well-formed value — never a grant. */
export function signInFieldAccess(type: EntryType, value: unknown, fieldType: string = SIGN_IN_FIELD_TYPE, fieldId = ''): readonly AgentFieldAccess[] {
  const entryType = type === ENTRY_TYPE_CREDENTIAL ? 'credential' : 'other'
  return (fieldType === SIGN_IN_FIELD_TYPE_V2 ? signInV2AllowedAccess : signInAllowedAccess)(entryType, { id: fieldId, type: fieldType, value }) as readonly AgentFieldAccess[]
}

/** Default for a newly written sign-in method: Discovery iff the service Credential is discoverable. */
function newSignInAccess(type: EntryType, value: unknown, discoverable: boolean, fieldType: string = SIGN_IN_FIELD_TYPE, fieldId = ''): AgentFieldAccess {
  return discoverable && signInFieldAccess(type, value, fieldType, fieldId).includes('discovery') ? 'discovery' : 'never'
}

function withNonStandardFieldDefaults(
  type: EntryType, policy: AgentVisibilityPolicy, fields: CustomField[],
): AgentVisibilityPolicy {
  for (const field of fields) {
    if (field.type === 'totp' || isStandardValueField(field.type)) continue
    policy.fields[field.id.startsWith('custom:') ? field.id : `custom:${field.id}`] = (field.type === SIGN_IN_FIELD_TYPE || field.type === SIGN_IN_FIELD_TYPE_V2)
      ? newSignInAccess(type, field.value, policy.discoverable, field.type, field.id.startsWith('custom:') ? field.id : `custom:${field.id}`)
      : 'never'
  }
  return policy
}

export function defaultAgentVisibilityPolicy(type: EntryType, fields: CustomField[] = []): AgentVisibilityPolicy {
  if (type === ENTRY_TYPE_CREDENTIAL) {
    const defaults = defaultCredentialAgentFieldAccess(fields)
    const policy: AgentVisibilityPolicy = { discoverable: true, fields: {} }
    for (const [id, access] of Object.entries(defaults)) {
      if (['memberLabel', 'entryType', 'icon', 'color'].includes(id)) continue
      policy.fields[id.replace(/^credential\./, '')] = access
    }
    return withNonStandardFieldDefaults(type, policy, fields)
  }
  if (type === ENTRY_TYPE_BANK_ACCOUNT) return { discoverable: false, fields: Object.fromEntries([
    ENTRY_FIELD.agentLabel, ENTRY_FIELD.description, ENTRY_FIELD.notes,
    ENTRY_FIELD.iban, ENTRY_FIELD.accountHolder, ENTRY_FIELD.bankName, ENTRY_FIELD.bic,
    ...fields.map((field) => field.id.startsWith('custom:') ? field.id : `custom:${field.id}`),
  ].map((id) => [id, 'never' as const])) }
  const neverGranted = type === ENTRY_TYPE_CREDIT_CARD || type === ENTRY_TYPE_PASSKEY
  const policy: AgentVisibilityPolicy = { discoverable: true, fields: {
    agentLabel: 'discovery', description: type === 2 ? 'discovery' : 'never',
    notes: type === 2 || neverGranted ? 'never' : 'onGrantValue',
  } }
  if (type === ENTRY_TYPE_KEY) Object.assign(policy.fields, {
    value: 'onGrantValue', url: 'onGrantValue',
  })
  else if (type === ENTRY_TYPE_CREDIT_CARD) Object.assign(policy.fields, {
    cardholderName: 'never', cardNumber: 'never', expiryMonth: 'never',
    expiryYear: 'never', billingAddress: 'never',
  })
  else if (type === 2) Object.assign(policy.fields, { interpreter: 'discovery', script: 'onGrantRuntime', refs: 'onGrantRuntime' })
  for (const field of fields) policy.fields[`custom:${field.id}`] = field.type === 'totp'
    ? neverGranted ? 'never' : 'onGrantDerived'
    : neverGranted ? 'never' : type === 2 ? 'onGrantRuntime' : 'onGrantValue'
  return withNonStandardFieldDefaults(type, policy, fields)
}

export const ENTRY_FIELD = {
  agentLabel: 'agentLabel', description: 'description', value: 'value', username: 'username',
  password: 'password', url: 'url', urlDomain: 'urlDomain', notes: 'notes', totp: 'totp',
  interpreter: 'interpreter', script: 'script', refs: 'refs',
  cardholderName: 'cardholderName', cardNumber: 'cardNumber', expiryMonth: 'expiryMonth',
  expiryYear: 'expiryYear', billingAddress: 'billingAddress',
  iban: 'iban', accountHolder: 'accountHolder', bankName: 'bankName', bic: 'bic',
} as const

const FIELD_ID: Record<string, string> = {
  value: 'key.value', username: 'credential.username', password: 'credential.password',
  url: 'credential.url', urlDomain: 'credential.urlDomain', totp: 'credential.totp',
  notes: 'notes',
  interpreter: 'script.interpreter', script: 'script.source', refs: 'script.refs',
  cardholderName: 'creditCard.cardholderName', cardNumber: 'creditCard.cardNumber',
  expiryMonth: 'creditCard.expiryMonth', expiryYear: 'creditCard.expiryYear',
  billingAddress: 'creditCard.billingAddress',
  iban: 'bankAccount.iban', accountHolder: 'bankAccount.accountHolder',
  bankName: 'bankAccount.bankName', bic: 'bankAccount.bic',
}

export function canonicalCustomFields(fields: CustomField[] | undefined) {
  return (fields ?? []).map((field) => ({
    id: field.id.startsWith('custom:') ? field.id : `custom:${field.id}`,
    label: field.label.normalize('NFC'), type: field.type.normalize('NFC'),
    value: isTotpField(field)
      ? Object.fromEntries(Object.entries(field.value).filter(([, value]) => value !== undefined))
      : field.value,
  }))
}

function fieldPolicy(
  type: EntryType,
  policy: AgentVisibilityPolicy,
  payload: EntryPlaintext,
): Record<string, AgentFieldAccess> {
  const mapped: Record<string, AgentFieldAccess> = {
    memberLabel: 'never', agentLabel: policy.discoverable ? 'discovery' : 'never',
    description: policy.fields.description ?? 'never', icon: 'never', color: 'never',
    entryType: policy.discoverable ? 'discovery' : 'never', notes: policy.fields.notes ?? 'never',
  }
  for (const [id, access] of Object.entries(policy.fields)) {
    // Custom keys are emitted only for fields still in the payload (below); a removed field must not leave a stale key.
    if (id.startsWith('custom:')) continue
    if (type === ENTRY_TYPE_KEY && id === 'url'
      && (payload.type !== ENTRY_TYPE_KEY || !payload.url)) continue
    const canonicalId = type === ENTRY_TYPE_KEY && id === 'url' ? 'key.url' : FIELD_ID[id] ?? id
    mapped[canonicalId] = access
  }
  for (const field of payload.fields ?? []) {
    const id = field.id.startsWith('custom:') ? field.id : `custom:${field.id}`
    mapped[id] = policy.fields[id] ?? policy.fields[`custom:${field.id}`] ?? 'never'
  }
  if (type === ENTRY_TYPE_KEY) {
    mapped['key.value'] ??= 'never'
    if (payload.type === ENTRY_TYPE_KEY && payload.url) mapped['key.url'] ??= 'never'
  }
  else if (type === ENTRY_TYPE_CREDENTIAL) {
    for (const id of ['credential.username', 'credential.password', 'credential.url', 'credential.urlDomain', 'credential.totp']) mapped[id] ??= 'never'
  } else if (type === ENTRY_TYPE_CREDIT_CARD) {
    delete mapped['creditCard.cvv']
    delete mapped.cvv
    if (payload.type === ENTRY_TYPE_CREDIT_CARD && payload.cvv) mapped['creditCard.cvv'] = 'never'
    for (const id of ['creditCard.cardholderName', 'creditCard.cardNumber', 'creditCard.expiryMonth',
      'creditCard.expiryYear', 'creditCard.billingAddress']) mapped[id] ??= 'never'
  } else if (type === 2) {
    for (const id of ['script.source', 'script.interpreter', 'script.refs']) mapped[id] ??= 'never'
  } else if (type === ENTRY_TYPE_PASSKEY) {
    // The crypto contract's passkey policy: the runtime uses the passkey, an Agent never reads it.
    const shown = policy.discoverable ? 'discovery' : 'never'
    for (const id of ['passkey.rpId', 'passkey.username']) mapped[id] ??= shown
    for (const id of ['passkey.credentialId', 'passkey.rpName', 'passkey.userHandle', 'passkey.userDisplayName',
      'passkey.algorithm', 'passkey.privateKey', 'passkey.createdAt']) mapped[id] ??= 'onGrantRuntime'
    if (payload.type === ENTRY_TYPE_PASSKEY && payload.passkey.fido2Extensions) mapped['passkey.fido2Extensions'] = 'never'
    else delete mapped['passkey.fido2Extensions']
  }
  return mapped
}

function refFieldId(ref: ScriptRef): string {
  return FIELD_ID[ref.field] ?? (ref.field.startsWith('custom:') ? ref.field : `custom:${ref.field}`)
}

function canonicalTotp(uri: string | undefined) {
  if (!uri) return null
  const parsed = parseOtpauthUri(uri)
  if (!parsed || (parsed.digits !== 6 && parsed.digits !== 8)) throw new Error('TOTP must use 6 or 8 digits')
  return { ...parsed, digits: parsed.digits, issuer: parsed.issuer ?? null, account: parsed.account ?? null } as const
}

const LEGACY_FIELD_ID = Object.fromEntries(Object.entries(FIELD_ID).map(([legacy, canonical]) => [canonical, legacy]))

function legacyPolicy(secret: MemberSecretV1): AgentVisibilityPolicy {
  return {
    discoverable: secret.discoverable,
    fields: Object.fromEntries(Object.entries(secret.agentFieldAccess)
      .filter(([id]) => id !== 'memberLabel' && id !== 'icon' && id !== 'color' && id !== 'entryType')
      .map(([id, access]) => [LEGACY_FIELD_ID[id] ?? id, access])),
  }
}

export function legacyCustomFields(secret: MemberSecretV1): CustomField[] {
  return secret.content.customFields.map((field) => ({
    id: field.id.replace(/^custom:/, ''), label: field.label, type: field.type,
    value: field.value as CustomField['value'],
  }))
}

function totpUri(value: Extract<MemberSecretV1, { entryType: 'credential' }>['content']['totp']): string | undefined {
  return value ? formatOtpauthUri(value) : undefined
}

/** New custom fields inherit the creation default for the Entry type; existing restrictions remain authoritative. */
export function withNewCustomFieldPolicy(
  type: EntryType, previous: CustomField[], next: CustomField[], policy: AgentVisibilityPolicy,
): AgentVisibilityPolicy {
  const existing = new Set(previous.map((field) => field.id))
  const added = next.filter((field) => !existing.has(field.id)
    && field.type !== SIGN_IN_FIELD_TYPE && field.type !== SIGN_IN_FIELD_TYPE_V2)
  const defaults = defaultAgentVisibilityPolicy(type, added).fields
  const fields = { ...policy.fields }
  for (const field of added) {
    const id = field.id.startsWith('custom:') ? field.id : `custom:${field.id}`
    fields[id] ??= defaults[id]
  }
  return { ...policy, fields }
}

/** Newly written sign-in methods follow the Credential's discoverability; existing access is kept. */
export function withNewSignInMethodPolicy(
  type: EntryType, previous: CustomField[], next: CustomField[], policy: AgentVisibilityPolicy,
): AgentVisibilityPolicy {
  const existing = new Set(previous.map((field) => field.id))
  const fields = { ...policy.fields }
  for (const field of next) {
    if ((field.type !== SIGN_IN_FIELD_TYPE && field.type !== SIGN_IN_FIELD_TYPE_V2) || existing.has(field.id)) continue
    const id = field.id.startsWith('custom:') ? field.id : `custom:${field.id}`
    fields[id] ??= newSignInAccess(type, field.value, policy.discoverable, field.type, field.id.startsWith('custom:') ? field.id : `custom:${field.id}`)
  }
  return { ...policy, fields }
}

export function fromMemberSecret(secret: MemberSecretV1): MemberSecretView {
  // Its content carries MCP keys, which must never reach an editor or a view.
  if (secret.entryType === 'mcp') throw new Error('An MCP server has no generic Entry view')
  const common = {
    memberLabel: secret.memberLabel, agentLabel: secret.agentLabel ?? '',
    ...(secret.description ? { description: secret.description } : {}),
    ...(secret.icon ? { iconReference: secret.icon.kind === 'glyph'
      ? `builtin:${secret.icon.value}`
      : secret.icon.kind === 'encryptedAsset'
        ? `vault-asset:${secret.icon.assetId}`
        : secret.icon.kind === 'publicAsset'
          ? publicAssetIconReference(secret.icon)
          : undefined } : {}),
    ...(secret.color ? { color: secret.color } : {}),
    agentVisibilityPolicy: legacyPolicy(secret),
  }
  const fields = legacyCustomFields(secret)
  if (secret.entryType === 'key') return {
    ...common, entryType: ENTRY_TYPE_KEY,
    content: {
      type: ENTRY_TYPE_KEY, value: secret.content.value,
      url: secret.content.url ?? undefined, notes: secret.content.notes ?? undefined, fields,
    },
  }
  if (secret.entryType === 'credential') return {
    ...common, entryType: ENTRY_TYPE_CREDENTIAL,
    content: {
      type: ENTRY_TYPE_CREDENTIAL, username: secret.content.username, password: secret.content.password,
      url: secret.content.url ?? undefined, totp: totpUri(secret.content.totp),
      notes: secret.content.notes ?? undefined, fields,
    },
  }
  if (secret.entryType === 'creditCard') return {
    ...common, entryType: ENTRY_TYPE_CREDIT_CARD,
    content: { type: ENTRY_TYPE_CREDIT_CARD, cardholderName: secret.content.cardholderName,
      cardNumber: secret.content.cardNumber, cvv: secret.content.cvv, expiryMonth: secret.content.expiryMonth,
      expiryYear: secret.content.expiryYear, billingAddress: secret.content.billingAddress ?? undefined,
      notes: secret.content.notes ?? undefined, fields },
  }
  if (secret.entryType === 'passkey') return {
    ...common, entryType: ENTRY_TYPE_PASSKEY,
    content: { type: ENTRY_TYPE_PASSKEY, passkey: secret.content, notes: secret.content.notes ?? undefined, fields },
  }
  if (secret.entryType === 'bankAccount') return {
    ...common, entryType: ENTRY_TYPE_BANK_ACCOUNT,
    content: { type: ENTRY_TYPE_BANK_ACCOUNT, iban: secret.content.iban,
      accountHolder: secret.content.accountHolder ?? undefined, bankName: secret.content.bankName ?? undefined,
      bic: secret.content.bic ?? undefined, notes: secret.content.notes ?? undefined, fields },
  }
  return {
    ...common, entryType: 2,
    content: {
      type: 2, script: secret.content.source, interpreter: secret.content.interpreter,
      ...(secret.content.execution ? { execution: secret.content.execution } : {}),
      refs: secret.content.refs.map((ref) => ({
        env: ref.env, vaultId: ref.vaultId, entryId: ref.entryId,
        field: LEGACY_FIELD_ID[ref.fieldId] ?? ref.fieldId.replace(/^custom:/, ''),
      })),
      notes: secret.content.notes ?? undefined, fields,
    },
  }
}

export function toMemberSecret(input: {
  label: string; agentLabel: string; description?: string; iconReference?: string
  color?: string; type: EntryType; payload: EntryPlaintext; policy: AgentVisibilityPolicy; vaultId?: string
}): MemberSecretV1 {
  const fields = canonicalCustomFields(input.payload.fields)
  // Whatever an editor, import or older revision asks for, a bank account stays hidden from Agents.
  const policy = input.type === ENTRY_TYPE_BANK_ACCOUNT
    ? defaultAgentVisibilityPolicy(input.type, input.payload.fields) : input.policy
  const publicAsset = parsePublicAssetIconReference(input.iconReference)
  const icon = publicAsset
    ? publicAsset
    : input.iconReference?.startsWith('vault-asset:')
      ? { kind: 'encryptedAsset' as const, assetId: input.iconReference.slice('vault-asset:'.length) }
      : input.iconReference
        ? { kind: 'glyph' as const, value: input.iconReference.replace(/^builtin:/, '').normalize('NFC') }
        : null
  const common = {
    schema: 'palladin.member-secret.v1' as const,
    memberLabel: input.label.normalize('NFC'),
    agentLabel: policy.discoverable ? input.agentLabel.normalize('NFC') : null,
    discoverable: policy.discoverable,
    description: input.description?.normalize('NFC') ?? null,
    icon,
    color: input.color?.toUpperCase() ?? null,
    agentFieldAccess: fieldPolicy(input.type, policy, input.payload),
  }
  if (input.payload.type === ENTRY_TYPE_KEY) return {
    ...common, entryType: 'key', content: {
      value: input.payload.value.normalize('NFC'),
      url: input.payload.url?.normalize('NFC') ?? null,
      notes: input.payload.notes?.normalize('NFC') ?? null,
      customFields: fields,
    },
  }
  if (input.payload.type === ENTRY_TYPE_CREDENTIAL) return {
    ...common, entryType: 'credential', content: {
      username: input.payload.username.normalize('NFC'), password: input.payload.password.normalize('NFC'),
      url: input.payload.url?.normalize('NFC') ?? null, urlDomain: urlCredentialHost(input.payload.url),
      totp: canonicalTotp(input.payload.totp),
      notes: input.payload.notes?.normalize('NFC') ?? null, customFields: fields,
    },
  }
  if (input.payload.type === ENTRY_TYPE_CREDIT_CARD) return {
    ...common, entryType: 'creditCard', content: {
      cardholderName: input.payload.cardholderName.normalize('NFC'),
      cardNumber: input.payload.cardNumber,
      ...(input.payload.cvv ? { cvv: input.payload.cvv } : {}),
      expiryMonth: input.payload.expiryMonth,
      expiryYear: input.payload.expiryYear,
      billingAddress: input.payload.billingAddress?.normalize('NFC') ?? null,
      notes: input.payload.notes?.normalize('NFC') ?? null, customFields: fields,
    },
  }
  if (input.payload.type === ENTRY_TYPE_PASSKEY) return {
    ...common, entryType: 'passkey', content: {
      ...input.payload.passkey, notes: input.payload.notes?.normalize('NFC') ?? null, customFields: fields,
    },
  }
  if (input.payload.type === ENTRY_TYPE_BANK_ACCOUNT) return {
    ...common, entryType: 'bankAccount', content: {
      iban: input.payload.iban,
      accountHolder: input.payload.accountHolder?.normalize('NFC') ?? null,
      bankName: input.payload.bankName?.normalize('NFC') ?? null,
      bic: input.payload.bic ?? null,
      notes: input.payload.notes?.normalize('NFC') ?? null, customFields: fields,
    },
  }
  return {
    ...common, entryType: 'script', content: {
      source: input.payload.script.normalize('NFC'), interpreter: input.payload.interpreter,
      ...(input.payload.execution ? { execution: input.payload.execution } : {}),
      refs: (input.payload.refs ?? []).map((ref) => ({
        env: ref.env, vaultId: ref.vaultId ?? input.vaultId ?? '', entryId: ref.entryId, fieldId: refFieldId(ref),
      })),
      notes: input.payload.notes?.normalize('NFC') ?? null, customFields: fields,
    },
  }
}

function isStorableDraft(draft: EntryDraft): boolean {
  try {
    encodeMemberSecret(toMemberSecret({
      label: draft.memberLabel, agentLabel: draft.agentLabel, description: draft.description,
      iconReference: draft.iconReference, color: draft.color,
      type: draft.entryType, payload: draft.content, policy: draft.policy,
    }))
    return true
  } catch {
    return false
  }
}

/** New-Entry defaults without Discovery, as when the Member turns visibility off. Scripts have no such switch. */
function importPolicy(type: EntryType, fields: CustomField[], discoverable: boolean): AgentVisibilityPolicy {
  const policy = defaultAgentVisibilityPolicy(type, fields)
  if (discoverable || type === ENTRY_TYPE_SCRIPT) return policy
  return {
    discoverable: false,
    fields: Object.fromEntries(Object.entries(policy.fields).map(([id, access]) =>
      [id, access === 'discovery' && (id === 'agentLabel' || id.startsWith('custom:')) ? 'never' : access])),
  }
}

/**
 * Untrusted import data is checked against the canonical MemberSecret schema before
 * encryption: metadata and custom fields it rejects are dropped instead of failing the
 * whole import, and Agent access always starts from the new-Entry defaults; the draft
 * can only hide the Entry from Agents.
 */
export function toStorableImportDraft(draft: EntryDraft): EntryDraft {
  const withPolicy = (candidate: EntryDraft): EntryDraft => ({
    ...candidate,
    policy: importPolicy(candidate.entryType, candidate.content.fields ?? [], draft.policy.discoverable),
  })
  let storable = withPolicy({
    ...draft, agentLabel: draft.memberLabel, description: undefined, iconReference: undefined, color: undefined,
    content: { ...draft.content, fields: [] },
  })
  for (const key of ['agentLabel', 'description', 'iconReference', 'color'] as const) {
    const candidate = { ...storable, [key]: draft[key] }
    if (draft[key] !== undefined && isStorableDraft(candidate)) storable = candidate
  }
  const fields = (draft.content.fields ?? []).filter((field) => isStorableDraft(withPolicy({
    ...storable, content: { ...storable.content, fields: [field] },
  })))
  return withPolicy({ ...storable, content: { ...storable.content, fields } })
}
