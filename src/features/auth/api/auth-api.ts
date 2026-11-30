import { browserSessionPost, browserSessionHeaders, withBrowserSessionLock } from '../../../shared/api/browser-session-transport'
import { refreshBrowserSession, logoutBrowserSession } from '../session/browser-session'
import ky, { HTTPError } from 'ky'
import { api } from '../../../shared/api/client'
import { getAnalyticsHeaders } from '../../../shared/api/analytics-headers'
import { env } from '../../../shared/lib/env'
import type { AuthResponse } from '../../../shared/api/types'
import { clearClientSession } from '../session/client-session'

// A rejected login proof belongs to the form, not the existing session's 401 recovery.
const loginApi = ky.create({
  prefixUrl: env.apiUrl,
  credentials: 'omit',
  redirect: 'error',
  retry: 0,
  hooks: {
    beforeRequest: [(request) => {
      for (const [name, value] of Object.entries(getAnalyticsHeaders())) {
        request.headers.set(name, value)
      }
    }],
  },
})

/** Retire only an unused login response; never clear or refresh the live client. */
export async function revokeUninstalledLoginSession(accessToken: string): Promise<void> {
  try {
    await loginApi.post('api/browser/auth/discard', { headers: { ...browserSessionHeaders, Authorization: `Bearer ${accessToken}` }, timeout: 2000 })
  } catch { /* Best effort for a response that was never installed locally. */ }
}

// ─── Email + password (Variant A: login password IS the master password) ──────

/**
 * Registration payload. Reuses the `SetupAccount` crypto material verbatim
 * The v3 client derives one Argon2id account root from the password, then
 * domain-separates an authentication credential and master key. Only the
 * authentication credential and opaque wrapped key material cross the network.
 */
export interface RegisterPayload {
  accountId: string
  email: string
  displayName: string
  preferredLanguage?: string
  securityVersion: number
  kdfProfileId: string
  authCredential: string
  kdfSalt: string
  recoverySalt: string
  publicKeySuiteId: string
  publicKey: string
  encryptedPrivateKey: string
  encryptedPrivateKeyByRecovery: string
}

/** Login response when TOTP is enabled: no tokens yet, a short-lived challenge. */
export interface TotpRequiredResponse {
  totpRequired: true
  /** Single-use, ~5 min token that authorizes the TOTP step. */
  challengeToken: string
}

export type PasswordLoginResponse = AuthResponse | TotpRequiredResponse

export class AuthRateLimitError extends Error {
  readonly retryAfterSeconds: number | null

  constructor(retryAfterSeconds: number | null) {
    super('auth-rate-limited')
    this.name = 'AuthRateLimitError'
    this.retryAfterSeconds = retryAfterSeconds
  }
}

function retryAfterSeconds(response: Response): number | null {
  const header = response.headers.get('Retry-After')
  if (!header) return null

  const seconds = Number(header)
  if (Number.isInteger(seconds) && seconds > 0) return seconds

  const retryAt = Date.parse(header)
  if (Number.isNaN(retryAt)) return null
  return Math.max(1, Math.ceil((retryAt - Date.now()) / 1000))
}

async function mapAuthRateLimit<T>(operation: Promise<T>): Promise<T> {
  try {
    return await operation
  } catch (error) {
    if (error instanceof HTTPError && error.response.status === 429) {
      throw new AuthRateLimitError(retryAfterSeconds(error.response))
    }
    throw error
  }
}

export function isTotpRequired(
  response: PasswordLoginResponse,
): response is TotpRequiredResponse {
  return (response as TotpRequiredResponse).totpRequired === true
}

export function register(payload: RegisterPayload): Promise<AuthResponse> {
  return browserSessionPost('auth/register', { json: payload })
}

/**
 * Pre-login KDF bootstrap. Unknown emails receive an indistinguishable
 * pseudo-profile response (anti-enumeration), never a 404.
 */
export interface LoginKdfBootstrap {
  accountId: string
  profileId: string
  securityVersion: number
  kdfSalt: string
  memoryKiB: number
  iterations: number
  parallelism: number
  accountSecretRequired?: boolean
}

export function fetchLoginKdf(email: string): Promise<LoginKdfBootstrap> {
  return mapAuthRateLimit(
    loginApi.post('api/auth/login/salt', { json: { email } }).json(),
  )
}

export function passwordLogin(input: {
  email: string
  securityVersion: number
  kdfProfileId: string
  authCredential: string
}): Promise<PasswordLoginResponse> {
  return mapAuthRateLimit(browserSessionPost('auth/login', { json: input }))
}

/**
 * Second login factor. `code` is either a 6-digit TOTP code or a recovery code
 * — the server accepts both on this endpoint.
 */
export function totpLogin(input: {
  challengeToken: string
  code: string
}): Promise<AuthResponse> {
  return mapAuthRateLimit(browserSessionPost('auth/login/totp', { json: input }))
}

// ─── Email verification ───────────────────────────────────────────────────────

export interface VerifyEmailResponse {
  status: string
  userId: string
  waitlistDeveloperBenefitStartedAt?: string | null
  waitlistDeveloperBenefitEndsAt?: string | null
}

export function verifyEmail(token: string): Promise<VerifyEmailResponse> {
  return api.post('api/auth/verify-email', { json: { token } }).json()
}

/** Resend the verification email (JWT). 202 when sent, 204 no-op if already verified. */
export function resendVerificationEmail(): Promise<void> {
  return api.post('api/auth/verify-email/resend').json<void>()
}

// ─── TOTP enrollment (JWT) ────────────────────────────────────────────────────

export interface TotpEnrollResponse {
  /** base32 shared secret, shown for manual entry. */
  secret: string
  /** otpauth:// URI encoded into the QR code. */
  otpauthUri: string
}

export interface TotpConfirmResponse {
  /** One-time recovery codes — shown once, only hashes stored server-side. */
  recoveryCodes: string[]
}

export function enrollTotp(currentAuthCredential: string): Promise<TotpEnrollResponse> {
  return api.post('api/auth/totp/enroll', { json: { currentAuthCredential } }).json()
}

export function confirmTotp(code: string, currentAuthCredential: string): Promise<TotpConfirmResponse> {
  return api.post('api/auth/totp/confirm', { json: { code, currentAuthCredential } }).json()
}

export function disableTotp(code: string, currentAuthCredential: string): Promise<void> {
  return api.post('api/auth/totp/disable', { json: { code, currentAuthCredential } }).json<void>()
}

export function refreshSession(expectedSessionId?: string): Promise<AuthResponse> {
  return refreshBrowserSession(expectedSessionId)
}

export async function logout(expectedSessionId: string): Promise<void> {
  try { await logoutBrowserSession(expectedSessionId) }
  finally { await clearClientSession() }
}

/** Anonymous recipient session for `recipient-shows-qr` (identity-kdf v3 device pairing). */
export interface SecretKeyTransferOffer {
  transferId: string
  challenge: string
  pollToken: string
  expiresAt: string
}

export type SecretKeyTransferClaim =
  | { status: 'pending' }
  | { status: 'expired' }
  /** Unknown to the server: the other device cancelled it, or it was already removed. */
  | { status: 'unavailable' }
  | { status: 'delivered'; accountId: string; kemCiphertext: string; ciphertext: string }

export function createSecretKeyTransfer(recipientPublicKey: string): Promise<SecretKeyTransferOffer> {
  return mapAuthRateLimit(
    loginApi.post('api/auth/secret-key-transfers', { json: { recipientPublicKey } }).json<SecretKeyTransferOffer>(),
  )
}

/** 202 while waiting; 200 delivers the envelope once; 404/410 when expired, consumed or cancelled. */
export async function claimSecretKeyTransfer(transferId: string, pollToken: string): Promise<SecretKeyTransferClaim> {
  const response = await loginApi.post(`api/auth/secret-key-transfers/${encodeURIComponent(transferId)}/claim`, {
    json: { pollToken }, throwHttpErrors: false,
  })
  if (response.status === 202) return { status: 'pending' }
  if (response.status === 410) return { status: 'expired' }
  if (response.status === 404) return { status: 'unavailable' }
  if (response.status === 429) throw new AuthRateLimitError(retryAfterSeconds(response))
  if (!response.ok) throw new Error(`Secret Key transfer claim failed with status ${response.status}`)
  const body = await response.json() as { accountId: string; kemCiphertext: string; ciphertext: string }
  return { status: 'delivered', accountId: body.accountId, kemCiphertext: body.kemCiphertext, ciphertext: body.ciphertext }
}

export async function cancelSecretKeyTransferAsRecipient(transferId: string, pollToken: string): Promise<void> {
  await loginApi.delete(`api/auth/secret-key-transfers/${encodeURIComponent(transferId)}`, {
    json: { pollToken }, throwHttpErrors: false,
  })
}

/** Anonymous browser request for palladin-protocol `qr-sign-in/v1`; all values are canonical base64url. */
export interface QrSignInOffer {
  signInId: string
  challenge: string
  pollToken: string
  expiresAt: string
}

export type QrSignInClaim =
  | { state: 'pending' }
  | { state: 'bound'; accountId: string }
  | { state: 'approved'; accountId: string; kemCiphertext: string; ciphertext: string; session: AuthResponse }
  /** 404: unknown sign-in or poll token. */
  | { state: 'unknown' }
  /** 410: the backend's reason, `errors.backend.sign-in-{rejected|expired|consumed}`. */
  | { state: 'ended'; reason: 'rejected' | 'expired' | 'consumed' | null }

const QR_SIGN_IN_ENDED = ['rejected', 'expired', 'consumed'] as const

async function qrSignInEndedReason(response: Response): Promise<(typeof QR_SIGN_IN_ENDED)[number] | null> {
  try {
    const body = await response.json() as { error?: unknown }
    return QR_SIGN_IN_ENDED.find(reason => body.error === `errors.backend.sign-in-${reason}`) ?? null
  } catch {
    return null
  }
}

export function startQrSignIn(recipientPublicKey: string): Promise<QrSignInOffer> {
  return mapAuthRateLimit(
    loginApi.post('api/auth/qr-sign-ins', { json: { recipientPublicKey } }).json<QrSignInOffer>(),
  )
}

/**
 * The approved claim issues the same session as password sign-in: an in-memory
 * access token in the body and the HttpOnly refresh cookie, so it is sent with
 * credentials and under the origin-wide browser-session lock.
 */
export function claimQrSignIn(signInId: string, pollToken: string): Promise<QrSignInClaim> {
  return withBrowserSessionLock(env.apiUrl, async () => {
    const response = await loginApi.post(`api/auth/qr-sign-ins/${encodeURIComponent(signInId)}/claim`, {
      json: { pollToken }, credentials: 'include', cache: 'no-store', timeout: false, throwHttpErrors: false,
    })
    if (response.status === 202) return { state: 'pending' }
    if (response.status === 404) return { state: 'unknown' }
    if (response.status === 410) return { state: 'ended', reason: await qrSignInEndedReason(response) }
    if (response.status === 429) throw new AuthRateLimitError(retryAfterSeconds(response))
    if (!response.ok) throw new Error(`QR sign-in claim failed with status ${response.status}`)
    return response.json<QrSignInClaim>()
  })
}
