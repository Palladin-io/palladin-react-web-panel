import { buildAgentSubmission, resignAgentSubmission } from '@palladin/crypto-testing'
import {
  buildApproverKeySetChange, generateRecipientKeyPairHandle, RECIPIENT_KEY_KIND, recipientFingerprint, encodeBase64Url,
  type SecretKeyHandle, type SigningKeyPublication,
} from '@palladin/crypto'
import 'fake-indexeddb/auto'
import type { ReactNode } from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AgentSubmissionCryptoError,
  openOwnApproverKeys,
  type AgentEntrySubmission,
  type ApproverKeyWrap,
  type OrganizationApproverManifest,
} from '../../shared/crypto/agent-submission'
import { analytics } from '../../shared/lib/analytics'
import { PERMISSION_GRANT_MANAGE } from '../../shared/lib/permissions'
import { useAuthStore } from '../auth'
import type { ApproverKeySetChangeBody, ApproverKeysResponse, SubmissionListItem } from './api/submissions-api'

const fixture = JSON.parse(readFileSync(resolve(process.cwd(), 'src/shared/crypto/fixtures/agent-submission-v1/fixture.json'), 'utf8')) as {
  deterministicInputs: Record<string, string>
  context: { organizationId: string; agentId: string; memberId: string; memberKeyVersion: number; agentEd25519PublicKey: string }
  approverManifests: OrganizationApproverManifest[]
  approverKeyWraps: ApproverKeyWrap[]
  submissions: AgentEntrySubmission[]
  expectedPlaintext: { content: { password: string } }
}

const mocks = vi.hoisted(() => ({
  getAccount: vi.fn(),
  getApproverKeys: vi.fn(),
  getSubmission: vi.fn(),
  issueApproverKeyChallenge: vi.fn(),
  submitApproverKeySetChange: vi.fn(),
}))

vi.mock('../../shared/api/account-api', () => ({
  memberKeySuiteOf: (account: { memberPublicKeySuiteId?: string | null }) => account.memberPublicKeySuiteId ?? 'palladin-x25519-sealed-box-v1', getAccount: mocks.getAccount }))
vi.mock('./api/submissions-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api/submissions-api')>()),
  getApproverKeys: mocks.getApproverKeys,
  getSubmission: mocks.getSubmission,
  issueApproverKeyChallenge: mocks.issueApproverKeyChallenge,
  submitApproverKeySetChange: mocks.submitApproverKeySetChange,
}))

import { runApproverKeyChange } from './approver-keys'
import { useSubmissionReview } from './use-submissions'

const { organizationId, agentId, memberId } = fixture.context
const submissionId = fixture.submissions[0].submissionId
const target = fixture.submissions[0].target
const content = { username: 'alice@example.invalid', password: 'review-only-password', url: 'https://example.invalid/login' }
// The caller's Member key and the approver key set it bootstrapped, both inside the core.
let member: { keySuiteId: string; publicKey: Uint8Array; privateKey: SecretKeyHandle }
let keySet: { manifest: OrganizationApproverManifest; wraps: ApproverKeyWrap[] }
let built: { submission: Record<string, unknown>; agentSigningKey: SigningKeyPublication; agentSigningSecret: Uint8Array }
const spies: ReturnType<typeof vi.spyOn>[] = []

const readyState = (): ApproverKeysResponse => ({
  status: 'ready', keyVersion: 1, approverSetRevision: '1', manifest: keySet.manifest,
  myWraps: keySet.wraps, approvers: [], approverSetDigest: keySet.manifest.approverSetDigest,
  rotationRequired: false,
})

const item: SubmissionListItem = {
  submissionId, agentId, agentName: 'Agent',
  submissionKind: 2, entryType: 1, target, suggestedVaultId: null, state: 'pending',
  agentUseSuspended: false, createdAt: '2026-10-29T08:00:00Z', approverKeyVersion: 1,
}

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

function storedText(): string {
  const read = (storage: Storage) => Array.from({ length: storage.length }, (_, index) => {
    const key = storage.key(index)!
    return `${key}=${storage.getItem(key)}`
  }).join('\n')
  return `${read(localStorage)}\n${read(sessionStorage)}`
}

beforeAll(async () => {
  member = await generateRecipientKeyPairHandle()
  const self = {
    memberId, memberKeyVersion: 2, memberPublicKey: encodeBase64Url(member.publicKey), memberKeySuiteId: member.keySuiteId, hasWrap: false,
    memberKeyFingerprint: recipientFingerprint({ keySuiteId: member.keySuiteId, keyKind: RECIPIENT_KEY_KIND.memberEncryption, publicKey: member.publicKey }),
  }
  keySet = await buildApproverKeySetChange({
    kind: 'bootstrap', organizationId, memberId, memberKey: { keySuiteId: member.keySuiteId, privateKey: member.privateKey },
    challenge: { issuedAt: '2026-10-29T08:00:00Z', approverSetRevision: '1', approvers: [self] },
  })
  built = buildAgentSubmission({ organizationId, submissionId, agentId, submissionKind: 2, entryType: 1, target,
    approverManifest: keySet.manifest, payload: content })
})

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  sessionStorage.clear()
  const token = `h.${Buffer.from(JSON.stringify({ org_id: fixture.context.organizationId })).toString('base64url')}.s`
  useAuthStore.setState({
    userId: memberId, accessToken: token, privateKey: member.privateKey, memberKeySuiteId: member.keySuiteId,
    memberKeyVersion: 2, isVaultLocked: false, permissions: PERMISSION_GRANT_MANAGE, cryptoSessionGeneration: 7,
  })
  mocks.getAccount.mockResolvedValue({ userId: memberId, memberKeyVersion: 2, memberPublicKeySuiteId: member.keySuiteId })
  mocks.getApproverKeys.mockResolvedValue(readyState())
  mocks.getSubmission.mockResolvedValue({ submission: built.submission, agentSigningKey: built.agentSigningKey })
  spies.push(vi.spyOn(indexedDB, 'open'), vi.spyOn(analytics, 'capture'))
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) spies.push(vi.spyOn(console, method))
})

afterEach(() => {
  const persisted = storedText()
  expect(persisted).not.toContain(content.password)
  const [openIndexedDb, ...observers] = spies
  expect(openIndexedDb).not.toHaveBeenCalled()
  for (const spy of observers) expect(JSON.stringify(spy.mock.calls)).not.toContain(content.password)
  for (const spy of spies) spy.mockRestore()
  spies.length = 0
})

describe('submission review pipeline with the real crypto layer', () => {
  it('opens an Agent submission with keys unwrapped from the caller\'s own wraps, persisting nothing', async () => {
    const { result } = renderHook(() => useSubmissionReview(item), { wrapper })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data?.payload).toMatchObject({ identity: { submissionId, agentId }, content })
  })

  it('refuses a server-tampered envelope with a value-free code', async () => {
    mocks.getSubmission.mockResolvedValue({
      submission: { ...built.submission, target: { ...target, expectedEntryRevision: '6' } },
      agentSigningKey: built.agentSigningKey,
    })
    const { result } = renderHook(() => useSubmissionReview(item), { wrapper })
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.error).toBeInstanceOf(AgentSubmissionCryptoError)
    expect((result.current.error as AgentSubmissionCryptoError).code).toBe('invalid-agent-signature')
  })

  it('refuses a decrypted payload that violates the contract before anything is shown', async () => {
    const violating = buildAgentSubmission({ organizationId, submissionId, agentId, submissionKind: 2, entryType: 1, target,
      approverManifest: keySet.manifest, payload: { ...content, url: 'http://example.invalid/login' } })
    mocks.getSubmission.mockResolvedValue({ submission: violating.submission, agentSigningKey: violating.agentSigningKey })
    const { result } = renderHook(() => useSubmissionReview(item), { wrapper })
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect((result.current.error as AgentSubmissionCryptoError).code).toBe('invalid-field')
    expect(result.current.data).toBeUndefined()
  })

  it('refuses a correctly signed submission other than the one requested', async () => {
    const other = resignAgentSubmission({ ...built.submission, submissionId: '1d1d1d1d-1d1d-4d1d-8d1d-1d1d1d1d1d1d' }, built.agentSigningSecret)
    mocks.getSubmission.mockResolvedValue({ submission: other, agentSigningKey: built.agentSigningKey })
    const { result } = renderHook(() => useSubmissionReview(item), { wrapper })
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect((result.current.error as AgentSubmissionCryptoError).code).toBe('context-mismatch')
    expect(result.current.data).toBeUndefined()
  })

  it('refuses a submission whose Agent is not the one listed for review', async () => {
    const { result } = renderHook(() => useSubmissionReview({ ...item, agentId: '1b1b1b1b-1b1b-4b1b-8b1b-1b1b1b1b1b1b' }), { wrapper })
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect((result.current.error as AgentSubmissionCryptoError).code).toBe('context-mismatch')
  })

  it('refuses to open wraps served for another Member key version', async () => {
    mocks.getAccount.mockResolvedValue({ userId: memberId, memberKeyVersion: 3, memberPublicKeySuiteId: member.keySuiteId })
    const { result } = renderHook(() => useSubmissionReview(item), { wrapper })
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect((result.current.error as AgentSubmissionCryptoError).code).toBe('approver-not-recipient')
  })
})

describe('approver key changes with the real crypto layer', () => {
  function recipient(memberId: string, pair: { keySuiteId: string; publicKey: Uint8Array }, hasWrap: boolean, memberKeyVersion = 1) {
    return {
      memberId, memberKeyVersion, hasWrap, memberPublicKey: encodeBase64Url(pair.publicKey), memberKeySuiteId: pair.keySuiteId,
      memberKeyFingerprint: recipientFingerprint({
        keySuiteId: pair.keySuiteId, keyKind: RECIPIENT_KEY_KIND.memberEncryption, publicKey: pair.publicKey,
      }),
    }
  }

  it('bootstraps wraps for exactly the challenge approver set, not a stale GET list', async () => {
    // Approver keys are sealed only to active-suite Member keys.
    const caller = await generateRecipientKeyPairHandle()
    useAuthStore.setState({ privateKey: caller.privateKey, memberKeySuiteId: caller.keySuiteId, memberKeyVersion: 2 })
    mocks.getAccount.mockResolvedValue({ userId: fixture.context.memberId, memberKeyVersion: 2, memberPublicKeySuiteId: caller.keySuiteId })
    const colleague = await generateRecipientKeyPairHandle()
    const outsider = await generateRecipientKeyPairHandle()
    const self = recipient(fixture.context.memberId, caller, false, 2)
    const colleagueId = '2c2c2c2c-2c2c-4c2c-8c2c-2c2c2c2c2c2c'
    mocks.issueApproverKeyChallenge.mockResolvedValue({
      challengeId: 'c1', issuedAt: '2026-10-29T08:00:00Z', approverSetRevision: '1', approverSetDigest: 'ignored',
      approvers: [self, recipient(colleagueId, colleague, false)], expiresAt: '',
    })
    await runApproverKeyChange('bootstrap', {
      ...readyState(), status: 'absent', manifest: null, myWraps: null,
      approvers: [self, recipient('3c3c3c3c-3c3c-4c3c-8c3c-3c3c3c3c3c3c', outsider, false)],
    })
    const [route, body] = mocks.submitApproverKeySetChange.mock.calls[0] as [string, ApproverKeySetChangeBody]
    expect(route).toBe('bootstrap')
    expect(body.challengeId).toBe('c1')
    expect(body.wraps.map((wrap) => `${wrap.descriptor.memberId}:${wrap.descriptor.purpose}`).sort())
      .toEqual([`${colleagueId}:8`, `${colleagueId}:10`, `${fixture.context.memberId}:8`, `${fixture.context.memberId}:10`].sort())
    expect(body.manifest.continuitySignature).toBeUndefined()
    const opened = await openOwnApproverKeys(body.manifest, body.wraps.filter((wrap) => wrap.descriptor.memberId === fixture.context.memberId), {
      organizationId: fixture.context.organizationId, memberId: fixture.context.memberId,
      memberKeyVersion: 2, memberKey: { privateKey: caller.privateKey, keySuiteId: caller.keySuiteId },
    })
    // The opened approver keys exist only as core handles, never as JavaScript bytes.
    expect([opened.messagePrivateKey.kind, opened.signingSecret.kind]).toEqual(['approver-message-private-key', 'signing-private-key'])
    opened.messagePrivateKey.free(); opened.signingSecret.free()
  })

})
