import {
  assertQrSignInMemberKey,
  computeQrSignInSas,
  encodeQrSignInQr,
  generateQrSignInKeyPair,
  openQrSignInEnvelope,
  qrSignInRecipientKeyDigest,
  QrSignInError,
  type QrSignInApprovedClaim,
  type QrSignInKeyPair,
  type QrSignInMaterial,
  type QrSignInRequest,
} from '@palladin/crypto'
import { toBase64Url } from './encoding'
import { wipe } from './sodium'
import { decodeBase64Url } from './vault-v2-bytes'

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

const APPROVED_CLAIM_FIELDS = 'accountId,ciphertext,kemCiphertext,state'

/**
 * `claim` is the approved response without its session fields. qr-sign-in v1
 * browserRules: it carries exactly state = approved, accountId, kemCiphertext
 * and ciphertext, otherwise malformed-envelope before decapsulation. The bound
 * accountId that entered the SAS is the authority; the claim's must equal it.
 */
export async function openQrSignInMaterial(
  request: QrSignInRequest,
  boundAccountId: string,
  claim: object,
): Promise<QrSignInMaterial> {
  if (Object.keys(claim).sort().join() !== APPROVED_CLAIM_FIELDS || (claim as { state?: unknown }).state !== 'approved') {
    throw new QrSignInError('malformed-envelope')
  }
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

export function wipeQrSignInKeyPair(keyPair: QrSignInKeyPair | null | undefined): void {
  if (keyPair) wipe(keyPair.privateKey)
}

export function wipeQrSignInMaterial(material: QrSignInMaterial | null | undefined): void {
  if (!material) return
  wipe(material.memberPrivateKey)
  wipe(material.accountSecret)
}
