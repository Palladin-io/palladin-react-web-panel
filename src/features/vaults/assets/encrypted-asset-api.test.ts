import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HTTPError, type NormalizedOptions } from 'ky'
import { encodeBase64Url } from '@palladin/crypto'

const apiMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }))
vi.mock('../../../shared/api/client', () => ({ api: apiMock }))

import { downloadEncryptedAsset, uploadEncryptedAsset } from './encrypted-asset-api'
import { SupersededAssetKeyError } from './superseded-asset-key'

const vaultId = '11112233-4455-4677-8899-aabbccddeeff'
const assetId = '22222233-4455-4677-8899-aabbccddeeff'

async function digest(bytes: Uint8Array): Promise<string> {
  return encodeBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
}

describe('encrypted presentation asset transport', () => {
  beforeEach(() => {
    apiMock.get.mockReset()
    apiMock.post.mockReset().mockResolvedValue(new Response(null, { status: 201 }))
  })
  afterEach(() => vi.unstubAllGlobals())

  it('uploads only opaque ciphertext with its digest and structural scope', async () => {
    const ciphertext = Uint8Array.of(1, 2, 3, 4)
    const expectedDigest = await digest(ciphertext)
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) })
    await uploadEncryptedAsset({ vaultId, assetId, target: 1, mediaType: 'image/png', ciphertext })

    expect(apiMock.post).toHaveBeenCalledWith(`api/vaults/${vaultId}/assets`, {
      json: {
        vaultId,
        assetId,
        target: 1,
        entryId: null,
        mediaType: 'image/png',
        ciphertext: 'AQIDBA',
        ciphertextSha256: expectedDigest,
      },
      timeout: 60_000,
    })
  })

  it.each([
    [{ target: 'vault', entryId: null }, { target: 1 }],
    [{ target: 'entry', entryId: '33332233-4455-4677-8899-aabbccddeeff' }, { target: 2, entryId: '33332233-4455-4677-8899-aabbccddeeff' }],
  ])('reads the target the backend names: %j', async (metadata, expected) => {
    const ciphertext = Uint8Array.of(9, 8, 7)
    apiMock.get.mockReturnValue({ json: vi.fn().mockResolvedValue({
      assetId, mediaType: 'image/png', ciphertextLength: ciphertext.length,
      ciphertextSha256: await digest(ciphertext), downloadUrl: 'https://private.example/ciphertext', ...metadata,
    }) })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(ciphertext, { status: 200 })))
    await expect(downloadEncryptedAsset(vaultId, assetId)).resolves.toMatchObject(expected)
  })

  it.each([
    ['errors.backend.asset-vault-key-superseded', true],
    ['errors.backend.other-conflict', false],
  ])('reports a superseded Vault key only for its own conflict: %s', async (code, superseded) => {
    const response = new Response(JSON.stringify({ errors: { generalErrors: [code] } }), { status: 409 })
    apiMock.post.mockRejectedValue(new HTTPError(response, new Request('https://api.test/assets'), {} as NormalizedOptions))
    const error = await uploadEncryptedAsset({ vaultId, assetId, target: 1, mediaType: 'image/png', ciphertext: Uint8Array.of(1) })
      .catch((reason: unknown) => reason)
    expect(error instanceof SupersededAssetKeyError).toBe(superseded)
  })

  it('accepts additive transport metadata while authenticating the downloaded bytes', async () => {
    const ciphertext = Uint8Array.of(9, 8, 7)
    apiMock.get.mockReturnValue({ json: vi.fn().mockResolvedValue({
      assetId, target: 'vault', entryId: null, mediaType: 'image/png', ciphertextLength: ciphertext.length,
      ciphertextSha256: await digest(ciphertext), downloadUrl: 'https://private.example/ciphertext',
      futurePresentationHint: true,
    }) })
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(ciphertext, { status: 200 })))
    await expect(downloadEncryptedAsset(vaultId, assetId)).resolves.toMatchObject({ ciphertext })
  })

  it('rejects a substituted download before returning ciphertext to crypto', async () => {
    const ciphertext = Uint8Array.of(9, 8, 7)
    apiMock.get.mockReturnValue({ json: vi.fn().mockResolvedValue({
      assetId,
      target: 'vault',
      entryId: null,
      mediaType: 'image/png',
      ciphertextLength: ciphertext.length,
      ciphertextSha256: encodeBase64Url(new Uint8Array(32)),
      downloadUrl: 'https://private.example/ciphertext',
    }) })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(ciphertext, {
      status: 200,
      headers: { 'content-length': String(ciphertext.length) },
    })))

    await expect(downloadEncryptedAsset(vaultId, assetId)).rejects.toThrow('digest mismatch')
  })

  it('rejects a response larger than the authenticated metadata without growing memory', async () => {
    const ciphertext = Uint8Array.of(9, 8, 7, 6)
    apiMock.get.mockReturnValue({ json: vi.fn().mockResolvedValue({
      assetId,
      target: 'vault',
      entryId: null,
      mediaType: 'image/png',
      ciphertextLength: 3,
      ciphertextSha256: await digest(ciphertext.subarray(0, 3)),
      downloadUrl: 'https://private.example/ciphertext',
    }) })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(ciphertext, { status: 200 })))

    await expect(downloadEncryptedAsset(vaultId, assetId)).rejects.toThrow('exceeds declared length')
  })
})
