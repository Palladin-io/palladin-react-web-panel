import { createElement, type ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react'
import { sealXWingPackageWithRandomness } from '@palladin/crypto-testing'
import {
  concatBytes, encodeKeyWrapperContext, encodeUtf8, ENVELOPE_PURPOSE, generateRecipientKeyPairHandle, RECIPIENT_KEY_KIND,
  recipientFingerprint, sealVaultDerivedEnvelope, sha256Digest, toBase64Url, VAULT_XCHACHA20_POLY1305_V1,
  type SecretKeyHandle,
} from '@palladin/crypto'

interface VaultScope {
  organizationId: string
  vaultId: string
}

/** The Vault key wrapped for the Member; its bytes are known only to the test that seals plaintext. */
export async function memberVault(vaultKey: Uint8Array, { organizationId, vaultId }: VaultScope) {
  const member = await generateRecipientKeyPairHandle()
  const descriptor = {
    protocolVersion: 2, wrapperSuiteId: member.keySuiteId, purpose: 1,
    scope: { organizationId, vaultId, memberId: '44444444-4444-4444-8444-444444444444' },
    resourceRevision: '1', wrappedKeyVersion: 1, memberKeyGeneration: 1,
    recipientKeyKind: RECIPIENT_KEY_KIND.memberEncryption, recipientKeyVersion: 1,
    recipientFingerprint: recipientFingerprint({
      keySuiteId: member.keySuiteId, keyKind: RECIPIENT_KEY_KIND.memberEncryption, publicKey: member.publicKey }),
  }
  const contextHash = sha256Digest(concatBytes(encodeUtf8('PLDNX2CTX'), encodeKeyWrapperContext(descriptor as never)))
  return { member, memberVaultKey: { wrappedVaultKey: { descriptor, encodedSealedKeyPackage: toBase64Url(
    sealXWingPackageWithRandomness(vaultKey, member.publicKey, contextHash, crypto.getRandomValues(new Uint8Array(64)))) } } }
}

/** The encrypted Vault response at key epoch 1. */
export async function encryptedVault({ organizationId, vaultId }: VaultScope, vaultKey: SecretKeyHandle, memberVaultKey: unknown) {
  return {
    id: vaultId, organizationId, memberVaultKey, memberKeyGeneration: 1, currentKeyEpoch: { vaultKeyVersion: 1, vdkVersion: 1 },
    discoveryKey: await sealVaultDerivedEnvelope(vaultKey, {
      protocolVersion: 2, cryptoSuiteId: VAULT_XCHACHA20_POLY1305_V1, purpose: ENVELOPE_PURPOSE.vaultDiscoveryKeyByVk,
      scope: { organizationId, vaultId }, resourceRevision: '1', keyVersion: 1, memberKeyGeneration: 1,
      binding: { wrappingVaultKeyVersion: 1 },
    }, crypto.getRandomValues(new Uint8Array(32))),
  }
}

export function runHook<T>(hook: () => T) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children)
  return renderHook(hook, { wrapper }).result
}
