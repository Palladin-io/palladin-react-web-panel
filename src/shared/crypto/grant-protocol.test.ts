import { describe, expect, it } from 'vitest'
import { generateAgentKeyPair, openGrantEnvelopeAsAgent } from '@palladin/crypto-testing'
import { toBase64, buildCanonicalGrantEnvelopeV3, type MemberSecretV1 } from '@palladin/crypto'

const secret: MemberSecretV1 = {
  schema: 'palladin.member-secret.v1', memberLabel: 'Database', agentLabel: 'Database',
  discoverable: true, description: null, icon: null, color: null, entryType: 'credential',
  agentFieldAccess: {
    memberLabel: 'never', agentLabel: 'discovery', description: 'never', icon: 'never', color: 'never',
    entryType: 'discovery', 'credential.username': 'onGrantValue',
    'credential.password': 'onGrantValue', 'credential.url': 'never',
    'credential.urlDomain': 'discovery', 'credential.totp': 'never', notes: 'never',
  },
  content: {
    username: 'alice', password: 'secret', url: null, urlDomain: null, totp: null,
    notes: null, customFields: [],
  },
}

describe('canonical Grant protocol', () => {
  it.each(['none', 'primary', 'custom'] as const)('binds fields and emits native TOTP source (%s)', async (totpKind) => {
    const agent = generateAgentKeyPair()
    const source = { source: 'totp', secret: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', algorithm: 'SHA1', digits: 8, period: 30 } as const
    const withTotp = totpKind !== 'none'
    const totpId = totpKind === 'custom' ? 'custom:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' : 'credential.totp'
    const selected = withTotp ? ['credential.password', totpId] : ['credential.password']
    const totpValue = { secret: source.secret, algorithm: source.algorithm, digits: source.digits, period: source.period, issuer: null, account: null }
    const inputSecret: MemberSecretV1 = totpKind === 'custom' ? {
      ...secret, agentFieldAccess: { ...secret.agentFieldAccess, [totpId]: 'onGrantDerived' },
      content: { ...secret.content, customFields: [{ id: totpId, label: 'Synthetic 2FA', type: 'totp', value: totpValue }] },
    } : withTotp ? {
      ...secret, agentFieldAccess: { ...secret.agentFieldAccess, 'credential.totp': 'onGrantDerived' },
      content: { ...secret.content, totp: { secret: source.secret, algorithm: source.algorithm, digits: source.digits, period: source.period, issuer: null, account: null } },
    } : secret
    try {
      const envelope = await buildCanonicalGrantEnvelopeV3({
        organizationId: '00112233-4455-6677-8899-aabbccddeeff',
        vaultId: '11112222-3333-4444-8555-666677778888',
        entryId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
        grantId: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
        agentId: 'cccccccc-dddd-4eee-8fff-000000000000',
        entryRevision: '7', memberKeyGeneration: 3,
        agentPublicKey: toBase64(agent.publicKey), agentKeySuiteId: agent.keySuiteId, recipientKeyVersion: 4,
        grantEnvelopeRevision: '8', grantKeyVersion: 5,
        approvedFieldIds: selected, approvedMethods: 1, secret: inputSecret,
      })
      expect(envelope.descriptor.resourceRevision).toBe('8')
      expect(envelope.descriptor.keyVersion).toBe(5)
      expect(envelope.wrappedGrantDek.descriptor.resourceRevision).toBe('8')
      expect(envelope.wrappedGrantDek.descriptor.wrappedKeyVersion).toBe(5)
      expect(envelope.fieldIds).toEqual(selected)
      // The agent opens the delivery-bound envelope with its own key against the Grant it expects.
      const plaintext = openGrantEnvelopeAsAgent(envelope, { ...agent, keyVersion: 4 }, {
        organizationId: '00112233-4455-6677-8899-aabbccddeeff', vaultId: '11112222-3333-4444-8555-666677778888',
        entryId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', grantId: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
        agentId: 'cccccccc-dddd-4eee-8fff-000000000000', resourceRevision: '8', keyVersion: 5, memberKeyGeneration: 3,
        entryRevision: '7', methods: 1, deliveryPolicy: envelope.descriptor.binding.deliveryPolicy, fieldIds: selected,
      })
      expect(JSON.parse(new TextDecoder().decode(plaintext))).toEqual({
        entryType: 'credential', schema: 'palladin.grant-payload.v3',
        fields: [
          { id: 'credential.password', kind: 'concealed', mode: 'value', value: 'secret' },
          // v3 carries the Member's label only on custom fields.
          ...(withTotp ? [{
            id: totpId, kind: 'totp', mode: 'derived',
            ...(totpId.startsWith('custom:') ? { label: 'Synthetic 2FA' } : {}),
            value: source,
          }] : []),
        ],
      })
      plaintext.fill(0)
    } finally {
      agent.privateKey.fill(0)
    }
  })

  it('preserves selected methods with standard delivery for Script payloads', async () => {
    const agent = generateAgentKeyPair()
    const scriptSecret: MemberSecretV1 = {
      schema: 'palladin.member-secret.v1', memberLabel: 'Deploy', agentLabel: 'Deploy',
      discoverable: true, description: null, icon: null, color: null, entryType: 'script',
      agentFieldAccess: {
        memberLabel: 'never', agentLabel: 'discovery', description: 'never', icon: 'never', color: 'never',
        entryType: 'discovery', 'script.source': 'onGrantRuntime', 'script.interpreter': 'onGrantRuntime',
        'script.refs': 'onGrantRuntime', notes: 'never',
      },
      content: { source: 'echo ok', interpreter: 'bash', refs: [], notes: null, customFields: [] },
    }
    try {
      const envelope = await buildCanonicalGrantEnvelopeV3({
        organizationId: '00112233-4455-6677-8899-aabbccddeeff',
        vaultId: '11112222-3333-4444-8555-666677778888',
        entryId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
        grantId: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
        agentId: 'cccccccc-dddd-4eee-8fff-000000000000', entryRevision: '1',
        memberKeyGeneration: 1, agentPublicKey: toBase64(agent.publicKey), agentKeySuiteId: agent.keySuiteId, recipientKeyVersion: 1,
        grantEnvelopeRevision: '1', grantKeyVersion: 1,
        approvedFieldIds: ['script.source'], approvedMethods: 6, secret: scriptSecret,
      })
      expect(envelope.fieldIds).toEqual(['script.source'])
      expect(envelope.descriptor.binding.approvedMethods).toBe(6)
      expect(envelope.descriptor.binding.deliveryPolicy).toBe(0)
    } finally {
      agent.privateKey.fill(0)
    }
  })

  it('derives structural field IDs from the namespaced payload', async () => {
    const agent = generateAgentKeyPair()
    const notesSecret: MemberSecretV1 = {
      ...secret,
      content: { ...secret.content, notes: 'private note' },
      agentFieldAccess: { ...secret.agentFieldAccess, notes: 'onGrantValue' },
    }
    try {
      const envelope = await buildCanonicalGrantEnvelopeV3({
        organizationId: '00112233-4455-6677-8899-aabbccddeeff',
        vaultId: '11112222-3333-4444-8555-666677778888',
        entryId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
        grantId: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
        agentId: 'cccccccc-dddd-4eee-8fff-000000000000',
        entryRevision: '1', memberKeyGeneration: 1,
        agentPublicKey: toBase64(agent.publicKey), agentKeySuiteId: agent.keySuiteId, recipientKeyVersion: 1,
        grantEnvelopeRevision: '1', grantKeyVersion: 1,
        approvedFieldIds: ['notes'], approvedMethods: 1, secret: notesSecret,
      })

      expect(envelope.fieldIds).toEqual(['credential.notes'])
    } finally {
      agent.privateKey.fill(0)
    }
  })

  it('rejects the unregistered Credit Card preview from GrantPayload v2', async () => {
    const agent = generateAgentKeyPair()
    const cardSecret: MemberSecretV1 = {
      schema: 'palladin.member-secret.v1', memberLabel: 'Company card', agentLabel: 'Company card',
      discoverable: true, description: null, icon: null, color: null, entryType: 'creditCard',
      agentFieldAccess: {
        memberLabel: 'never', agentLabel: 'discovery', description: 'never', icon: 'never', color: 'never',
        entryType: 'discovery', 'creditCard.cardholderName': 'onGrantRuntime',
        'creditCard.cardNumber': 'onGrantRuntime', 'creditCard.expiryMonth': 'onGrantRuntime',
        'creditCard.expiryYear': 'onGrantRuntime', 'creditCard.billingAddress': 'never', notes: 'never',
      },
      content: {
        cardholderName: 'Ada Lovelace', cardNumber: '4242424242424242', expiryMonth: '12',
        expiryYear: '2030', billingAddress: null,
        notes: null, customFields: [],
      },
    }
    try {
      await expect(buildCanonicalGrantEnvelopeV3({
        organizationId: '00112233-4455-6677-8899-aabbccddeeff',
        vaultId: '11112222-3333-4444-8555-666677778888',
        entryId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
        grantId: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
        agentId: 'cccccccc-dddd-4eee-8fff-000000000000', entryRevision: '1',
        memberKeyGeneration: 1, agentPublicKey: toBase64(agent.publicKey), agentKeySuiteId: agent.keySuiteId, recipientKeyVersion: 1,
        grantEnvelopeRevision: '1', grantKeyVersion: 1,
        approvedFieldIds: ['creditCard.cardNumber'], approvedMethods: 6, secret: cardSecret,
      })).rejects.toThrow(/not registered/)
    } finally {
      agent.privateKey.fill(0)
    }
  })

  it('rejects fields outside the approved Agent policy', async () => {
    const agent = generateAgentKeyPair()
    try {
      await expect(buildCanonicalGrantEnvelopeV3({
        organizationId: '00112233-4455-6677-8899-aabbccddeeff',
        vaultId: '11112222-3333-4444-8555-666677778888',
        entryId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
        grantId: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
        agentId: 'cccccccc-dddd-4eee-8fff-000000000000', entryRevision: '1',
        memberKeyGeneration: 1, agentPublicKey: toBase64(agent.publicKey), agentKeySuiteId: agent.keySuiteId, recipientKeyVersion: 1,
        grantEnvelopeRevision: '1', grantKeyVersion: 1,
        approvedFieldIds: ['credential.url'], approvedMethods: 1, secret,
      })).rejects.toThrow('not grantable')
    } finally {
      agent.privateKey.fill(0)
    }
  })
})
