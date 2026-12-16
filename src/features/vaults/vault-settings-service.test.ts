import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getEncryptedVault: vi.fn(),
  openVaultProjection: vi.fn(),
  encryptMemberVaultMetadata: vi.fn(),
  upload: vi.fn(),
  deleteAsset: vi.fn(),
  put: vi.fn(),
}))

vi.mock('../../shared/lib/jwt', () => ({ parseJwtPayload: () => ({ org_id: '00112233-4455-4677-8899-aabbccddeeff' }) }))
vi.mock('../auth', () => ({ memberKeyFor: (privateKey: Uint8Array) => ({ privateKey, keySuiteId: 'palladin-x25519-sealed-box-v1' }),
  useAuthStore: {
    getState: () => ({
      privateKey: new Uint8Array(32).fill(4),
      userId: '11112233-4455-4677-8899-aabbccddeeff',
      accessToken: 'token',
    }),
  },
}))
vi.mock('../../shared/crypto/vault-protocol', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../shared/crypto/vault-protocol')>(),
  openVaultProjection: mocks.openVaultProjection,
  sealMemberVaultMetadata: mocks.encryptMemberVaultMetadata,
}))
vi.mock('./sync/member-sync-api', () => ({ getEncryptedVault: mocks.getEncryptedVault }))
vi.mock('./assets/encrypted-asset-service', () => ({ encryptAndUploadPresentationAsset: mocks.upload }))
vi.mock('./assets/encrypted-asset-api', () => ({ deleteEncryptedAsset: mocks.deleteAsset }))
vi.mock('../../shared/api/client', () => ({ api: { put: mocks.put } }))

import { presentationIconReference } from '@palladin/crypto'
import { SupersededAssetKeyError } from './assets/superseded-asset-key'
import { updateEncryptedVaultSettings, VaultMetadataConflictError } from './vault-settings-service'

const vaultId = '22222233-4455-4677-8899-aabbccddeeff'
const current = { name: 'Production', description: 'Current', iconReference: 'vault-asset:33332233-4455-4677-8899-aabbccddeeff' }
const next = { name: 'Production 2', description: 'Current' }
const summary = {
  id: vaultId,
  memberKeyGeneration: 3,
  currentKeyEpoch: { vaultKeyVersion: 7 },
  memberVaultMetadata: { descriptor: { resourceRevision: '12' }, encodedSuitePayload: 'old' },
  memberVaultKey: {},
}
const encryptedEnvelope = {
  descriptor: { resourceRevision: '13' },
  encodedSuitePayload: 'opaque-envelope',
}

describe('encrypted Vault settings transaction', () => {
  afterEach(() => vi.restoreAllMocks())
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getEncryptedVault.mockResolvedValue(summary)
    mocks.openVaultProjection.mockResolvedValue({
      vaultKey: new Uint8Array(32).fill(9),
      metadata: {
        schema: 'palladin.member-vault-metadata.v1', name: current.name,
        description: current.description,
        icon: { kind: 'encryptedAsset', assetId: '33332233-4455-4677-8899-aabbccddeeff' },
        color: null, grantMode: 'full',
      },
    })
    mocks.encryptMemberVaultMetadata.mockResolvedValue(encryptedEnvelope)
    mocks.put.mockResolvedValue(new Response(null, { status: 204 }))
    mocks.deleteAsset.mockResolvedValue(undefined)
  })

  it('accepts the glyph reference produced by the actual read contract', async () => {
    const icon = { kind: 'glyph' as const, value: 'shield' }
    mocks.openVaultProjection.mockResolvedValue({
      vaultKey: new Uint8Array(32).fill(9),
      metadata: { name: current.name, description: current.description, icon, grantMode: 'granular' },
    })
    const metadata = { ...current, iconReference: presentationIconReference(icon)! }
    await updateEncryptedVaultSettings({ vaultId, expectedMetadata: metadata, nextMetadata: metadata })
    expect(mocks.encryptMemberVaultMetadata).toHaveBeenCalledWith(
      expect.anything(), expect.anything(), expect.objectContaining({ icon }), expect.any(Uint8Array),
    )
  })

  it('fails before upload when the fresh authenticated revision differs from the edited base', async () => {
    await expect(updateEncryptedVaultSettings({
      vaultId,
      expectedMetadata: { ...current, description: 'stale' },
      nextMetadata: next,
    })).rejects.toBeInstanceOf(VaultMetadataConflictError)

    expect(mocks.upload).not.toHaveBeenCalled()
    expect(mocks.put).not.toHaveBeenCalled()
  })

  it('compensates a newly uploaded asset when the metadata compare-and-swap loses a race', async () => {
    const generatedAssetId = '44442233-4455-4677-8899-aabbccddeeff'
    vi.spyOn(crypto, 'randomUUID').mockReturnValue(generatedAssetId)
    mocks.upload.mockResolvedValue({ assetId: generatedAssetId, iconReference: `vault-asset:${generatedAssetId}` })
    mocks.put.mockResolvedValue(new Response(null, { status: 409 }))

    await expect(updateEncryptedVaultSettings({
      vaultId,
      expectedMetadata: current,
      nextMetadata: next,
      iconFile: new File(['image'], 'icon.png', { type: 'image/png' }),
    })).rejects.toBeInstanceOf(VaultMetadataConflictError)

    expect(mocks.deleteAsset).toHaveBeenCalledWith(vaultId, generatedAssetId)
  })

  it('commits only an encrypted envelope, then removes the superseded asset', async () => {
    const generatedAssetId = '44442233-4455-4677-8899-aabbccddeeff'
    vi.spyOn(crypto, 'randomUUID').mockReturnValue(generatedAssetId)
    mocks.upload.mockResolvedValue({ assetId: generatedAssetId, iconReference: `vault-asset:${generatedAssetId}` })

    const committed = await updateEncryptedVaultSettings({
      vaultId,
      expectedMetadata: current,
      nextMetadata: next,
      iconFile: new File(['image'], 'icon.png', { type: 'image/png' }),
    })

    expect(mocks.encryptMemberVaultMetadata).toHaveBeenCalledWith(
      expect.objectContaining({ id: vaultId, memberKeyGeneration: 3 }),
      summary.memberVaultMetadata,
      expect.objectContaining({
        schema: 'palladin.member-vault-metadata.v1', name: next.name,
        icon: { kind: 'encryptedAsset', assetId: generatedAssetId }, grantMode: 'full',
      }),
      expect.any(Uint8Array),
    )
    expect(mocks.put).toHaveBeenCalledWith(`api/vaults/${vaultId}`, {
      json: { memberVaultMetadata: encryptedEnvelope },
      throwHttpErrors: false,
    })
    expect(mocks.deleteAsset).toHaveBeenCalledWith(vaultId, '33332233-4455-4677-8899-aabbccddeeff')
    expect(committed.iconReference).toBe(`vault-asset:${generatedAssetId}`)
  })

  it('keeps the referenced asset when a lost response is reconciled as committed', async () => {
    const generatedAssetId = '44442233-4455-4677-8899-aabbccddeeff'
    vi.spyOn(crypto, 'randomUUID').mockReturnValue(generatedAssetId)
    mocks.upload.mockResolvedValue({ assetId: generatedAssetId, iconReference: `vault-asset:${generatedAssetId}` })
    mocks.put.mockRejectedValue(new TypeError('network response lost'))
    mocks.getEncryptedVault
      .mockResolvedValueOnce(summary)
      .mockResolvedValueOnce({ ...summary, memberVaultMetadata: encryptedEnvelope })

    await expect(updateEncryptedVaultSettings({
      vaultId,
      expectedMetadata: current,
      nextMetadata: next,
      iconFile: new File(['image'], 'icon.png', { type: 'image/png' }),
    })).resolves.toMatchObject({ iconReference: `vault-asset:${generatedAssetId}` })

    expect(mocks.deleteAsset).not.toHaveBeenCalledWith(vaultId, generatedAssetId)
  })

  it('does not risk deleting a possibly committed asset when reconciliation is unavailable', async () => {
    const generatedAssetId = '44442233-4455-4677-8899-aabbccddeeff'
    vi.spyOn(crypto, 'randomUUID').mockReturnValue(generatedAssetId)
    mocks.upload.mockResolvedValue({ assetId: generatedAssetId, iconReference: `vault-asset:${generatedAssetId}` })
    mocks.put.mockRejectedValue(new TypeError('network response lost'))
    mocks.getEncryptedVault.mockResolvedValueOnce(summary).mockRejectedValueOnce(new Error('offline'))

    await expect(updateEncryptedVaultSettings({
      vaultId,
      expectedMetadata: current,
      nextMetadata: next,
      iconFile: new File(['image'], 'icon.png', { type: 'image/png' }),
    })).rejects.toThrow('network response lost')

    expect(mocks.deleteAsset).not.toHaveBeenCalledWith(vaultId, generatedAssetId)
  })

  it('re-reads the Vault and retries the same asset id when a rotation superseded the key', async () => {
    const rotated = { ...summary, memberKeyGeneration: 4, currentKeyEpoch: { vaultKeyVersion: 8 } }
    mocks.getEncryptedVault.mockResolvedValueOnce(summary).mockResolvedValueOnce(rotated)
    mocks.upload.mockRejectedValueOnce(new SupersededAssetKeyError())
      .mockImplementation(async ({ scope }) => ({ assetId: scope.assetId, iconReference: `vault-asset:${scope.assetId}` }))

    await updateEncryptedVaultSettings({
      vaultId, expectedMetadata: current, nextMetadata: next, iconFile: new File(['image'], 'icon.png', { type: 'image/png' }),
    })

    const scopes = mocks.upload.mock.calls.map(([call]) => call.scope)
    expect(scopes).toMatchObject([{ keyVersion: 7, memberKeyGeneration: 3 }, { keyVersion: 8, memberKeyGeneration: 4 }])
    expect(scopes[1].assetId).toBe(scopes[0].assetId)
    expect(mocks.encryptMemberVaultMetadata).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ memberKeyGeneration: 4 }), expect.anything(), expect.anything(), expect.anything(),
    )
    expect(mocks.deleteAsset).not.toHaveBeenCalledWith(vaultId, scopes[0].assetId)
  })

  it('gives up after three superseded uploads', async () => {
    mocks.upload.mockRejectedValue(new SupersededAssetKeyError())
    await expect(updateEncryptedVaultSettings({
      vaultId, expectedMetadata: current, nextMetadata: next, iconFile: new File(['image'], 'icon.png', { type: 'image/png' }),
    })).rejects.toBeInstanceOf(SupersededAssetKeyError)
    expect(mocks.upload).toHaveBeenCalledTimes(3)
    expect(mocks.put).not.toHaveBeenCalled()
  })
})
