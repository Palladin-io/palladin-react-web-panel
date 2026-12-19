import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore } from '../auth'
import { ENTRY_TYPE_CREDENTIAL, ENTRY_TYPE_CREDIT_CARD, ENTRY_TYPE_KEY, ENTRY_TYPE_SCRIPT } from './types'
import type { ParsedEntry } from './import'
import { getCanonicalEntry } from './api/vault-api'
import { listGrantableFields } from '@palladin/crypto'
import { useImportEntries } from './use-import-entries'
import { VaultLockedError } from './use-create-entry'
import { entriesQueryKey } from './use-entries'
import { VAULTS_QUERY_KEY } from './use-vaults'
import { useMemberSyncStore } from './sync/member-sync-store'
import * as entryDraft from '../../shared/crypto/entry-draft'
import { openMemberSecret, sealCanonicalEntry } from '../../shared/crypto/entry-protocol'

const { archiveEntryMock, importEntriesMock, updateEntryMock, fullGrantsMock, activeGrantsMock, grantEnvelopeMock, challengesMock, encryptedVaultMock, toMemberSecretMock, ensureWebsiteIconsMock, openVaultKeyMock, assetsByIdsMock } = vi.hoisted(() => ({
  archiveEntryMock: vi.fn(async () => undefined),
  importEntriesMock: vi.fn(async (_vaultId: string, body: { entries: unknown[] }) => ({
    importedCount: body.entries.length,
    entryIds: body.entries.map((_, i) => `e${i}`),
  })),
  updateEntryMock: vi.fn(async () => ({ currentRevision: '2' })),
  fullGrantsMock: vi.fn(async () => [] as unknown[]),
  activeGrantsMock: vi.fn(async () => ({ items: [] as unknown[], nextCursor: null })),
  grantEnvelopeMock: vi.fn(async ({ grantId, entryId }: { grantId: string; entryId: string }) => ({
    grantId, entryId,
  })),
  challengesMock: vi.fn(async (_vaultId: string, count: number) =>
    Array.from({ length: count }, (_, index) => ({ entryId: `entry-${index}`, expiresAt: '2026-07-27T00:00:00Z' }))),
  encryptedVaultMock: vi.fn(async () => ({
    id: 'vault-1', memberKeyGeneration: 1,
    currentKeyEpoch: { vaultKeyVersion: 1, vdkVersion: 1 },
    memberVaultKey: { wrappedVaultKey: { descriptor: { scope: { organizationId: 'org-1' } } } },
    discoveryKey: {},
  })),
  toMemberSecretMock: vi.fn(({ label, payload }: { label: string; payload: Record<string, unknown> }) => ({
    schema: 'palladin.member-secret.v1', memberLabel: label, agentLabel: label,
    entryType: 'cardNumber' in payload ? 'creditCard' : 'credential', content: { customFields: [] }, agentFieldAccess: {},
  })),
  ensureWebsiteIconsMock: vi.fn(async (
    hostnames: string[],
    onProgress?: (ready: number, total: number) => void,
    assertActive?: () => void,
  ) => {
    assertActive?.()
    onProgress?.(hostnames.length, hostnames.length)
    return new Map(hostnames.map((hostname) => [hostname, {
      id: '11111111-1111-4111-8111-111111111111', type: 'websiteIcon', name: hostname,
      revision: 1, url: `https://assets.palladin.io/${hostname}.png`,
    }]))
  }),
  openVaultKeyMock: vi.fn(async () => new Uint8Array(32)),
  assetsByIdsMock: vi.fn(async (...ids: [string[]]) => { void ids; return [] as unknown[] }),
}))

vi.mock('../../shared/api/public-assets-api', () => ({
  normalizePublicHostname: (value: string) => value.includes('://')
    ? new URL(value).hostname
    : value || null,
  ensureWebsiteIcons: ensureWebsiteIconsMock,
  ensureWebsiteIconsUntilSettled: ensureWebsiteIconsMock,
  getPublicAssetsByIds: assetsByIdsMock,
}))

vi.mock('./api/vault-api', () => ({
  archiveCanonicalEntry: archiveEntryMock,
  importEntries: importEntriesMock,
  updateCanonicalEntry: updateEntryMock,
  issueEntryCreationChallenges: challengesMock,
  getCanonicalEntry: vi.fn(async () => ({
    id: 'old-1', organizationId: 'org-1', vaultId: 'vault-1', currentRevision: '1',
    currentKeyVersion: 1, memberIndexRevision: '1', agentDiscoveryRevisionHighWatermark: '1',
    deliveryPolicy: 'injectOnly', entryKey: { descriptor: { resourceRevision: '1' } }, memberSecret: {},
  })),
}))

vi.mock('../grants', () => ({
  collectActiveFullGrants: fullGrantsMock,
  getOrgGrants: activeGrantsMock,
  GRANT_STATUS_ACTIVE: 'active',
  GRANT_TYPE_FULL: 'full',
  GRANT_TYPE_GRANULAR: 'granular',
}))

vi.mock('./sync/member-sync-api', () => ({
  getEncryptedVault: encryptedVaultMock,
}))

vi.mock('../../shared/crypto/vault-protocol', () => ({
  openMemberVaultKey: openVaultKeyMock,
  openVaultDiscoveryKey: vi.fn(async () => new Uint8Array(32)),
}))
vi.mock('../../shared/crypto/entry-draft', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../shared/crypto/entry-draft')>(),
  defaultAgentVisibilityPolicy: vi.fn(() => ({ discoverable: true, fields: {} })),
  toMemberSecret: toMemberSecretMock,
}))
vi.mock('../../shared/crypto/entry-protocol', () => ({
  sealCanonicalEntry: vi.fn(async () => ({
    entryKey: {}, memberIndex: {}, memberSecret: {}, agentDiscovery: {},
  })),
  openMemberSecret: vi.fn(async () => ({ memberLabel: 'old' })),
}))
vi.mock('@palladin/crypto', async (importOriginal) => ({
  ...await importOriginal<typeof import('@palladin/crypto')>(),
  buildCanonicalGrantEnvelopeV3: grantEnvelopeMock,
  GRANT_DELIVERY_POLICY: { standard: 0, execOnly: 1, injectOnly: 2 },
  GRANT_DELIVERY_POLICY_NAME: { standard: 'standard', execOnly: 'execOnly', injectOnly: 'injectOnly' },
  listGrantableFields: vi.fn(() => [{ id: 'credential.username' }, { id: 'credential.password' }]),
  wipe: vi.fn(),
  projectAgentDiscovery: vi.fn(() => null),
}))


function credential(label: string): ParsedEntry {
  return { label, type: ENTRY_TYPE_CREDENTIAL, username: 'u', password: 'p' }
}

function creditCard(label: string): ParsedEntry {
  return {
    label, type: ENTRY_TYPE_CREDIT_CARD, cardholderName: 'A User',
    cardNumber: '4242424242424242', expiryMonth: '12', expiryYear: '2030',
  }
}

function makeWrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const invalidateSpy = vi.spyOn(client, 'invalidateQueries')
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children)
  return { wrapper, invalidateSpy }
}

describe('useImportEntries', () => {
  beforeEach(() => {
    importEntriesMock.mockClear()
    archiveEntryMock.mockReset()
    archiveEntryMock.mockResolvedValue(undefined)
    updateEntryMock.mockClear()
    grantEnvelopeMock.mockClear()
    fullGrantsMock.mockReset()
    fullGrantsMock.mockResolvedValue([])
    activeGrantsMock.mockReset()
    activeGrantsMock.mockResolvedValue({ items: [], nextCursor: null })
    challengesMock.mockClear()
    challengesMock.mockImplementation(async (_vaultId: string, count: number) =>
      Array.from({ length: count }, (_, index) => ({ entryId: `entry-${index}`, expiresAt: '2026-07-27T00:00:00Z' })))
    encryptedVaultMock.mockClear()
    toMemberSecretMock.mockClear()
    ensureWebsiteIconsMock.mockClear()
    openVaultKeyMock.mockClear()
    encryptedVaultMock.mockResolvedValue({
      id: 'vault-1', memberKeyGeneration: 1,
      currentKeyEpoch: { vaultKeyVersion: 1, vdkVersion: 1 },
      memberVaultKey: { wrappedVaultKey: { descriptor: { scope: { organizationId: 'org-1' } } } },
      discoveryKey: {},
    })
    useAuthStore.setState({ memberKeyVersion: 1, privateKey: new Uint8Array(32) })
  })

  it('chunks creates to 50 per request and sums the imported count', async () => {
    const { wrapper } = makeWrapper()
    const { result } = renderHook(() => useImportEntries(), { wrapper })

    const creates = Array.from({ length: 120 }, (_, i) => credential(`Entry ${i}`))
    result.current.mutate({
      vaultId: 'vault-1',
      format: 'generic-csv',
      creates,
      overwrites: [],
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(importEntriesMock).toHaveBeenCalledTimes(3)
    expect(importEntriesMock.mock.calls[0][1].entries).toHaveLength(50)
    expect(importEntriesMock.mock.calls[0][1].entries[0]).not.toHaveProperty('entryType')
    expect(importEntriesMock.mock.calls[2][1].entries).toHaveLength(20)
    expect(result.current.data).toEqual({ importedCount: 120, updatedCount: 0, archivedCount: 0, failed: [] })
  })

  it('persists an encrypted website reference only after the catalog returns a ready asset', async () => {
    const { wrapper } = makeWrapper()
    const { result } = renderHook(() => useImportEntries(), { wrapper })

    result.current.mutate({
      vaultId: 'vault-1',
      format: 'generic-csv',
      creates: [{ ...credential('GitHub'), url: 'https://github.com/login' }],
      overwrites: [],
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(toMemberSecretMock).toHaveBeenCalledWith(expect.objectContaining({
      iconReference: 'public-asset:11111111-1111-4111-8111-111111111111|1|https%3A%2F%2Fassets.palladin.io%2Fgithub.com.png',
    }))
    expect(ensureWebsiteIconsMock).toHaveBeenCalledWith(
      ['github.com'], expect.any(Function), expect.any(Function),
    )
  })

  it('omits the website reference when the catalog does not return a ready asset', async () => {
    ensureWebsiteIconsMock.mockResolvedValueOnce(new Map())
    const { wrapper } = makeWrapper()
    const { result } = renderHook(() => useImportEntries(), { wrapper })

    result.current.mutate({
      vaultId: 'vault-1',
      format: 'generic-csv',
      creates: [{ ...credential('Missing icon'), url: 'https://no-icon.example.com/login' }],
      overwrites: [],
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(toMemberSecretMock).toHaveBeenCalledWith(expect.objectContaining({
      iconReference: undefined,
    }))
  })

  it.each([
    ['android://YJzPrGM_qk1v@com.binance.dev/', 'binance.com'],
    ['android://certificate@com.disney.disneyplus/', 'disneyplus.com'],
  ])('persists and schedules the inferred website icon for Android credential %s', async (url, hostname) => {
    const { wrapper } = makeWrapper()
    const { result } = renderHook(() => useImportEntries(), { wrapper })

    result.current.mutate({
      vaultId: 'vault-1',
      format: 'google-password-manager',
      creates: [{ ...credential('Android app'), url }],
      overwrites: [],
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(toMemberSecretMock).toHaveBeenCalledWith(expect.objectContaining({
      iconReference: `public-asset:11111111-1111-4111-8111-111111111111|1|https%3A%2F%2Fassets.palladin.io%2F${hostname}.png`,
    }))
    expect(ensureWebsiteIconsMock).toHaveBeenCalledWith(
      [hostname], expect.any(Function), expect.any(Function),
    )
  })

  it('resolves all imported hostnames in one catalog phase while saving 50-entry chunks', async () => {
    const { wrapper } = makeWrapper()
    const { result } = renderHook(() => useImportEntries(), { wrapper })
    const creates = Array.from({ length: 539 }, (_, index) => ({
      ...credential(`Entry ${index}`), url: `https://app-${index}.example.com/login`,
    }))

    result.current.mutate({ vaultId: 'vault-1', format: 'generic-csv', creates, overwrites: [] })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(ensureWebsiteIconsMock).toHaveBeenCalledTimes(1)
    expect(ensureWebsiteIconsMock.mock.calls[0][0]).toHaveLength(539)
    expect(ensureWebsiteIconsMock.mock.calls[0][0]).toContain('app-538.example.com')
    expect(ensureWebsiteIconsMock.mock.calls[0][1]).toEqual(expect.any(Function))
    expect(ensureWebsiteIconsMock.mock.calls[0][2]).toEqual(expect.any(Function))
    expect(importEntriesMock).toHaveBeenCalledTimes(11)
  })

  it('reports icon preparation before encryption starts', async () => {
    ensureWebsiteIconsMock.mockImplementationOnce(async (
      hostnames: string[],
      onProgress?: (ready: number, total: number) => void,
    ) => {
      onProgress?.(1, hostnames.length)
      return new Map()
    })
    const onProgress = vi.fn()
    const { wrapper } = makeWrapper()
    const { result } = renderHook(() => useImportEntries(), { wrapper })

    result.current.mutate({
      vaultId: 'vault-1',
      format: 'generic-csv',
      creates: [
        { ...credential('GitHub'), url: 'https://github.com/login' },
        { ...credential('GitLab'), url: 'https://gitlab.com/login' },
      ],
      overwrites: [],
      onProgress,
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(onProgress).toHaveBeenCalledWith(0, 2, 'icons')
    expect(onProgress).toHaveBeenCalledWith(1, 2, 'icons')
    expect(onProgress).not.toHaveBeenCalledWith(2, 2, 'icons')
    expect(onProgress).toHaveBeenCalledWith(1, 2, 'encrypt')
  })

  it('does not open Vault key material while icon preparation is pending', async () => {
    let finishIcons!: (assets: Map<string, never>) => void
    ensureWebsiteIconsMock.mockImplementationOnce(() => new Promise((resolve) => {
      finishIcons = resolve
    }))
    const { wrapper } = makeWrapper()
    const { result } = renderHook(() => useImportEntries(), { wrapper })

    result.current.mutate({
      vaultId: 'vault-1',
      format: 'generic-csv',
      creates: [{ ...credential('GitHub'), url: 'https://github.com/login' }],
      overwrites: [],
    })

    await waitFor(() => expect(ensureWebsiteIconsMock).toHaveBeenCalled())
    expect(openVaultKeyMock).not.toHaveBeenCalled()
    useAuthStore.setState({ memberKeyVersion: 1, privateKey: undefined })
    finishIcons(new Map())

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.error).toBeInstanceOf(VaultLockedError)
    expect(openVaultKeyMock).not.toHaveBeenCalled()
  })

  it('stores imported description, color, and custom fields on created and overwritten entries', async () => {
    const imported = {
      ...credential('GitHub'), description: 'Work account', color: '#AABBCC',
      fields: [{ id: '22222222-2222-4222-8222-222222222222', label: 'Tenant', type: 'text', value: 'Acme' }],
    }
    const { wrapper } = makeWrapper()
    const { result } = renderHook(() => useImportEntries(), { wrapper })

    result.current.mutate({
      vaultId: 'vault-1',
      format: 'palladin-json',
      creates: [imported],
      overwrites: [{ entryId: 'old-1', entry: imported }],
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    const stored = expect.objectContaining({
      description: 'Work account',
      color: '#AABBCC',
      payload: expect.objectContaining({
        fields: [expect.objectContaining({ label: 'Tenant', type: 'text', value: 'Acme' })],
      }),
    })
    expect(toMemberSecretMock).toHaveBeenNthCalledWith(1, stored)
    expect(toMemberSecretMock).toHaveBeenNthCalledWith(2, stored)
  })

  it('sends overwrites as individual updates and invalidates list keys', async () => {
    activeGrantsMock.mockResolvedValue({
      items: [{
        id: 'grant-1', type: 'granular', entryId: 'old-1', agentId: 'agent-1',
        agentPublicKey: 'pk', recipientAgentKeyVersion: 2, methods: 'inject',
        expiresAt: null, queryLimit: null,
        entryScopes: [{ entryId: 'old-1', fieldIds: ['credential.username'],
          grantEnvelopeRevision: '1', grantKeyVersion: 1 }],
      }],
      nextCursor: null,
    })
    const { wrapper, invalidateSpy } = makeWrapper()
    const retryGeneration = useMemberSyncStore.getState().retryGeneration
    const { result } = renderHook(() => useImportEntries(), { wrapper })

    result.current.mutate({
      vaultId: 'vault-1',
      format: 'palladin-json',
      creates: [{ label: 'Token', type: ENTRY_TYPE_KEY, value: 'sk_1' }],
      overwrites: [{ entryId: 'old-1', entry: credential('GitHub') }],
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(updateEntryMock).toHaveBeenCalledTimes(1)
    expect(updateEntryMock.mock.calls[0][0]).toBe('vault-1')
    expect(updateEntryMock.mock.calls[0][2].deliveryPolicy).toBe('injectOnly')
    expect(grantEnvelopeMock).toHaveBeenCalledWith(expect.objectContaining({ deliveryPolicy: 2 }))
    expect(sealCanonicalEntry).toHaveBeenCalledWith(expect.objectContaining({ entryKeyRevision: '1' }),
      expect.anything(), expect.anything(), expect.anything(), 2)
    expect(result.current.data).toEqual({ importedCount: 1, updatedCount: 1, archivedCount: 0, failed: [] })

    const keys = invalidateSpy.mock.calls.map((c) => c[0]?.queryKey)
    expect(keys).toContainEqual(VAULTS_QUERY_KEY)
    expect(keys).toContainEqual(entriesQueryKey('vault-1'))
    expect(useMemberSyncStore.getState().retryGeneration).toBe(retryGeneration + 1)
  })

  it('keeps a hidden Entry hidden when another source overwrites it', async () => {
    vi.mocked(openMemberSecret).mockResolvedValueOnce({ entryType: 'credential', discoverable: false } as never)
    const { wrapper } = makeWrapper()
    const { result } = renderHook(() => useImportEntries(), { wrapper })

    result.current.mutate({
      vaultId: 'vault-1', format: 'generic-csv', creates: [credential('New')],
      overwrites: [{ entryId: 'old-1', entry: credential('GitHub') }],
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    const policyOf = (label: string) => toMemberSecretMock.mock.calls
      .map(([input]) => input as unknown as { label: string; policy: { discoverable: boolean } })
      .find((input) => input.label === label)?.policy.discoverable
    expect(policyOf('GitHub')).toBe(false)
    expect(policyOf('New')).toBe(true)
  })

  it.each(['all', 'selected', undefined])('overwrites refresh the current owner selection: %s', async (mode) => {
    activeGrantsMock.mockResolvedValue({
      items: [{
        id: 'grant-1', type: 'granular', entryId: 'old-1', agentId: 'agent-1',
        agentPublicKey: 'pk', recipientAgentKeyVersion: 2, methods: 'inject',
        expiresAt: null, queryLimit: null,
        entryScopes: [{ entryId: 'old-1', fieldIds: ['credential.password'], fieldSelectionMode: mode,
          selectedFieldIds: mode === 'selected' ? ['credential.username', 'credential.totp'] : [],
          grantEnvelopeRevision: '1', grantKeyVersion: 1 }],
      }],
      nextCursor: null,
    })
    const { wrapper, invalidateSpy } = makeWrapper()
    const retryGeneration = useMemberSyncStore.getState().retryGeneration
    const { result } = renderHook(() => useImportEntries(), { wrapper })

    result.current.mutate({
      vaultId: 'vault-1',
      format: 'palladin-json',
      creates: [{ label: 'Token', type: ENTRY_TYPE_KEY, value: 'sk_1' }],
      overwrites: [{ entryId: 'old-1', entry: credential('GitHub') }],
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(updateEntryMock).toHaveBeenCalledTimes(1)
    expect(updateEntryMock.mock.calls[0][0]).toBe('vault-1')
    expect(updateEntryMock.mock.calls[0][2].deliveryPolicy).toBe('injectOnly')
    expect(grantEnvelopeMock).toHaveBeenCalledWith(expect.objectContaining({ deliveryPolicy: 2,
      approvedFieldIds: mode === 'all' ? ['credential.username', 'credential.password'] : mode === 'selected' ? ['credential.username'] : ['credential.password'],
    }))
    expect(result.current.data).toEqual({ importedCount: 1, updatedCount: 1, archivedCount: 0, failed: [] })

    const keys = invalidateSpy.mock.calls.map((c) => c[0]?.queryKey)
    expect(keys).toContainEqual(VAULTS_QUERY_KEY)
    expect(keys).toContainEqual(entriesQueryKey('vault-1'))
    expect(useMemberSyncStore.getState().retryGeneration).toBe(retryGeneration + 1)
  })

  it('reports a rejected entry as failed instead of dropping the batch', async () => {
    // The chunk is atomic on the server — bisection retries down to the single
    // offender and reports it with the reason, so no other entry is lost.
    importEntriesMock.mockRejectedValueOnce(new Error('label: too long'))
    const { wrapper } = makeWrapper()
    const { result } = renderHook(() => useImportEntries(), { wrapper })

    result.current.mutate({
      vaultId: 'vault-1',
      format: 'generic-csv',
      creates: [credential('GitHub')],
      overwrites: [],
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data?.importedCount).toBe(0)
    expect(result.current.data?.failed).toEqual([
      { label: 'GitHub', reason: 'label: too long' },
    ])
  })

  it('bisects a failed chunk so valid entries still import', async () => {
    // 2-item chunk: whole chunk 400s, then each half retries — one succeeds,
    // the other is reported as failed.
    importEntriesMock.mockRejectedValueOnce(new Error('bad item'))
    importEntriesMock.mockResolvedValueOnce({ importedCount: 1, entryIds: ['e1'] })
    importEntriesMock.mockRejectedValueOnce(new Error('bad item'))
    const { wrapper } = makeWrapper()
    const { result } = renderHook(() => useImportEntries(), { wrapper })

    result.current.mutate({
      vaultId: 'vault-1',
      format: 'generic-csv',
      creates: [credential('GitHub'), credential('GitLab')],
      overwrites: [],
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data?.importedCount).toBe(1)
    expect(result.current.data?.failed).toEqual([
      { label: 'GitLab', reason: 'bad item' },
    ])
  })

  it('does not enumerate or fan out active FULL grants during import', async () => {
    fullGrantsMock.mockResolvedValue([
      { grantId: 'g1', agentId: 'a1', agentPublicKey: 'pk1', recipientAgentKeyVersion: 1, methods: 'exec' },
      { grantId: 'g2', agentId: 'a2', agentPublicKey: 'pk2', recipientAgentKeyVersion: 1, methods: 'inject' },
    ])
    const { wrapper } = makeWrapper()
    const { result } = renderHook(() => useImportEntries(), { wrapper })

    result.current.mutate({
      vaultId: 'vault-1',
      format: 'generic-csv',
      creates: [credential('GitHub'), credential('GitLab')],
      overwrites: [],
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(fullGrantsMock).not.toHaveBeenCalled()
    expect(grantEnvelopeMock).not.toHaveBeenCalled()
    expect(importEntriesMock.mock.calls[0][1].entries[0]).not.toHaveProperty('grantEnvelopes')
    expect(importEntriesMock.mock.calls[0][1].entries[0].deliveryPolicy).toBe('standard')
  })

  it('imports a card as inject-only without per-grant material', async () => {
    fullGrantsMock.mockResolvedValue([
      { grantId: 'g1', agentId: 'a1', agentPublicKey: 'pk1', recipientAgentKeyVersion: 1, methods: 'inject' },
    ])
    const { wrapper } = makeWrapper()
    const { result } = renderHook(() => useImportEntries(), { wrapper })

    result.current.mutate({
      vaultId: 'vault-1', format: 'palladin-json', creates: [creditCard('Travel card')], overwrites: [],
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(grantEnvelopeMock).not.toHaveBeenCalled()
    expect(importEntriesMock.mock.calls[0][1].entries[0].deliveryPolicy).toBe('injectOnly')
    expect(importEntriesMock).toHaveBeenCalledTimes(1)
  })

  it('sends nothing when an imported card would overwrite an Entry with an active grant', async () => {
    vi.mocked(getCanonicalEntry).mockResolvedValueOnce({ ...await getCanonicalEntry('vault-1', 'old-1'), deliveryPolicy: 'standard' })
    activeGrantsMock.mockResolvedValue({ items: [{
      id: 'grant-1', type: 'granular', entryId: 'old-1', agentId: 'agent-1', agentPublicKey: 'pk', recipientAgentKeyVersion: 2,
      methods: 'get', expiresAt: null, queryLimit: null,
      entryScopes: [{ entryId: 'old-1', fieldIds: ['credential.password'], grantEnvelopeRevision: '1', grantKeyVersion: 1 }],
    }], nextCursor: null })
    // The core lists no grantable field for a card, so its grant cannot be refreshed.
    vi.mocked(listGrantableFields).mockReturnValueOnce([])
    const { wrapper } = makeWrapper()
    const { result } = renderHook(() => useImportEntries(), { wrapper })

    result.current.mutate({
      vaultId: 'vault-1', format: 'palladin-json', creates: [], overwrites: [{ entryId: 'old-1', entry: creditCard('Travel card') }],
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toMatchObject({ updatedCount: 0, failed: [{ label: 'Travel card' }] })
    expect(updateEntryMock).not.toHaveBeenCalled()
  })

  it('makes an Entry overwritten by an imported card inject-only', async () => {
    vi.mocked(getCanonicalEntry).mockResolvedValueOnce({ ...await getCanonicalEntry('vault-1', 'old-1'), deliveryPolicy: 'standard' })
    const { wrapper } = makeWrapper()
    const { result } = renderHook(() => useImportEntries(), { wrapper })

    result.current.mutate({
      vaultId: 'vault-1', format: 'palladin-json', creates: [], overwrites: [{ entryId: 'old-1', entry: creditCard('Travel card') }],
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(updateEntryMock.mock.calls[0][2].deliveryPolicy).toBe('injectOnly')
  })

  it('attributes Vault key preparation failures without exposing entry contents', async () => {
    encryptedVaultMock.mockRejectedValueOnce(new Error('unavailable'))
    const { wrapper } = makeWrapper()
    const { result } = renderHook(() => useImportEntries(), { wrapper })

    result.current.mutate({
      vaultId: 'vault-1', format: 'generic-csv',
      creates: [credential('GitHub')], overwrites: [],
    })

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.error).toMatchObject({ step: 'loadVault' })
    expect(result.current.error?.message).not.toContain('GitHub')
  })

  it('attributes secure Entry identifier reservation failures', async () => {
    challengesMock.mockRejectedValueOnce(new Error('unavailable'))
    const { wrapper } = makeWrapper()
    const { result } = renderHook(() => useImportEntries(), { wrapper })

    result.current.mutate({
      vaultId: 'vault-1', format: 'generic-csv',
      creates: [credential('GitHub')], overwrites: [],
    })

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.error).toMatchObject({ step: 'challenge' })
  })

  it('archives created Entries that the source marked archived', async () => {
    const { wrapper } = makeWrapper()
    const { result } = renderHook(() => useImportEntries(), { wrapper })

    result.current.mutate({
      vaultId: 'vault-1',
      format: 'palladin-json',
      creates: [credential('Active'), { ...credential('Archived'), archived: true }],
      overwrites: [],
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(archiveEntryMock).toHaveBeenCalledTimes(1)
    expect(archiveEntryMock).toHaveBeenCalledWith('vault-1', 'entry-1', expect.objectContaining({
      baseRevision: '1', memberSecret: {}, memberIndex: {},
    }))
    expect(archiveEntryMock.mock.calls[0][2]).not.toHaveProperty('agentDiscovery')
    expect(sealCanonicalEntry).toHaveBeenCalledWith(expect.objectContaining({ entryKeyRevision: '1' }),
      expect.anything(), expect.anything(), expect.anything(), 3)
    expect(result.current.data).toEqual({ importedCount: 2, updatedCount: 0, archivedCount: 1, failed: [] })
  })

  it('reports an archived Entry whose Archive transition fails', async () => {
    archiveEntryMock.mockRejectedValueOnce(new Error('conflict'))
    const { wrapper } = makeWrapper()
    const { result } = renderHook(() => useImportEntries(), { wrapper })

    result.current.mutate({
      vaultId: 'vault-1',
      format: 'palladin-json',
      creates: [{ ...credential('Archived'), archived: true }],
      overwrites: [],
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toEqual({
      importedCount: 1, updatedCount: 0, archivedCount: 0,
      failed: [{ label: 'Archived', reason: 'conflict' }],
    })
  })

  it('confirms source-catalog icons only for Entries without a hostname icon', async () => {
    const sourceIcon = (id: string) => `public-asset:${id}|3|${encodeURIComponent('https://assets.source.example/i.png')}`
    const confirmedId = '00000000-0000-4000-8000-000000000001'
    assetsByIdsMock.mockResolvedValueOnce([{
      id: confirmedId, type: 'websiteIcon', name: 'legacy', revision: 4, url: 'https://assets.palladin.io/legacy.png',
    }])
    const { wrapper } = makeWrapper()
    const { result } = renderHook(() => useImportEntries(), { wrapper })

    result.current.mutate({
      vaultId: 'vault-1',
      format: 'palladin-json',
      creates: [
        { ...credential('GitHub'), url: 'https://github.com', icon: sourceIcon('00000000-0000-4000-8000-000000000009') },
        { ...credential('No URL'), icon: sourceIcon(confirmedId) },
      ],
      overwrites: [],
    })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(assetsByIdsMock).toHaveBeenCalledWith([confirmedId])
    expect(toMemberSecretMock.mock.calls.map(([input]) => (input as { iconReference?: string }).iconReference)).toEqual([
      expect.stringMatching(/^public-asset:11111111-1111-4111-8111-111111111111\|1\|/),
      `public-asset:${confirmedId}|4|${encodeURIComponent('https://assets.palladin.io/legacy.png')}`,
    ])
  })

  describe('Script refs', () => {
    const VAULT_ID = '00000000-0000-4000-8000-0000000000aa'
    const keyEntry: ParsedEntry = {
      label: 'Deploy key', type: ENTRY_TYPE_KEY, value: 'k-secret', sourceId: 'src-key',
      fields: [{ id: '00000000-0000-4000-8000-0000000000f1', label: 'Region', type: 'text', value: 'eu' }],
      sourceFieldIds: new Map([['src-region', '00000000-0000-4000-8000-0000000000f1']]),
    }
    const script = (label: string, refs: ParsedEntry['refs']): ParsedEntry => ({
      label, type: ENTRY_TYPE_SCRIPT, value: 'echo "$TOKEN"\n', interpreter: 'bash', sourceId: `src-${label}`, refs,
    })
    const scriptPayloads = () => toMemberSecretMock.mock.calls
      .map(([input]) => input as unknown as { label: string; payload: { type: number; refs?: { entryId: string; field: string; vaultId?: string }[] } })
      .filter((input) => input.payload.type === ENTRY_TYPE_SCRIPT)

    beforeEach(async () => {
      const actual = await vi.importActual<typeof import('../../shared/crypto/entry-draft')>('../../shared/crypto/entry-draft')
      vi.mocked(entryDraft.defaultAgentVisibilityPolicy).mockImplementation(actual.defaultAgentVisibilityPolicy)
      toMemberSecretMock.mockImplementation(actual.toMemberSecret as unknown as typeof toMemberSecretMock)
      let next = 0
      challengesMock.mockImplementation(async (_vaultId: string, count: number) => Array.from({ length: count }, () => ({
        entryId: `00000000-0000-4000-8000-${String(++next).padStart(12, '0')}`, expiresAt: '2026-07-27T00:00:00Z',
      })))
      encryptedVaultMock.mockResolvedValue({
        id: VAULT_ID, memberKeyGeneration: 1,
        currentKeyEpoch: { vaultKeyVersion: 1, vdkVersion: 1 },
        memberVaultKey: { wrappedVaultKey: { descriptor: { scope: { organizationId: 'org-1' } } } },
        discoveryKey: {},
      })
    })

    it('writes the Script after its referenced Key and rewrites refs onto the new Entry ids', async () => {
      const { wrapper } = makeWrapper()
      const { result } = renderHook(() => useImportEntries(), { wrapper })

      result.current.mutate({
        vaultId: VAULT_ID, format: 'palladin-json', overwrites: [],
        creates: [
          script('Deploy', [
            { env: 'TOKEN', vaultId: 'source-vault', entryId: 'src-key', field: 'value' },
            { env: 'REGION', entryId: 'src-key', field: 'src-region' },
          ]),
          credential('GitHub'),
          keyEntry,
        ],
      })

      await waitFor(() => expect(result.current.isSuccess).toBe(true))
      expect(result.current.data).toEqual({ importedCount: 3, updatedCount: 0, archivedCount: 0, failed: [] })
      expect(importEntriesMock).toHaveBeenCalledTimes(2)
      const [firstBatch, scriptBatch] = importEntriesMock.mock.calls.map(([, body]) =>
        body.entries as { entryId: string; deliveryPolicy: string }[])
      expect(firstBatch.map((item) => item.deliveryPolicy)).toEqual(['standard', 'standard'])
      expect(scriptBatch).toEqual([expect.objectContaining({ deliveryPolicy: 'execOnly' })])
      const newKeyId = firstBatch[1].entryId
      expect(scriptPayloads().at(-1)!.payload.refs).toEqual([
        { env: 'TOKEN', vaultId: VAULT_ID, entryId: newKeyId, field: 'value' },
        { env: 'REGION', vaultId: VAULT_ID, entryId: newKeyId, field: 'custom:00000000-0000-4000-8000-0000000000f1' },
      ])
    })

    it('lists a Script whose referenced Entry was not imported as a failure instead of writing it', async () => {
      const { wrapper } = makeWrapper()
      const { result } = renderHook(() => useImportEntries(), { wrapper })

      result.current.mutate({
        vaultId: VAULT_ID, format: 'palladin-json', overwrites: [],
        creates: [
          keyEntry,
          script('Orphan', [{ env: 'TOKEN', entryId: 'src-missing', field: 'value' }]),
          script('Unknown field', [{ env: 'TOKEN', entryId: 'src-key', field: 'src-dropped' }]),
        ],
      })

      await waitFor(() => expect(result.current.isSuccess).toBe(true))
      expect(importEntriesMock).toHaveBeenCalledTimes(1)
      expect(result.current.data).toEqual({
        importedCount: 1, updatedCount: 0, archivedCount: 0,
        failed: [
          { label: 'Orphan', reason: 'scriptReferenceMissing', reasonKey: 'scriptReferenceMissing' },
          { label: 'Unknown field', reason: 'scriptReferenceMissing', reasonKey: 'scriptReferenceMissing' },
        ],
      })
    })

    it('does not resolve a ref to an Entry the server rejected', async () => {
      importEntriesMock.mockRejectedValueOnce(new Error('rejected'))
      const { wrapper } = makeWrapper()
      const { result } = renderHook(() => useImportEntries(), { wrapper })

      result.current.mutate({
        vaultId: VAULT_ID, format: 'palladin-json', overwrites: [],
        creates: [keyEntry, script('Deploy', [{ env: 'TOKEN', entryId: 'src-key', field: 'value' }])],
      })

      await waitFor(() => expect(result.current.isSuccess).toBe(true))
      expect(result.current.data?.failed).toEqual([
        { label: 'Deploy key', reason: 'rejected' },
        { label: 'Deploy', reason: 'scriptReferenceMissing', reasonKey: 'scriptReferenceMissing' },
      ])
    })

    it('refuses to overwrite a non-Script Entry with a Script', async () => {
      const { wrapper } = makeWrapper()
      const { result } = renderHook(() => useImportEntries(), { wrapper })

      result.current.mutate({
        vaultId: VAULT_ID, format: 'palladin-json', creates: [],
        overwrites: [{ entryId: 'old-1', entry: script('Deploy', []) }],
      })

      await waitFor(() => expect(result.current.isSuccess).toBe(true))
      expect(updateEntryMock).not.toHaveBeenCalled()
      expect(result.current.data?.failed).toEqual([
        { label: 'Deploy', reason: 'typeMismatch', reasonKey: 'typeMismatch' },
      ])
    })
  })
})
