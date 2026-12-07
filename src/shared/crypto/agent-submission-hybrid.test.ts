import { describe, expect, it } from 'vitest'
import fixture from './fixtures/agent-structure-signatures-v1/fixture.json'
import { openSubmissionAsApprover, type SubmissionApproverAuthority } from './agent-submission'
import { decodeBase64Url } from './vault-v2-bytes'

// palladin-protocol contracts/agent-structure-signatures/v1, vendored byte-for-byte. The submission
// vectors reuse agent-submission/v1 identity and wraps, so a valid signature proceeds to the
// approver key check (`recipient-key-mismatch`) and an invalid one stops at `invalid-agent-signature`.
interface SubmissionVector {
  name: string
  kind: string
  currentKey: 'hybrid' | 'ed25519'
  submission: Record<string, unknown>
}

const vectors = (fixture.vectors as SubmissionVector[]).filter((vector) => vector.kind === 'submission')
const negatives = (fixture.negative as SubmissionVector[]).filter((vector) => vector.kind === 'submission')
const keys = { hybrid: fixture.keys.hybrid, ed25519: fixture.keys.ed25519 }

function authority(vector: SubmissionVector, currentKey = keys[vector.currentKey]): SubmissionApproverAuthority {
  return {
    organizationId: vector.submission.organizationId as string,
    submissionId: vector.submission.submissionId as string,
    agentId: vector.submission.agentId as string,
    agentEd25519PublicKey: decodeBase64Url(keys.ed25519.publicKey),
    agentSigningKey: currentKey,
    approverKeys: {
      keyVersion: 99,
      messagePublicKey: new Uint8Array(32),
      messagePrivateKey: new Uint8Array(32),
      messageKeyFingerprint: 'unrelated',
    },
  }
}

const codeOf = (promise: Promise<unknown>) => promise.then(() => 'opened', (error: { code?: string }) => error.code)

describe('hybrid Agent submission signatures (agent-structure-signatures v1)', () => {
  it.each(vectors)('$name verifies with the Agent current key only', async (vector) => {
    expect(await codeOf(openSubmissionAsApprover(vector.submission, authority(vector)))).toBe('recipient-key-mismatch')
    const other = vector.currentKey === 'hybrid' ? keys.ed25519 : keys.hybrid
    expect(await codeOf(openSubmissionAsApprover(vector.submission, authority(vector, other))))
      .toBe('invalid-agent-signature')
  })

  it.each(negatives)('rejects $name before any key is opened', async (vector) => {
    expect(await codeOf(openSubmissionAsApprover(vector.submission, authority(vector))))
      .toMatch(/^(invalid-agent-signature|unsupported-version|invalid-field|unknown-field|missing-field)$/)
  })

  it('refuses a hybrid submission when the directory has no current key', async () => {
    const hybrid = vectors.find((vector) => vector.name === 'submission-v3-hybrid')!
    expect(await codeOf(openSubmissionAsApprover(hybrid.submission, { ...authority(hybrid), agentSigningKey: undefined })))
      .toBe('invalid-agent-signature')
  })
})
