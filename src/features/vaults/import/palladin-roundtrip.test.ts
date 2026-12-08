import { describe, expect, it } from 'vitest'
import { defaultAgentVisibilityPolicy, fromMemberSecret, toMemberSecret } from '../../../shared/crypto/entry-draft'
import { encodeMemberSecret, parseMemberSecret } from '../../../shared/crypto/vault-plaintext'
import { toPalladinCsv, toPalladinJson, type ExportVault } from '../export'
import { ENTRY_TYPE_CREDENTIAL, ENTRY_TYPE_CREDIT_CARD, ENTRY_TYPE_KEY, ENTRY_TYPE_SCRIPT } from '../types'
import { toImportDraft } from '../use-import-entries'
import { parseText } from './index'

const totp = { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30, issuer: 'Example', account: 'user' }
const common = { agentLabel: 'Agent label', description: 'Entry description', icon: 'builtin:key', color: '#AABBCC' }

const exported: ExportVault[] = [{
  id: 'source-vault',
  name: 'Prod',
  entries: [
    {
      ...common, name: 'Credential', type: ENTRY_TYPE_CREDENTIAL, username: 'user', password: 'pass',
      url: 'https://example.com/login', notes: 'credential notes', totp: 'otpauth://totp/Example:user?secret=JBSWY3DPEHPK3PXP&issuer=Example',
      // A hostile or stale file must not widen Agent access on import.
      agentFieldAccess: { 'credential.password': 'onGrantValue', 'custom:f1': 'onGrantValue' },
      customFields: [
        { id: 'f1', label: 'Recovery code', type: 'concealed', value: 'custom-secret' },
        { id: 'f2', label: 'Tenant', type: 'text', value: 'Acme' },
        { id: 'f3', label: 'Backup OTP', type: 'totp', value: totp },
        { id: 'f4', label: '', type: 'text', value: 'missing label' },
        { id: 'f5', label: 'Broken OTP', type: 'totp', value: 'not-an-otp-object' },
      ],
    },
    {
      ...common, name: 'Key', type: ENTRY_TYPE_KEY, value: 'key-secret', url: 'https://api.example.com', notes: 'key notes',
      customFields: [{ id: 'k1', label: 'Region', type: 'text', value: 'eu-west-1' }],
    },
    {
      ...common, name: 'Card', type: ENTRY_TYPE_CREDIT_CARD, cardholderName: 'Ada Lovelace', cardNumber: '4242424242424242',
      cvv: '123', expiryMonth: '12', expiryYear: '2030', billingAddress: '1 Main Street', notes: 'card notes',
      customFields: [{ id: 'c1', label: 'Bank PIN hint', type: 'concealed', value: 'hint' }],
    },
  ],
}]

function storedView(label: string) {
  const parsed = parseText(toPalladinJson(exported))
  const entry = parsed.entries.find((candidate) => candidate.label === label)
  expect(entry, label).toBeDefined()
  const draft = toImportDraft(entry!)
  const secret = toMemberSecret({
    label: draft.memberLabel, agentLabel: draft.agentLabel, description: draft.description,
    iconReference: draft.iconReference, color: draft.color,
    type: draft.entryType, payload: draft.content, policy: draft.policy, vaultId: 'target-vault',
  })
  return { draft, view: fromMemberSecret(parseMemberSecret(encodeMemberSecret(secret))) }
}

function customFields(view: ReturnType<typeof storedView>['view']) {
  return (view.content.fields ?? []).map(({ label, type, value }) => ({ label, type, value }))
}

describe('palladin-json export → import round-trip', () => {
  it('restores Credential built-in fields, metadata, and valid custom fields', () => {
    const { draft, view } = storedView('Credential')

    expect(view).toMatchObject({
      memberLabel: 'Credential', agentLabel: 'Agent label', description: 'Entry description',
      iconReference: 'builtin:key', color: '#AABBCC',
      content: { username: 'user', password: 'pass', url: 'https://example.com/login', notes: 'credential notes' },
    })
    expect(view.content.type === ENTRY_TYPE_CREDENTIAL && view.content.totp).toContain('JBSWY3DPEHPK3PXP')
    expect(customFields(view)).toEqual([
      { label: 'Recovery code', type: 'concealed', value: 'custom-secret' },
      { label: 'Tenant', type: 'text', value: 'Acme' },
      { label: 'Backup OTP', type: 'totp', value: totp },
    ])
    expect(draft.policy).toEqual(defaultAgentVisibilityPolicy(ENTRY_TYPE_CREDENTIAL, draft.content.fields ?? []))
  })

  it('restores Key URL, metadata, and custom fields', () => {
    const { view } = storedView('Key')
    expect(view).toMatchObject({
      description: 'Entry description', color: '#AABBCC',
      content: { value: 'key-secret', url: 'https://api.example.com', notes: 'key notes' },
    })
    expect(customFields(view)).toEqual([{ label: 'Region', type: 'text', value: 'eu-west-1' }])
  })

  it('restores Credit Card fields, metadata, and custom fields', () => {
    const { view } = storedView('Card')
    expect(view).toMatchObject({
      description: 'Entry description',
      content: { cardholderName: 'Ada Lovelace', cardNumber: '4242424242424242', cvv: '123', billingAddress: '1 Main Street' },
    })
    expect(customFields(view)).toEqual([{ label: 'Bank PIN hint', type: 'concealed', value: 'hint' }])
  })

  it('drops data that cannot be stored safely and accepts otpauth TOTP fields', () => {
    const parsed = parseText(toPalladinJson([{
      id: 'source-vault', name: 'Prod',
      entries: [{
        name: 'Edge cases', type: ENTRY_TYPE_CREDENTIAL, username: 'user', password: 'pass',
        icon: 'vault-asset:11111111-1111-4111-8111-111111111111', color: 'not-a-color',
        customFields: [
          { id: 's1', label: 'Sign-in', type: 'palladin.signin.v1', value: { provider: 'unknown-provider' } },
          { id: 'o1', label: 'URI OTP', type: 'totp', value: 'otpauth://totp/Example:user?secret=JBSWY3DPEHPK3PXP&issuer=Example' },
        ],
      }],
    }]))
    const draft = toImportDraft(parsed.entries[0])

    expect(draft.iconReference).toBeUndefined()
    expect(draft.color).toBeUndefined()
    expect(draft.content.fields?.map((field) => [field.label, field.type])).toEqual([['URI OTP', 'totp']])
    expect(draft.content.fields?.[0].value).toMatchObject({ secret: 'JBSWY3DPEHPK3PXP', digits: 6, period: 30 })
  })

  it('reports Script entries as skipped instead of importing them as Credentials', () => {
    const parsed = parseText(toPalladinJson([{
      id: 'source-vault', name: 'Prod',
      entries: [{ name: 'Deploy', type: ENTRY_TYPE_SCRIPT, value: 'echo hi', interpreter: 'bash' }],
    }]))
    expect(parsed.entries).toEqual([])
    expect(parsed.skipped.count).toBe(1)
  })
})

describe('palladin export lifecycle on import', () => {
  const credential = (name: string) => ({ name, type: ENTRY_TYPE_CREDENTIAL, username: 'user', password: 'pass' })
  const lifecycleVault: ExportVault[] = [{
    id: 'source-vault',
    name: 'Prod',
    entries: [
      { ...credential('Active'), state: 'active', revision: '3' },
      { ...credential('Active'), state: 'active', revision: '2', historical: true },
      { ...credential('Archived'), state: 'archived', revision: '2' },
      { ...credential('Archived'), state: 'archived', revision: '1', historical: true },
      { ...credential('Deleted'), state: 'deleted', revision: '4' },
      { ...credential('Deleted'), state: 'deleted', revision: '1', historical: true },
      credential('Legacy without state'),
      { name: 'Deploy', type: ENTRY_TYPE_SCRIPT, value: 'echo hi', interpreter: 'bash', state: 'active' },
    ],
  }]

  it.each([
    ['JSON', toPalladinJson(lifecycleVault)],
    ['CSV', toPalladinCsv(lifecycleVault.flatMap((vault) => vault.entries))],
  ])('%s skips deleted, historical and Script rows and keeps archived Entries archived', (_format, text) => {
    const parsed = parseText(text)

    expect(parsed.entries.map(({ label, archived }) => ({ label, archived: archived ?? false }))).toEqual([
      { label: 'Active', archived: false },
      { label: 'Archived', archived: true },
      { label: 'Legacy without state', archived: false },
    ])
    expect(parsed.skipped).toEqual({ count: 5, reasons: { historical: 3, deleted: 1, script: 1 } })
  })
})

it('imports a Credential whose only secret is a custom field', () => {
  const parsed = parseText(toPalladinJson([{ id: 'source-vault', name: 'Prod', entries: [{
    name: 'Custom only', type: ENTRY_TYPE_CREDENTIAL,
    customFields: [{ id: 'f1', label: 'Recovery code', type: 'concealed', value: 'custom-secret' }],
  }] }]))

  expect(parsed.skipped.count).toBe(0)
  expect(parsed.entries).toHaveLength(1)
  expect(parsed.entries[0].fields?.map(({ label, value }) => ({ label, value })))
    .toEqual([{ label: 'Recovery code', value: 'custom-secret' }])
})

describe('palladin import icons', () => {
  const sourceIcon = 'public-asset:00000000-0000-4000-8000-000000000001|3|' + encodeURIComponent('https://assets.source.example/icons/source.png')
  const entry = { label: 'GitHub', type: ENTRY_TYPE_CREDENTIAL, username: 'u', password: 'p', url: 'https://github.com', icon: sourceIcon } as const
  const asset = (id: string, revision: number) => ({
    id, type: 'websiteIcon', name: 'github.com', revision, url: `https://assets.palladin.io/icons/${id}.png`,
  })

  it('replaces a source-catalog reference with this catalog\'s hostname icon', () => {
    expect(toImportDraft(entry, asset('00000000-0000-4000-8000-000000000002', 1)).iconReference)
      .toBe('public-asset:00000000-0000-4000-8000-000000000002|1|' + encodeURIComponent('https://assets.palladin.io/icons/00000000-0000-4000-8000-000000000002.png'))
  })

  it('keeps a source asset only when this catalog confirms it', () => {
    expect(toImportDraft(entry, undefined, new Map([['00000000-0000-4000-8000-000000000001', asset('00000000-0000-4000-8000-000000000001', 4)]])).iconReference)
      .toBe('public-asset:00000000-0000-4000-8000-000000000001|4|' + encodeURIComponent('https://assets.palladin.io/icons/00000000-0000-4000-8000-000000000001.png'))
    expect(toImportDraft(entry).iconReference).toBeUndefined()
  })
})
