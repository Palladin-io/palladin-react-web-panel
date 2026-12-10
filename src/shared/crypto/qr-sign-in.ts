import {
  assertQrSignInMemberKey, computeQrSignInSas, encodeQrSignInQr, generateQrSignInKeyPair, openQrSignInEnvelope,
  qrSignInRecipientKeyDigest, QrSignInError, type QrSignInApprovedClaim, type QrSignInKeyPair,
  type QrSignInMaterial, type QrSignInRequest, toBase64Url, wipe, decodeBase64Url, SecretKeyHandle,
} from '@palladin/crypto'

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

/**
 * `claim` is the approved response without its session fields; the package
 * rejects any other field set as malformed-envelope before decapsulation. The
 * bound accountId that entered the SAS is the authority.
 */
export async function openQrSignInMaterial(
  request: QrSignInRequest,
  boundAccountId: string,
  claim: object,
): Promise<QrSignInMaterial> {
  return openQrSignInEnvelope(request, boundAccountId, claim as QrSignInApprovedClaim)
}

export interface QrSignInAccountKey {
  memberPublicKey: string | null | undefined
  memberKeyVersion: number | null | undefined
  memberKeySuiteId: string
}

/**
 * Independent authority: the authenticated account response's current member
 * key. On mismatch the material is wiped and `member-key-mismatch` is thrown.
 */
export function assertQrSignInAccountKey(material: QrSignInMaterial, account: QrSignInAccountKey): void {
  let memberPublicKey: Uint8Array = new Uint8Array(0)
  try {
    if (account.memberPublicKey) memberPublicKey = decodeBase64Url(account.memberPublicKey, MEMBER_PUBLIC_KEY_BYTES)
  } catch { /* An undecodable key fails the comparison below. */ }
  assertQrSignInMemberKey(material, {
    memberPublicKey,
    memberKeyVersion: account.memberKeyVersion ?? 0,
    memberKeySuiteId: account.memberKeySuiteId,
  })
}

/**
 * The verified member private key as a core handle for the auth store. Transitional: the package
 * opens the QR material as bytes until it yields a handle; the bytes are wiped with the material.
 */
export function qrSignInMemberKeyHandle(material: QrSignInMaterial): SecretKeyHandle {
  return SecretKeyHandle.importBytes('member-private-key', material.memberPrivateKey)
}

export function wipeQrSignInKeyPair(keyPair: QrSignInKeyPair | null | undefined): void {
  if (keyPair) wipe(keyPair.privateKey)
}

export function wipeQrSignInMaterial(material: QrSignInMaterial | null | undefined): void {
  if (!material) return
  wipe(material.memberPrivateKey)
  wipe(material.accountSecret)
}
