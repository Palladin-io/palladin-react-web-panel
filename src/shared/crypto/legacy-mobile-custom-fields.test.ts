import { describe, expect, it } from 'vitest'
import { fromMemberSecret } from './entry-draft'
import { parseMemberSecret } from './vault-plaintext'

const fieldId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'

// Mobile releases before CVT-684 stored this shape; immutable Entry history still serves it.
const legacyMobileSecret = {
  schema: 'palladin.member-secret.v1',
  entryType: 'credential',
  memberLabel: 'GitHub work',
  agentLabel: null,
  discoverable: false,
  description: null,
  icon: null,
  color: null,
  content: {
    username: 'member@example.com', password: 'secret', url: null, urlDomain: null, totp: null, notes: null,
    customFields: [{ id: fieldId, label: 'Tenant', kind: 'text', value: 'Acme', includeInMemberIndex: true }],
  },
  agentFieldAccess: {
    memberLabel: 'never', agentLabel: 'never', description: 'never', icon: 'never', color: 'never', entryType: 'never',
    'credential.username': 'never', 'credential.password': 'never', 'credential.url': 'never',
    'credential.urlDomain': 'never', 'credential.totp': 'never', notes: 'never',
    [`custom:${fieldId}`]: 'never',
  },
}

describe('legacy mobile custom fields', () => {
  it('opens an Entry version with the pre-CVT-684 mobile custom field shape', () => {
    const view = fromMemberSecret(parseMemberSecret(new TextEncoder().encode(JSON.stringify(legacyMobileSecret))))

    expect(view.content.fields).toEqual([{ id: fieldId, label: 'Tenant', type: 'text', value: 'Acme' }])
  })
})
