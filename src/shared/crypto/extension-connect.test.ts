import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { decodeBase64Url, ExtensionConnectError, importMasterKeyFromDeviceEnvelope } from '@palladin/crypto'
import { openExtensionConnectOfferWithSeed } from '@palladin/crypto-testing'
import { isExtensionConnectMessage, sealExtensionConnectOffer, type ExtensionConnectInbound } from './extension-connect'

const loadDeviceSecretKey = vi.hoisted(() => vi.fn<(accountId: string) => Promise<Uint8Array | null>>())
vi.mock('./secret-key', () => ({ loadDeviceSecretKey }))

const fixturePath = resolve(process.cwd(), 'src/shared/crypto/fixtures/extension-connect-v1/vectors.json')
const raw = readFileSync(fixturePath)
const vectors = JSON.parse(raw.toString('utf8'))
const positive = vectors.positive
const issued = positive.issue.response
const request = positive.messages.request
const authority = {
  apiOrigin: positive.expected.apiOrigin,
  webOrigin: positive.expected.webOrigin,
  extensionId: positive.expected.extensionId,
  accountId: issued.context.accountId as string,
  organizationId: issued.context.organizationId as string,
}
const { apiOrigin, webOrigin, senderOrigin, extensionId, declinedAccountId } = positive.expected
const extensionExpected = { apiOrigin, webOrigin, senderOrigin, extensionId, declinedAccountId }
const hexBytes = (hex: string) => Uint8Array.from(hex.match(/../g)!.map((byte) => parseInt(byte, 16)))
const masterKeyBytes = () => decodeBase64Url(positive.synthetic.masterKeyBase64url)
const accountSecretBytes = () => decodeBase64Url(positive.synthetic.accountSecretBase64url)

describe('extension connect crypto adapter', () => {
  let secret: Uint8Array

  beforeEach(() => {
    secret = accountSecretBytes()
    loadDeviceSecretKey.mockReset().mockImplementation(async () => secret)
  })

  it('pins the imported palladin-protocol vectors', () => {
    expect(createHash('sha256').update(raw).digest('hex')).toBe('d32ecef01f751f3bba97cca5b579a81861e93c1c3f3a3afcb2fc82c5ef7c9d67')
  })

  it('seals MasterKey and Secret Key to the requesting extension key only and wipes the Secret Key', async () => {
    const masterKey = importMasterKeyFromDeviceEnvelope(masterKeyBytes())
    const envelope = await sealExtensionConnectOffer(authority, request, issued, masterKey)

    expect(loadDeviceSecretKey).toHaveBeenCalledWith(authority.accountId)
    expect(secret.every((byte) => byte === 0)).toBe(true)
    expect(envelope.context).toEqual(issued.context)
    expect(envelope.grantKemCiphertext).toBe(issued.grantKemCiphertext)
    expect(envelope.grantCiphertext).toBe(issued.grantCiphertext)

    const opened = openExtensionConnectOfferWithSeed(hexBytes(positive.synthetic.recipientSeedHex), request.connectNonce,
      { type: 'offer', envelope }, extensionExpected)
    expect(Array.from(opened.masterKey)).toEqual(Array.from(masterKeyBytes()))
    expect(Array.from(opened.accountSecret)).toEqual(Array.from(accountSecretBytes()))
    expect(opened.grantSecret).toBe(positive.synthetic.grantSecretBase64url)
    masterKey.free()
  })

  it.each([
    ['another account', { accountId: '22222222-2222-4222-8222-222222222222' }],
    ['another organization', { organizationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }],
    ['another extension', { extensionId: 'ponmlkjihgfedcbaponmlkjihgfedcba' }],
    ['another API origin', { apiOrigin: 'https://api.other.test' }],
    ['another panel origin', { webOrigin: 'https://app.other.test' }],
  ])('refuses an Identity context issued for %s than the panel authority', async (_, change) => {
    const masterKey = importMasterKeyFromDeviceEnvelope(masterKeyBytes())
    await expect(sealExtensionConnectOffer({ ...authority, ...change }, request, issued, masterKey))
      .rejects.toBeInstanceOf(ExtensionConnectError)
    expect(secret.every((byte) => byte === 0)).toBe(true)
    masterKey.free()
  })

  it('refuses a context that does not repeat the request nonce', async () => {
    const masterKey = importMasterKeyFromDeviceEnvelope(masterKeyBytes())
    const otherNonce = { ...request, connectNonce: 'QkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkI' }
    await expect(sealExtensionConnectOffer(authority, otherNonce, issued, masterKey)).rejects.toBeInstanceOf(ExtensionConnectError)
    masterKey.free()
  })

  it('seals nothing without the Secret Key on this browser', async () => {
    loadDeviceSecretKey.mockResolvedValue(null)
    const masterKey = importMasterKeyFromDeviceEnvelope(masterKeyBytes())
    await expect(sealExtensionConnectOffer(authority, request, issued, masterKey)).rejects.toThrow('Secret Key unavailable')
    masterKey.free()
  })

  it('refuses a released MasterKey handle', async () => {
    const masterKey = importMasterKeyFromDeviceEnvelope(masterKeyBytes())
    masterKey.free()
    await expect(sealExtensionConnectOffer(authority, request, issued, masterKey)).rejects.toThrow()
  })

  it('accepts exact contract messages and rejects every inbound negative vector', () => {
    for (const type of ['request', 'unavailable', 'ack'] as const) {
      expect(isExtensionConnectMessage(type, positive.messages[type])).toBe(true)
    }
    const inbound = (vectors.messageNegative as { type: string; message: unknown }[])
      .filter((vector) => vector.type !== 'hello')
    expect(inbound.length).toBeGreaterThan(0)
    for (const vector of inbound) expect(isExtensionConnectMessage(vector.type as ExtensionConnectInbound, vector.message)).toBe(false)
    expect(isExtensionConnectMessage('request', positive.messages.ack)).toBe(false)
  })
})
