import { describe, expect, it } from 'vitest'
import { generateAgentKeyPair } from '@palladin/crypto-testing'
import { GRANT_DELIVERY_POLICY, listGrantableFieldIds, toBase64, type MemberSecretV1 } from '@palladin/crypto'
import { passkeySecret } from '../../features/vaults/vault-test-fixtures'
import { buildGrantEnvelope } from './grant-envelope'

const agent = generateAgentKeyPair()
const scope = {
  organizationId: '00112233-4455-6677-8899-aabbccddeeff', vaultId: '11112222-3333-4444-8555-666677778888',
  entryId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', grantId: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
  agentId: 'cccccccc-dddd-4eee-8fff-000000000000', entryRevision: '1', memberKeyGeneration: 1,
  agentPublicKey: toBase64(agent.publicKey), agentKeySuiteId: agent.keySuiteId, recipientKeyVersion: 1,
  grantEnvelopeRevision: '1', grantKeyVersion: 1,
}

describe('buildGrantEnvelope', () => {
  it('seals a passkey for Inject only over its signing fields', async () => {
    const secret = passkeySecret(-49)
    const approvedFieldIds = listGrantableFieldIds(secret)
    expect(approvedFieldIds.length).toBeGreaterThan(0)
    const envelope = await buildGrantEnvelope({ ...scope, secret, approvedMethods: 4, approvedFieldIds, deliveryPolicy: GRANT_DELIVERY_POLICY.injectOnly })
    expect(envelope.descriptor.binding.approvedMethods).toBe(4)
    expect(envelope.fieldIds).toEqual(approvedFieldIds)
  })

  it.each([1, 2, 6, 16, 32])('refuses a passkey Grant with methods %i', async (approvedMethods) => {
    const secret = passkeySecret(-7)
    await expect(buildGrantEnvelope({ ...scope, secret, approvedMethods, approvedFieldIds: listGrantableFieldIds(secret), deliveryPolicy: GRANT_DELIVERY_POLICY.injectOnly }))
      .rejects.toThrow()
  })

  it('refuses a passkey Grant for an Entry that is not inject-only', async () => {
    const secret = passkeySecret(-7)
    await expect(buildGrantEnvelope({ ...scope, secret, approvedMethods: 4, approvedFieldIds: listGrantableFieldIds(secret) }))
      .rejects.toThrow('inject-only')
  })

  it('keeps payload v3 for a login', async () => {
    const secret = {
      schema: 'palladin.member-secret.v1', memberLabel: 'Login', agentLabel: 'Login', discoverable: true,
      description: null, icon: null, color: null, entryType: 'key',
      agentFieldAccess: { memberLabel: 'never', agentLabel: 'discovery', description: 'never', icon: 'never', color: 'never',
        entryType: 'discovery', 'key.value': 'onGrantValue', notes: 'never' },
      content: { value: 'secret', url: null, notes: null, customFields: [] },
    } as MemberSecretV1
    const envelope = await buildGrantEnvelope({ ...scope, secret, approvedMethods: 1, approvedFieldIds: ['key.value'] })
    expect(envelope.fieldIds).toEqual(['key.value'])
  })

  it('seals Hermes and Playwright for a key with a URL', async () => {
    const secret = {
      schema: 'palladin.member-secret.v1', memberLabel: 'Login', agentLabel: 'Login', discoverable: true,
      description: null, icon: null, color: null, entryType: 'key',
      agentFieldAccess: { memberLabel: 'never', agentLabel: 'discovery', description: 'never', icon: 'never', color: 'never',
        entryType: 'discovery', 'key.value': 'onGrantValue', 'key.url': 'onGrantValue', notes: 'never' },
      content: { value: 'secret', url: 'https://login.example.com', notes: null, customFields: [] },
    } as MemberSecretV1
    const envelope = await buildGrantEnvelope({ ...scope, secret, approvedMethods: 48, approvedFieldIds: listGrantableFieldIds(secret) })
    expect(envelope.descriptor.binding.approvedMethods).toBe(48)
  })
})
