import { generateRecipientKeyPairHandle, parseQrSignInQr, sealQrSignInEnvelope, toBase64Url } from '@palladin/crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import { createQrSignInKeyPair, openQrSignInMaterial, qrSignInQr, type QrSignInRequest } from './qr-sign-in'

const accountId = '00112233-4455-6677-8899-aabbccddeeff'
const signInId = toBase64Url(new Uint8Array(16).fill(0x51))
const challenge = toBase64Url(new Uint8Array(32).fill(0x52))
const accountSecret = new Uint8Array(32).fill(7)

let request: QrSignInRequest
let claim: Record<string, unknown>
let account: { memberPublicKey: string; memberKeyVersion: number; memberKeySuiteId: string }

beforeAll(async () => {
  request = { signInId, challenge, keyPair: await createQrSignInKeyPair() }
  const member = await generateRecipientKeyPairHandle()
  account = { memberPublicKey: toBase64Url(member.publicKey), memberKeyVersion: 3, memberKeySuiteId: 'palladin-xwing-v1' }
  const envelope = await sealQrSignInEnvelope(
    {
      accountId,
      scanned: parseQrSignInQr(qrSignInQr(request)),
      served: { challenge, recipientPublicKey: request.keyPair.publicKey },
      sasConfirmed: true,
    },
    { memberPrivateKey: member.privateKey, memberKeyVersion: 3, memberKeySuiteId: 'palladin-xwing-v1', accountSecret },
  )
  claim = { state: 'approved', accountId, ...envelope }
})

function without(field: string): Record<string, unknown> {
  const rest = { ...claim }
  delete rest[field]
  return rest
}

describe('openQrSignInMaterial', () => {
  it('opens a claim with exactly state, accountId, kemCiphertext and ciphertext', async () => {
    const material = await openQrSignInMaterial(request, accountId, claim, account)
    expect(material.accountSecret).toEqual(accountSecret)
    expect(material.memberPrivateKey.kind).toBe('member-private-key')
    material.memberPrivateKey.free()
  })

  it('refuses a Member key other than the authenticated account publishes', async () => {
    await expect(openQrSignInMaterial(request, accountId, claim, { ...account, memberKeyVersion: 4 }))
      .rejects.toMatchObject({ code: 'member-key-mismatch' })
  })

  // qr-sign-in v1 browserRules and openNegative vectors (palladin-protocol 942f3bb).
  it.each([
    ['unknown-claim-field', () => ({ ...claim, protocolVersion: 2 })],
    ['unknown-algorithm-field', () => ({ ...claim, algorithm: 'other' })],
    ['missing-ciphertext', () => without('ciphertext')],
    ['missing-state', () => without('state')],
    ['bound-state', () => ({ ...claim, state: 'bound' })],
  ])('fails %s with malformed-envelope before decapsulation', async (_name, approved) => {
    await expect(openQrSignInMaterial(request, accountId, approved(), account)).rejects.toMatchObject({ code: 'malformed-envelope' })
  })
})
