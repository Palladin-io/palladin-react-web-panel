import { describe, expect, it, vi } from 'vitest'
import { generateAgentMessageKeyPair, sealVaultDerivedKey, type MemberKeyAuthority, type VaultPrivateKeyEnvelopeContract } from '@palladin/crypto'
import { sealMcpCallDetails } from '@palladin/crypto-testing'
import { freshVaultKey } from '../../test/test-keys'
import { openVaultMcpCallDetails, type McpCallDetailsSource } from './mcp-call-details'

vi.mock('./vault-protocol', () => ({ openMemberVaultKey: async () => (await import('../../test/test-keys')).freshVaultKey() }))

const scope = {
  organizationId: '7c7c7c7c-7c7c-4c7c-8c7c-7c7c7c7c7c7c',
  vaultId: '7d7d7d7d-7d7d-4d7d-8d7d-7d7d7d7d7d7d',
  entryId: '7e7e7e7e-7e7e-4e7e-8e7e-7e7e7e7e7e7e',
}
const row = {
  grantId: '7f7f7f7f-7f7f-4f7f-8f7f-7f7f7f7f7f7f',
  agentId: '7a7a7a7a-7a7a-4a7a-8a7a-7a7a7a7a7a7a',
  eventId: '0194b2c8-7a1e-7c3d-9e2f-0a1b2c3d4e5f',
  toolRef: 'AAECAwQFBgcICQoLDA0ODw',
}
const OTHER_EVENT_ID = '0194b2c8-7a1e-7c3d-9e2f-0a1b2c3d4e60'

async function sealedCall(args: Record<string, unknown>) {
  const vaultKey = await freshVaultKey()
  const message = await generateAgentMessageKeyPair()
  const privateKey = sealVaultDerivedKey(vaultKey, {
    protocolVersion: 2, cryptoSuiteId: 'palladin-vault-xchacha-v1', purpose: 3,
    scope: { organizationId: scope.organizationId, vaultId: scope.vaultId },
    resourceRevision: '1', keyVersion: 4, memberKeyGeneration: 1, binding: { wrappingVaultKeyVersion: 1 },
  } as never, message.privateKey) as VaultPrivateKeyEnvelopeContract
  vaultKey.free()
  const { envelope, agentSigningKey } = sealMcpCallDetails('exec', args,
    { ...scope, ...row, memberKeyGeneration: 1, agentMessageKeyVersion: 4 }, message.publicKey)
  const vault = {
    organizationId: scope.organizationId, memberVaultKey: {} as never,
    vaultPrivateKeys: [privateKey], vaultAgentMessageKeySuiteId: message.keySuiteId,
  }
  const source: McpCallDetailsSource = { id: 'log-1', envelope, agentSigningKey, expected: { entryId: scope.entryId, ...row } }
  return { vault, source }
}

const memberKey = {} as MemberKeyAuthority

describe('openVaultMcpCallDetails', () => {
  it('opens the tool and arguments for the audit row they were sealed for', async () => {
    const { vault, source } = await sealedCall({ command: 'posthog query run' })
    const opened = await openVaultMcpCallDetails(scope.vaultId, vault, memberKey, [source])
    expect(opened.get('log-1')).toEqual({ tool: 'exec', arguments: { command: 'posthog query run' }, truncated: false })
  })

  it('refuses details shown in a row for another event', async () => {
    const { vault, source } = await sealedCall({ command: 'posthog query run' })
    const moved = { ...source, expected: { ...source.expected, eventId: OTHER_EVENT_ID } }
    const opened = await openVaultMcpCallDetails(scope.vaultId, vault, memberKey, [moved])
    expect(opened.get('log-1')).toBeNull()
  })

  it('refuses details shown in another Vault', async () => {
    const { vault, source } = await sealedCall({ command: 'posthog query run' })
    const opened = await openVaultMcpCallDetails('7b7b7b7b-7b7b-4b7b-8b7b-7b7b7b7b7b7b', vault, memberKey, [source])
    expect(opened.get('log-1')).toBeNull()
  })
})
