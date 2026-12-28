import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MemberSecretV1 } from '@palladin/crypto'
import { MCP_SCOPE, mcpMemberSecret } from '../../../test/mcp-fixture'

const mocks = vi.hoisted(() => ({ icons: vi.fn(), prepare: vi.fn(), update: vi.fn(), previous: null as unknown }))
vi.mock('../../../shared/api/public-assets-api', () => ({ ensureWebsiteIconsWithin: mocks.icons }))
vi.mock('../../auth', () => ({ memberKeyFor: () => ({}), useAuthStore: { getState: () => ({ privateKey: {}, cryptoSessionGeneration: 1 }) } }))
vi.mock('../sync/member-sync-api', () => ({ getEncryptedVault: async () => ({ memberVaultKey: {} }) }))
vi.mock('../api/vault-api', () => ({ getCanonicalEntry: async () => ({ currentRevision: '4', entryKey: {}, memberSecret: {}, organizationId: 'org' }) }))
vi.mock('../sync/entry-revision-floor', () => ({ verifiedEntryRevision: async () => '4', raiseEntryRevisionFloor: async () => undefined }))
vi.mock('../../../shared/crypto/vault-protocol', () => ({ openMemberVaultKey: async () => new Uint8Array(32) }))
vi.mock('../../../shared/crypto/entry-protocol', () => ({ openMemberSecret: async () => structuredClone(mocks.previous) }))
vi.mock('../use-update-canonical-entry', () => ({ prepareCanonicalEntryUpdate: mocks.prepare }))
vi.mock('./mcp-api', () => ({ updateMcpServer: mocks.update }))

import { updateMcpServerEntry } from './use-update-mcp-server'

const ASSET = { id: '10000000-0000-4000-8000-0000000000aa', type: 'websiteIcon', name: 'host', url: 'https://assets.example.com/icon.png', revision: 3 }
const head = { vaultId: MCP_SCOPE.vaultId, entryId: MCP_SCOPE.entryId, currentRevision: '4', currentKeyVersion: 1 }
const savedSecret = () => mocks.prepare.mock.calls[0][1].nextCanonicalMemberSecret as MemberSecretV1

beforeEach(() => {
  vi.clearAllMocks()
  mocks.prepare.mockResolvedValue({ material: {} })
  mocks.update.mockResolvedValue(undefined)
})

describe('editing an MCP server', () => {
  it('gives a server saved without an icon the automatic icon of its host', async () => {
    mocks.previous = { ...mcpMemberSecret('oauth'), icon: null, color: null }
    const host = (mocks.previous as { content: { server: { host: string } } }).content.server.host
    mocks.icons.mockResolvedValue(new Map([[host, ASSET]]))
    await updateMcpServerEntry({ head, label: 'Analytics', description: '' })
    expect(savedSecret().icon).toMatchObject({ assetId: ASSET.id, revision: 3 })
  })

  it('keeps an icon the member chose when the address stays', async () => {
    mocks.previous = { ...mcpMemberSecret('oauth'), icon: { kind: 'glyph', value: 'rocket' }, color: '#123456' }
    await updateMcpServerEntry({ head, label: 'Analytics', description: '' })
    expect(savedSecret().icon).toEqual({ kind: 'glyph', value: 'rocket' })
    expect(mocks.icons).not.toHaveBeenCalled()
  })
})
