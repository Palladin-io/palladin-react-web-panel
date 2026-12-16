import { describe, expect, it, vi } from 'vitest'
const apiMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('../../../shared/api/client', () => ({ api: apiMock }))
import { commitRotation, getRotationMembers, listPendingRotations } from './rotation-api'

const id = '11111111-1111-4111-8111-111111111111'
const fence = { vaultId: id, rotationId: id, fencingToken: id, signal: new AbortController().signal }
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })
const epoch = { vaultKeyVersion: 1, vdkVersion: 1, agentMessageKeyVersion: 1, manifestSigningKeyVersion: 1 }

describe('rotation transport', () => {
  it('accepts additive rotation, reason and recipient fields', async () => {
    apiMock.get.mockResolvedValueOnce(response({ items: [{ id, vaultId: id, status: 'FutureStatus', cause: 'manual', scope: [],
      baseMemberKeyGeneration: 1, targetMemberKeyGeneration: 2, baseKeyEpoch: epoch, targetKeyEpoch: { ...epoch, futureHint: 1 },
      leaseOwnerId: null, leaseExpiresAt: null, triggeredBy: id, triggeredAt: '2026-12-15T00:00:00Z', committedBy: null,
      committedAt: null, lastFailureCode: null, reasons: [{ principalType: 'Agent', principalId: id, principalName: null,
        occurredAt: '2026-12-15T00:00:00Z', futureHint: true }], futureHint: true }] }))
    await expect(listPendingRotations()).resolves.toMatchObject([{ id, reasons: [{ principalType: 'Agent' }] }])

    apiMock.get.mockResolvedValueOnce(response({ items: [{ memberId: id, recipientKeyVersion: 1, keySuiteId: 'palladin-xwing-v1',
      recipientKeyFingerprint: 'fingerprint', publicKey: 'public-key', displayHint: 'new' }], nextAfterId: null }))
    await expect(getRotationMembers(fence)).resolves.toMatchObject({ items: [{ memberId: id }] })
  })

  it('rejects an invalid recipient key version before any key is sealed to it', async () => {
    apiMock.get.mockResolvedValueOnce(response({ items: [{ memberId: id, recipientKeyVersion: -1, keySuiteId: 'palladin-xwing-v1',
      publicKey: 'public-key' }], nextAfterId: null }))
    await expect(getRotationMembers(fence)).rejects.toThrow()
  })

  it('reports a structural commit conflict as a reconciliation, not a failure', async () => {
    apiMock.post.mockResolvedValueOnce(response({ missingMemberIds: [id] }, 409))
    await expect(commitRotation(fence, 'digest')).resolves.toBe(false)
    apiMock.post.mockResolvedValueOnce(response({}, 500))
    await expect(commitRotation(fence, 'digest')).rejects.toMatchObject({ status: 500 })
  })
})
