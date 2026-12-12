import { useCallback, useEffect, useRef, useState } from 'react'
import { getAccount, memberKeySuiteOf } from '../../../shared/api/account-api'
import {
  createQrSignInKeyPair,
  encodeQrSignInPublicKey,
  openQrSignInMaterial,
  qrSignInQr,
  qrSignInSas,
  wipeQrSignInKeyPair,
  wipeQrSignInMaterial,
  type QrSignInKeyPair,
  type QrSignInKeyMaterial,
  type QrSignInRequest,
} from '../../../shared/crypto/qr-sign-in'
import { storeDeviceSecretKey } from '../../../shared/crypto/secret-key'
import { duringManualLoginCleanup } from '../../../shared/lib/manual-login-cleanup'
import {
  AuthRateLimitError,
  claimQrSignIn,
  revokeUninstalledLoginSession,
  startQrSignIn,
  type QrSignInClaim,
} from '../api/auth-api'
import { clearClientSession } from '../session/client-session'
import { beginManualUnlockAttempt } from '../session/manual-unlock-attempt'
import { useAuthStore } from '../stores/auth-store'

export type QrSignInState =
  | { step: 'starting' }
  | { step: 'waiting'; qr: string; expiresAt: number }
  | { step: 'compare'; sas: string }
  | { step: 'expired' | 'rejected' | 'failed' | 'unavailable' }

const POLL_INTERVAL_MS = 2_000

type ManualAttempt = ReturnType<typeof beginManualUnlockAttempt>
type ApprovedClaim = Extract<QrSignInClaim, { state: 'approved' }>

interface PendingSignIn {
  request: QrSignInRequest
  pollToken: string
  expiresAt: number
  attempt: ManualAttempt
  /** Bound account from the first `bound` claim; the authority for the SAS and the envelope. */
  boundAccountId: string | null
}

function hasClientSession(): boolean {
  const { accessToken, sessionId } = useAuthStore.getState()
  return Boolean(accessToken || sessionId)
}

/** Without a session this starts like password sign-in, from a cleared client profile. */
async function prepareClientForSignIn(): Promise<boolean> {
  if (hasClientSession()) return false
  await duringManualLoginCleanup(clearClientSession)
  return true
}

/**
 * Installs the approved session exactly like password sign-in, then publishes
 * the Member private key only after the authenticated account confirms it.
 */
async function installApprovedSignIn(own: PendingSignIn, approved: ApprovedClaim): Promise<void> {
  const { session: issued, ...claim } = approved
  const boundAccountId = own.boundAccountId
  const previous = useAuthStore.getState()
  let material: QrSignInKeyMaterial | null = null
  let installed = false
  try {
    if (!boundAccountId) throw new Error('QR sign-in approved before it was bound')
    own.attempt.assertCurrent()
    if (issued.userId !== boundAccountId) throw new Error('QR sign-in session belongs to another account')
    useAuthStore.getState().setTokens(issued)
    try {
      const account = await getAccount()
      own.attempt.assertCurrent()
      if (account.userId !== boundAccountId) throw new Error('QR sign-in session belongs to another account')
      const memberKeySuiteId = memberKeySuiteOf(account)
      // The authenticated account's current Member key is the authority the opened key must match.
      material = await openQrSignInMaterial(own.request, boundAccountId, claim, {
        memberPublicKey: account.memberPublicKey, memberKeyVersion: account.memberKeyVersion, memberKeySuiteId,
      })
      own.attempt.assertCurrent()
      await storeDeviceSecretKey(account.userId, material.accountSecret)
      own.attempt.assertCurrent()
      useAuthStore.getState().unlockVault(null, material.memberPrivateKey, undefined, memberKeySuiteId,
        account.memberKeyVersion ?? null)
      installed = true
    } catch (error) {
      // A cancelled attempt must still remove its own installed session, but never a newer one.
      if (own.attempt.isCurrent() || useAuthStore.getState().sessionId === issued.sessionId) await clearClientSession()
      throw error
    }
  } finally {
    wipeQrSignInMaterial(material, { memberKeyHandedOff: installed })
    if (!installed) await revokeUninstalledLoginSession(issued.accessToken)
  }
  // A locked session this sign-in replaced would otherwise keep a valid refresh lineage.
  if (previous.accessToken && previous.sessionId && previous.sessionId !== issued.sessionId) {
    void revokeUninstalledLoginSession(previous.accessToken)
  }
}

/**
 * Passwordless sign-in approved on a signed-in phone (palladin-protocol
 * `qr-sign-in/v1`). Without a session it starts like password sign-in; with a
 * locked session of the same account it replaces that session (unlock).
 */
export function useQrSignIn(onSignedIn: () => void) {
  const [state, setState] = useState<QrSignInState>({ step: 'starting' })
  const session = useRef<PendingSignIn | null>(null)
  const generation = useRef(0)
  const onSignedInRef = useRef(onSignedIn)
  useEffect(() => { onSignedInRef.current = onSignedIn }, [onSignedIn])

  const discard = useCallback(() => {
    const own = session.current
    session.current = null
    if (!own) return
    wipeQrSignInKeyPair(own.request.keyPair)
    own.attempt.cancel()
  }, [])

  const open = useCallback(async () => {
    const current = ++generation.current
    discard()
    let keyPair: QrSignInKeyPair | null = null
    let attempt: ManualAttempt | null = null
    try {
      keyPair = await createQrSignInKeyPair()
      const signingIn = await prepareClientForSignIn()
      if (current !== generation.current) return
      attempt = beginManualUnlockAttempt({ blockNewSharedUnlock: signingIn })
      const offer = await startQrSignIn(encodeQrSignInPublicKey(keyPair.publicKey))
      if (current !== generation.current) return
      const request: QrSignInRequest = { signInId: offer.signInId, challenge: offer.challenge, keyPair }
      const qr = qrSignInQr(request)
      const expiresAt = Date.parse(offer.expiresAt)
      session.current = { request, pollToken: offer.pollToken, expiresAt, attempt, boundAccountId: null }
      keyPair = null
      attempt = null
      setState({ step: 'waiting', qr, expiresAt })
    } catch {
      if (current === generation.current) setState({ step: 'failed' })
    } finally {
      wipeQrSignInKeyPair(keyPair)
      attempt?.cancel()
    }
  }, [discard])

  const restart = useCallback(() => {
    setState({ step: 'starting' })
    return open()
  }, [open])

  const cancel = useCallback(() => {
    generation.current++
    discard()
  }, [discard])

  useEffect(() => {
    // State changes only after the key pair and the sign-in request settle.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void open()
    const owned = generation
    return () => {
      owned.current++
      discard()
    }
  }, [open, discard])

  const polling = state.step === 'waiting' || state.step === 'compare'
  useEffect(() => {
    if (!polling) return
    const current = generation.current
    let busy = false
    let backoffUntil = 0
    const end = (step: 'expired' | 'rejected' | 'failed') => {
      discard()
      setState({ step })
    }
    const timer = window.setInterval(async () => {
      const own = session.current
      if (!own || busy || current !== generation.current) return
      if (Date.now() >= own.expiresAt) return end('expired')
      if (Date.now() < backoffUntil) return
      busy = true
      try {
        const claim = await claimQrSignIn(own.request.signInId, own.pollToken)
        if (current !== generation.current || session.current !== own) {
          if (claim.state === 'approved') await revokeUninstalledLoginSession(claim.session.accessToken)
          return
        }
        switch (claim.state) {
          case 'pending':
            return
          case 'unknown':
            return end(Date.now() >= own.expiresAt ? 'expired' : 'failed')
          case 'ended':
            return end(claim.reason === 'rejected' ? 'rejected' : claim.reason === 'expired' ? 'expired' : 'failed')
          case 'bound':
            if (own.boundAccountId === null) {
              // Unlock replaces only a session of the same account.
              if (hasClientSession() && useAuthStore.getState().userId !== claim.accountId) return end('failed')
              own.boundAccountId = claim.accountId
              setState({ step: 'compare', sas: qrSignInSas(own.request, claim.accountId) })
            } else if (own.boundAccountId !== claim.accountId) {
              end('failed')
            }
            return
        }
        await installApprovedSignIn(own, claim)
        if (current !== generation.current) return
        discard()
        onSignedInRef.current()
      } catch (error) {
        if (error instanceof AuthRateLimitError) {
          backoffUntil = Date.now() + (error.retryAfterSeconds ?? POLL_INTERVAL_MS / 1000) * 1000
          return
        }
        if (current === generation.current) end('failed')
      } finally {
        busy = false
      }
    }, POLL_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [polling, discard])

  return { state, restart, cancel }
}
