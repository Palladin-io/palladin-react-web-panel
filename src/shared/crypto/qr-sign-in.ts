import {
  computeQrSignInSas, encodeQrSignInQr, generateQrSignInKeyPair, openQrSignInMaterialHandle,
  qrSignInRecipientKeyDigest, QrSignInError, type QrSignInApprovedClaim, type QrSignInKeyPair,
  type QrSignInMaterial, type QrSignInRequest, toBase64Url, wipe, decodeBase64Url,
} from '@palladin/crypto'
import { releaseKey } from './key-lifetime'

/**
 * Browser side of palladin-protocol `qr-sign-in/v1`. The one-time key pair and
 * the opened material (member private key, Secret Key) are memory-only.
 */
export { QrSignInError }
export type { QrSignInApprovedClaim, QrSignInKeyPair, QrSignInMaterial, QrSignInRequest }

const MEMBER_PUBLIC_KEY_BYTES = 1216

export const createQrSignInKeyPair = generateQrSignInKeyPair

export function encodeQrSignInPublicKey(publicKey: Uint8Array): string {
  return toBase64Url(publicKey)
}

export function qrSignInQr(request: QrSignInRequest): string {
  return encodeQrSignInQr(request)
}

/** Only the bound accountId comes from the backend; the rest is this browser's own request. */
export function qrSignInSas(request: QrSignInRequest, boundAccountId: string): string {
  return computeQrSignInSas({
    accountId: boundAccountId,
    signInId: request.signInId,
    challenge: request.challenge,
    recipientPublicKeyDigest: qrSignInRecipientKeyDigest(request.keyPair.publicKey),
  })
}

export interface QrSignInAccountKey {
  memberPublicKey: string | null | undefined
  memberKeyVersion: number | null | undefined
  memberKeySuiteId: string
}

/** Opened QR material whose Member private key is a core handle. */
export type QrSignInKeyMaterial = Awaited<ReturnType<typeof openQrSignInMaterialHandle>>

/**
 * `claim` is the approved response without its session fields; the package rejects any other
 * field set as malformed-envelope before decapsulation. The bound accountId that entered the SAS
 * and the authenticated account's current Member key are the authorities; a different key fails
 * with `member-key-mismatch` and nothing is returned.
 */
export async function openQrSignInMaterial(
  request: QrSignInRequest,
  boundAccountId: string,
  claim: object,
  account: QrSignInAccountKey,
): Promise<QrSignInKeyMaterial> {
  let memberPublicKey: Uint8Array = new Uint8Array(0)
  try {
    if (account.memberPublicKey) memberPublicKey = decodeBase64Url(account.memberPublicKey, MEMBER_PUBLIC_KEY_BYTES)
  } catch { /* An undecodable key fails the comparison in the core. */ }
  return openQrSignInMaterialHandle(request, boundAccountId, claim as QrSignInApprovedClaim, {
    memberPublicKey,
    memberKeyVersion: account.memberKeyVersion ?? 0,
    memberKeySuiteId: account.memberKeySuiteId,
  })
}

export function wipeQrSignInKeyPair(keyPair: QrSignInKeyPair | null | undefined): void {
  if (keyPair) wipe(keyPair.privateKey)
}

/** Wipes the Secret Key and frees the Member key handle unless the auth store took it. */
export function wipeQrSignInMaterial(
  material: QrSignInKeyMaterial | null | undefined,
  { memberKeyHandedOff = false }: { memberKeyHandedOff?: boolean } = {},
): void {
  if (!material) return
  if (!memberKeyHandedOff) releaseKey(material.memberPrivateKey)
  wipe(material.accountSecret)
}
