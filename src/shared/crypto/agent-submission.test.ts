import { encodeMemberSecret, listGrantableFields, parseMemberSecret } from '@palladin/crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mergeSubmissionUpdate, newEntrySecretFromSubmission, type AgentSubmissionPayload } from './agent-submission'
import { defaultAgentVisibilityPolicy, toMemberSecret } from './entry-draft'

// Plaintext builders of the approval flow. The submission crypto contract (signatures, wraps,
// payload decryption) is verified by the core's agent-submission vectors.
const fixture = JSON.parse(readFileSync(resolve(process.cwd(), 'src/shared/crypto/fixtures/agent-submission-v1/fixture.json'), 'utf8')) as {
  expectedPlaintext: AgentSubmissionPayload
}
const FOREIGN_ID = '1a1a1a1a-1a1a-4a1a-8a1a-1a1a1a1a1a1a'
const PIN_ID = '5e5e5e5e-5e5e-4e5e-8e5e-5e5e5e5e5e5e'

describe('approval plaintext builders', () => {
  const credentialSecret = () => toMemberSecret({
    label: 'Example', agentLabel: 'Example agent', type: 1,
    payload: {
      type: 1, username: 'old-user', password: 'old-password', url: 'https://old.example.invalid/login',
      totp: 'otpauth://totp/alice?secret=JBSWY3DPEHPK3PXP', notes: 'keep notes',
      fields: [{ id: PIN_ID, label: 'PIN', type: 'concealed', value: '1234' }],
    },
    policy: { ...defaultAgentVisibilityPolicy(1, [{ id: PIN_ID, label: 'PIN', type: 'concealed', value: '1234' }]),
      fields: { ...defaultAgentVisibilityPolicy(1).fields, password: 'never', [`custom:${PIN_ID}`]: 'never' } },
  })

  function updatePayload(content: AgentSubmissionPayload['content'], entryType = 1, label?: string): AgentSubmissionPayload {
    return {
      schema: 'palladin.agent-submission-payload.v1',
      identity: { ...fixture.expectedPlaintext.identity, entryType },
      ...(label ? { label } : {}),
      content,
    }
  }

  it('merges only present credential fields and preserves custom fields, TOTP and policy', () => {
    const current = credentialSecret()
    const next = mergeSubmissionUpdate(current, updatePayload({ password: 'new-password', url: 'https://new.example.invalid/x' }))
    if (next.entryType !== 'credential' || current.entryType !== 'credential') throw new Error('type')
    expect(next.content).toEqual({
      ...current.content, password: 'new-password', url: 'https://new.example.invalid/x', urlDomain: 'new.example.invalid',
    })
    expect(next.content.customFields).toEqual(current.content.customFields)
    expect(next.content.totp).toEqual(current.content.totp)
    expect(next.agentFieldAccess).toEqual(current.agentFieldAccess)
    expect(next.memberLabel).toBe('Example')
    expect(next.agentLabel).toBe('Example agent')
    expect(parseMemberSecret(encodeMemberSecret(next))).toEqual(next)
  })

  it('applies an approver-edited label and the proposed username', () => {
    const current = credentialSecret()
    const next = mergeSubmissionUpdate(current, updatePayload({ password: 'p', username: 'new-user' }, 1, 'Agent rename'), '  Reviewed name ')
    if (next.entryType !== 'credential') throw new Error('type')
    expect(next.memberLabel).toBe('Reviewed name')
    expect(next.content.username).toBe('new-user')
    expect(next.content.notes).toBe('keep notes')
  })

  it('merges Key values and never grants Agent access to a newly present URL', () => {
    const current = toMemberSecret({
      label: 'API', agentLabel: 'API', type: 0,
      payload: { type: 0, value: 'old', fields: [] }, policy: defaultAgentVisibilityPolicy(0),
    })
    const next = mergeSubmissionUpdate(current, updatePayload({ value: 'new', url: 'https://api.example.invalid' }, 0))
    if (next.entryType !== 'key' || current.entryType !== 'key') throw new Error('type')
    expect(next.content).toEqual({ ...current.content, value: 'new', url: 'https://api.example.invalid' })
    // The current schema requires a key.url policy entry once a URL exists; it must grant nothing.
    expect(next.agentFieldAccess).toEqual({ ...current.agentFieldAccess, 'key.url': 'never' })
    expect(listGrantableFields(next).map((field) => field.id)).toEqual(listGrantableFields(current).map((field) => field.id))
    expect(listGrantableFields(next).map((field) => field.id)).not.toContain('key.url')
    expect(parseMemberSecret(encodeMemberSecret(next))).toEqual(next)
  })

  it('keeps an existing Key URL policy unchanged when the URL is updated', () => {
    const current = toMemberSecret({
      label: 'API', agentLabel: 'API', type: 0,
      payload: { type: 0, value: 'old', url: 'https://old.example.invalid', fields: [] },
      policy: { ...defaultAgentVisibilityPolicy(0), fields: { ...defaultAgentVisibilityPolicy(0).fields, url: 'never' } },
    })
    const next = mergeSubmissionUpdate(current, updatePayload({ value: 'new', url: 'https://new.example.invalid' }, 0))
    expect(next.agentFieldAccess).toEqual(current.agentFieldAccess)
  })

  it('stores secrets byte-for-byte and refuses a non-NFC secret instead of normalizing it', () => {
    const composed = 'Caf\u00e9'
    const decomposed = 'Cafe\u0301'
    const created = newEntrySecretFromSubmission({
      schema: 'palladin.agent-submission-payload.v1',
      identity: { ...fixture.expectedPlaintext.identity, submissionKind: 1, target: { kind: 'new' } },
      label: 'L', content: { username: composed, password: composed },
    }, 'L')
    if (created.entryType !== 'credential') throw new Error('type')
    expect(created.content.password).toBe(composed)
    const merged = mergeSubmissionUpdate(credentialSecret(), updatePayload({ password: composed }))
    if (merged.entryType !== 'credential') throw new Error('type')
    expect(merged.content.password).toBe(composed)
    expect(() => newEntrySecretFromSubmission({
      schema: 'palladin.agent-submission-payload.v1',
      identity: { ...fixture.expectedPlaintext.identity, submissionKind: 1, target: { kind: 'new' } },
      label: 'L', content: { username: 'u', password: decomposed },
    }, 'L')).toThrow(expect.objectContaining({ code: 'secret-not-nfc' }))
    for (const content of [{ password: decomposed }, { password: 'p', username: decomposed }, { password: 'p', notes: decomposed }]) {
      expect(() => mergeSubmissionUpdate(credentialSecret(), updatePayload(content)))
        .toThrow(expect.objectContaining({ code: 'secret-not-nfc' }))
    }
    expect(() => mergeSubmissionUpdate(toMemberSecret({
      label: 'K', agentLabel: 'K', type: 0, payload: { type: 0, value: 'v', fields: [] }, policy: defaultAgentVisibilityPolicy(0),
    }), updatePayload({ value: decomposed }, 0))).toThrow(expect.objectContaining({ code: 'secret-not-nfc' }))
  })

  it('refuses to apply an update to an Entry of another type', () => {
    expect(() => mergeSubmissionUpdate(credentialSecret(), updatePayload({ value: 'x' }, 0)))
      .toThrow(expect.objectContaining({ code: 'entry-type-mismatch' }))
  })

  it('builds a complete new Credential with the canonical default policy', () => {
    const payload: AgentSubmissionPayload = {
      schema: 'palladin.agent-submission-payload.v1',
      identity: { ...fixture.expectedPlaintext.identity, submissionKind: 1, target: { kind: 'new' } },
      label: 'Agent label',
      content: { username: 'u', password: 'p', url: 'https://site.example.invalid/login' },
    }
    const secret = newEntrySecretFromSubmission(payload, ' Approved label ')
    expect(secret).toMatchObject({ entryType: 'credential', memberLabel: 'Approved label', agentLabel: 'Approved label', discoverable: true })
    if (secret.entryType !== 'credential') throw new Error('type')
    expect(secret.content).toMatchObject({ username: 'u', password: 'p', urlDomain: 'site.example.invalid', totp: null, customFields: [] })
    expect(secret.agentFieldAccess).toEqual(toMemberSecret({
      label: 'x', agentLabel: 'x', type: 1, payload: { type: 1, username: 'u', password: 'p', url: 'https://site.example.invalid/login', fields: [] },
      policy: defaultAgentVisibilityPolicy(1),
    }).agentFieldAccess)
    expect(() => newEntrySecretFromSubmission(payload, '   ')).toThrow(expect.objectContaining({ code: 'missing-field' }))
  })
})


describe.each(['palladin.agent-submission-payload.v2', 'palladin.agent-submission-payload.v4'])('additive payload %s', (schema) => {
  const id = `custom:${PIN_ID}`
  const totp = { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30, issuer: null, account: 'fixture' }
  const customFields = [
    { id, label: 'PIN', type: 'concealed', value: '4321' },
    { id: `custom:${FOREIGN_ID}`, label: 'OTP', type: 'totp', value: totp },
  ]
  it('merges sparse changes while retaining absent fields, TOTP and existing permissions', () => {
    const current = toMemberSecret({ label: 'Before', description: 'Keep', agentLabel: 'Agent', type: 1,
      payload: { type: 1, username: 'user', password: 'pass', notes: 'notes', fields: [{ id: PIN_ID, label: 'PIN', type: 'concealed', value: '1234' }] },
      policy: { ...defaultAgentVisibilityPolicy(1), fields: { ...defaultAgentVisibilityPolicy(1).fields, [`custom:${PIN_ID}`]: 'never' } } })
    const payload = { schema, identity: { entryType: 1, submissionKind: 2 }, description: '', content: { notes: '', customFields: [{ id, type: 'concealed', value: '4321' }, customFields[1]] } } as AgentSubmissionPayload
    const next = mergeSubmissionUpdate(current, payload)
    expect(next.description).toBe('')
    expect(next.content).toMatchObject({ username: 'user', password: 'pass', notes: '', customFields: [{ id, label: 'PIN', type: 'concealed', value: '4321' }, customFields[1]] })
    expect(next.agentFieldAccess).toEqual({ ...current.agentFieldAccess, [customFields[1].id]: 'never' })
    expect(parseMemberSecret(encodeMemberSecret(next))).toEqual(next)
    expect(() => mergeSubmissionUpdate(current, { ...payload, content: { customFields: [{ id: customFields[1].id, type: 'text', value: 'new' }] } })).toThrow()
    expect(() => mergeSubmissionUpdate(current, { ...payload, content: { customFields: [{ id, type: 'text', value: 'changed type' }] } })).toThrow()
  })
  it('creates a Key with reviewed description and custom fields denied by default', () => {
    const payload = { schema, identity: { entryType: 0, submissionKind: 1 }, label: 'Key', description: 'Purpose', content: { value: 'secret', customFields } } as AgentSubmissionPayload
    const next = newEntrySecretFromSubmission(payload, 'Reviewed key')
    expect(next.description).toBe('Purpose')
    expect(next.content.customFields).toEqual(customFields)
    expect(next.agentFieldAccess[id]).toBe('never')
    expect(next.agentFieldAccess[customFields[1].id]).toBe('never')
    expect(parseMemberSecret(encodeMemberSecret(next))).toEqual(next)
  })
})

describe('payload v4 addresses', () => {
  const payload = (schema: string, url: string) => ({
    schema, identity: { entryType: 1, submissionKind: 1 }, label: 'Host', content: { username: 'root', password: 'p', url },
  }) as AgentSubmissionPayload

  it.each(['ssh://build.example.com:22', 'db.example.com:5432', 'build-host'])('saves %s unchanged without a website domain', (url) => {
    const saved = newEntrySecretFromSubmission(payload('palladin.agent-submission-payload.v4', url), 'Host')
    expect(saved.content).toMatchObject({ url, urlDomain: null })
    expect(parseMemberSecret(encodeMemberSecret(saved))).toEqual(saved)
  })

  it('refuses a schema it does not know', () => {
    const unknown = payload('palladin.agent-submission-payload.v5', 'https://example.com')
    expect(() => newEntrySecretFromSubmission(unknown, 'Host')).toThrow(expect.objectContaining({ code: 'unsupported-version' }))
    const current = newEntrySecretFromSubmission(payload('palladin.agent-submission-payload.v4', 'build-host'), 'Host')
    expect(() => mergeSubmissionUpdate(current, unknown)).toThrow(expect.objectContaining({ code: 'unsupported-version' }))
  })
})
