import { describe, expect, it } from 'vitest'
import type { CustomField } from '../../features/vaults/types'
import { ENTRY_TYPE_CREDENTIAL, ENTRY_TYPE_CREDIT_CARD, ENTRY_TYPE_KEY } from '../types/entry-type'
import { defaultAgentVisibilityPolicy, withNewCustomFieldPolicy } from './entry-draft'

const EXISTING = '11111111-1111-4111-8111-111111111111'
const TOKEN = '22222222-2222-4222-8222-222222222222'
const CT0 = '33333333-3333-4333-8333-333333333333'

function field(id: string, label: string, type: CustomField['type'] = 'text'): CustomField {
  return { id, label, type, value: 'synthetic' }
}

describe('Agent access for custom fields added while editing', () => {
  it('gives new Credential fields the same grant access as fields present at creation', () => {
    const existing = field(EXISTING, 'restricted')
    const saved = defaultAgentVisibilityPolicy(ENTRY_TYPE_CREDENTIAL, [existing])
    const restricted = { ...saved, fields: { ...saved.fields, [`custom:${EXISTING}`]: 'never' as const } }

    const next = withNewCustomFieldPolicy(ENTRY_TYPE_CREDENTIAL, [existing],
      [existing, field(TOKEN, 'auth_token', 'concealed'), field(CT0, 'ct0')], restricted)

    expect(next.fields[`custom:${TOKEN}`]).toBe('onGrantValue')
    expect(next.fields[`custom:${CT0}`]).toBe('onGrantValue')
    expect(next.fields[`custom:${EXISTING}`]).toBe('never')
  })

  it('applies the creation default to Key entries and keeps Credit Card fields private', () => {
    const key = withNewCustomFieldPolicy(ENTRY_TYPE_KEY, [], [field(TOKEN, 'auth_token')],
      defaultAgentVisibilityPolicy(ENTRY_TYPE_KEY))
    const card = withNewCustomFieldPolicy(ENTRY_TYPE_CREDIT_CARD, [], [field(TOKEN, 'pin_hint')],
      defaultAgentVisibilityPolicy(ENTRY_TYPE_CREDIT_CARD))

    expect(key.fields[`custom:${TOKEN}`]).toBe('onGrantValue')
    expect(card.fields[`custom:${TOKEN}`]).toBe('never')
  })
})
