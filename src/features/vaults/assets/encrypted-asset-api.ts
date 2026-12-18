import { HTTPError } from 'ky'
import { z } from 'zod'
import { sha256Base64Url } from '../../../shared/crypto/digest'
import { api } from '../../../shared/api/client'
import { combineAbortSignals } from '../../../shared/lib/combine-abort-signals'
import { encodeBase64Url, type EncryptedAssetMediaType, type EncryptedAssetTarget } from '@palladin/crypto'
import { SupersededAssetKeyError } from './superseded-asset-key'

/**
 * For requests that carry a whole icon or a large batch: a 2 MiB icon needs
 * 11 s at 2 Mbit/s and 45 s at 0.5 Mbit/s, so the client's 10 s default would fail on every retry.
 */
export const LARGE_TRANSFER_TIMEOUT_MS = 60_000

const canonicalUuid = z.string().uuid().refine((value) => value === value.toLowerCase())
export const encryptedAssetMetadataSchema = z.object({
  assetId: canonicalUuid,
  // The backend names the target; the encrypted container binds its number.
  target: z.enum(['vault', 'entry']).transform((target): EncryptedAssetTarget => target === 'vault' ? 1 : 2),
  entryId: canonicalUuid.nullable(),
  mediaType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  ciphertextLength: z.number().int().positive().max(6 * 1024 * 1024),
  ciphertextSha256: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  downloadUrl: z.string().url().optional(),
})

async function targetsSupersededKey(error: unknown): Promise<boolean> {
  if (!(error instanceof HTTPError) || error.response.status !== 409) return false
  const body = await error.response.clone().text().catch(() => '')
  return body.includes('errors.backend.asset-vault-key-superseded')
}

export interface EncryptedAssetUpload {
  vaultId: string
  assetId: string
  target: EncryptedAssetTarget
  entryId?: string
  mediaType: EncryptedAssetMediaType
  ciphertext: Uint8Array
}

export async function uploadEncryptedAsset(input: EncryptedAssetUpload): Promise<void> {
  const ciphertextSha256 = sha256Base64Url(input.ciphertext)
  try {
    await api.post(`api/vaults/${input.vaultId}/assets`, {
      json: {
        vaultId: input.vaultId,
        assetId: input.assetId,
        target: input.target,
        entryId: input.entryId ?? null,
        mediaType: input.mediaType,
        ciphertext: encodeBase64Url(input.ciphertext),
        ciphertextSha256,
      },
      timeout: LARGE_TRANSFER_TIMEOUT_MS,
    })
  } catch (error) {
    if (await targetsSupersededKey(error)) throw new SupersededAssetKeyError()
    throw error
  }
}

async function readBoundedCiphertext(response: Response, expectedLength: number): Promise<Uint8Array> {
  if (!response.ok || !response.body) throw new Error('Encrypted asset download failed')
  const declared = response.headers.get('content-length')
  if (declared !== null && Number(declared) !== expectedLength) {
    await response.body.cancel().catch(() => undefined)
    throw new Error('Encrypted asset length mismatch')
  }
  const reader = response.body.getReader()
  const result = new Uint8Array(expectedLength)
  let offset = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (offset + value.length > expectedLength) throw new Error('Encrypted asset exceeds declared length')
      result.set(value, offset)
      offset += value.length
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined)
    throw error
  }
  if (offset !== expectedLength) throw new Error('Encrypted asset length mismatch')
  return result
}

/** Downloads private ciphertext and accepts it only at the declared length and digest. */
export async function downloadAssetCiphertext(
  source: { downloadUrl: string; ciphertextLength: number; ciphertextSha256: string },
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const url = new URL(source.downloadUrl)
  if (url.protocol !== 'https:' && url.hostname !== 'localhost') throw new Error('Encrypted asset download URL must use HTTPS')
  const timeout = AbortSignal.timeout(LARGE_TRANSFER_TIMEOUT_MS)
  const response = await fetch(url, { signal: signal ? combineAbortSignals([signal, timeout]) : timeout, credentials: 'omit', referrerPolicy: 'no-referrer' })
  const ciphertext = await readBoundedCiphertext(response, source.ciphertextLength)
  if (sha256Base64Url(ciphertext) !== source.ciphertextSha256) throw new Error('Encrypted asset digest mismatch')
  return ciphertext
}

export async function downloadEncryptedAsset(vaultId: string, assetId: string, signal?: AbortSignal): Promise<{
  ciphertext: Uint8Array
  mediaType: EncryptedAssetMediaType
  target: EncryptedAssetTarget
  entryId?: string
}> {
  const metadata = encryptedAssetMetadataSchema.parse(await api.get(`api/vaults/${vaultId}/assets/${assetId}`, { signal }).json())
  if (metadata.assetId !== assetId) throw new Error('Encrypted asset identifier mismatch')
  if (!metadata.downloadUrl) throw new Error('Encrypted asset download URL is missing')
  const ciphertext = await downloadAssetCiphertext({ ...metadata, downloadUrl: metadata.downloadUrl }, signal)
  return {
    ciphertext,
    mediaType: metadata.mediaType,
    target: metadata.target,
    ...(metadata.entryId ? { entryId: metadata.entryId } : {}),
  }
}

export async function deleteEncryptedAsset(vaultId: string, assetId: string): Promise<void> {
  await api.delete(`api/vaults/${vaultId}/assets/${assetId}`)
}
