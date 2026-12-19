import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore } from '../auth'
import { ENTRY_TYPE_CREDIT_CARD, ENTRY_TYPE_KEY, ENTRY_TYPE_SCRIPT } from './types'
import { ActiveGrantRefreshRequiredError, useUpdateCanonicalEntry } from './use-update-canonical-entry'
import { mcpMemberSecret } from '../../test/mcp-fixture'
import { generateMcpKeys } from '@palladin/crypto'

const mocks = vi.hoisted(() => ({
  loadSigning: vi.fn(async () => ({ vault: { currentKeyEpoch: { manifestSigningKeyVersion: 2 } }, signing: { publication: { signatureSuiteId: 'palladin-ed25519-mldsa65-v1', keyVersion: 2 }, privateKey: await (await import('../../test/test-keys')).signingKeyHandle() } })),
  getGrants: vi.fn(), getVault: vi.fn(),
  openVaultKey: vi.fn(async () => (await import('../../test/test-keys')).freshVaultKey()),
  openDiscoveryKey: vi.fn(async () => new Uint8Array(32).fill(2)),
  createMaterial: vi.fn(async () => ({ entryKey: {}, memberIndex: {}, memberSecret: {}, agentDiscovery: null })),
  toSecret: vi.fn(({ type }: { type: number }) => ({
    entryType: type === ENTRY_TYPE_SCRIPT ? 'script' : type === ENTRY_TYPE_CREDIT_CARD ? 'creditCard' : 'key',
    content: { customFields: [] }, agentFieldAccess: { value: 'onGrantValue' },
  })),
  produce: vi.fn(async () => ({ grantId: 'grant', entryId: 'entry' })),
  produceV5: vi.fn(async () => ({ grantId: 'grant', entryId: 'entry', v5: true })),
  buildScriptPackage: vi.fn(async () => ({ grantId: 'script-grant', packageRevision: '10' })),
  resealMcp: vi.fn(async (): Promise<object[]> => []),
  update: vi.fn(async () => ({ currentRevision: '2' })), wipe: vi.fn(), raiseFloor: vi.fn(),
}))
vi.mock('./sync/entry-revision-floor', () => ({ raiseEntryRevisionFloor: mocks.raiseFloor }))
vi.mock('../grants', () => ({
  GRANT_STATUS_ACTIVE: 'active',
  GRANT_TYPE_FULL: 'full',
  GRANT_TYPE_GRANULAR: 'granular',
  GRANT_TYPE_SCRIPT_EXECUTION: 'scriptExecution',
  getOrgGrants: mocks.getGrants,
}))
vi.mock('./sync/member-sync-api', () => ({ getEncryptedVault: mocks.getVault }))
vi.mock('../../shared/crypto/key-lifetime', async (importOriginal) => {
  const { releaseKey } = await importOriginal<typeof import('../../shared/crypto/key-lifetime')>()
  return { releaseKey: (key: Parameters<typeof releaseKey>[0]) => { mocks.wipe(key); releaseKey(key) } }
})
vi.mock('../../shared/crypto/vault-protocol', () => ({
  openMemberVaultKey: mocks.openVaultKey, openVaultDiscoveryKey: mocks.openDiscoveryKey,
}))
vi.mock('../../shared/crypto/entry-protocol', () => ({ sealCanonicalEntry: mocks.createMaterial }))
vi.mock('../../shared/crypto/entry-draft', () => ({ toMemberSecret: mocks.toSecret }))
vi.mock('@palladin/crypto', async (importOriginal) => ({
  ...await importOriginal<typeof import('@palladin/crypto')>(),
  buildCanonicalGrantEnvelopeV3: mocks.produce,
  buildCanonicalGrantEnvelopeV5: mocks.produceV5,
  GRANT_DELIVERY_POLICY: { standard: 0, execOnly: 1, injectOnly: 2 },
  listGrantableFields: vi.fn(() => [
    { id: 'value', label: 'value', access: 'onGrantValue' },
    { id: 'custom:new', label: 'New field', access: 'onGrantValue' },
  ]),
  wipe: mocks.wipe,
  grantPayloadPolicyFieldId: vi.fn((_type: string, fieldId: string) => fieldId),
  projectAgentDiscovery: vi.fn(() => null),
}))
vi.mock('./api/vault-api', () => ({ updateCanonicalEntry: mocks.update }))
vi.mock('./signing-key-migration/vault-signing-key-migration', () => ({ loadOwnedVaultSigningKey: mocks.loadSigning }))
vi.mock('./mcp/mcp-grant-material', () => ({ resealMcpGrantsOfEntry: mocks.resealMcp, McpGrantPermissionError: class extends Error {}, McpEntryChangedError: class extends Error {}, McpRecipientChangedError: class extends Error {}, ownVaultKeyVersion: () => 1 }))
vi.mock('./script-execution-package', () => ({
  buildCompleteScriptExecutionPackage: mocks.buildScriptPackage,
}))

function wrapper({ children }: { children: ReactNode }) {
  return createElement(QueryClientProvider, { client: new QueryClient({ defaultOptions: {
    queries: { retry: false }, mutations: { retry: false },
  } }) }, children)
}

const input = {
  detail: { organizationId: 'org', vaultId: 'vault', id: 'entry', currentRevision: '1',
    memberIndexRevision: '1', agentDiscoveryRevisionHighWatermark: '0', currentKeyVersion: 1,
    deliveryPolicy: 'execOnly', entryKey: { descriptor: { resourceRevision: '1' } } },
  previous: { schemaVersion: 1 as const, memberLabel: 'Old', agentLabel: 'Agent', entryType: ENTRY_TYPE_KEY,
    content: { type: ENTRY_TYPE_KEY, value: 'secret' }, agentVisibilityPolicy: { discoverable: true, fields: {} } },
  draft: { memberLabel: 'New', agentLabel: 'Agent', color: '#EB4747', entryType: ENTRY_TYPE_KEY,
    content: { type: ENTRY_TYPE_KEY, value: 'secret' }, policy: { discoverable: true, fields: {} } },
}

describe('useUpdateCanonicalEntry', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAuthStore.setState({ memberKeyVersion: 1, privateKey: new Uint8Array(32).fill(3), cryptoSessionGeneration: 1 })
    mocks.getGrants.mockResolvedValue({ items: [], nextCursor: null })
    mocks.getVault.mockResolvedValue({ memberVaultKey: {}, memberKeyGeneration: 3,
      currentKeyEpoch: { vaultKeyVersion: 1, vdkVersion: 1, manifestSigningKeyVersion: 2 }, discoveryKey: {} })
  })

  it('atomically refreshes each active covering grant against the new Entry revision', async () => {
    mocks.getGrants.mockResolvedValue({ items: [{
      id: 'grant', type: 'granular', entryId: 'entry', agentId: 'agent', agentPublicKey: 'PK', recipientAgentKeyVersion: 4,
      methods: 'exec, inject', expiresAt: null, queryLimit: 8, queryCount: 3,
      entryScopes: [{ entryId: 'entry', fieldIds: ['value'], selectedFieldIds: [], grantEnvelopeRevision: '9',
        entryRevision: '1', grantKeyVersion: 5 }],
    }], nextCursor: null })
    const { result } = renderHook(() => useUpdateCanonicalEntry('vault', 'entry'), { wrapper })
    result.current.mutate(input as never)
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(mocks.produce).toHaveBeenCalledWith(expect.objectContaining({
      approvedFieldIds: ['value'], entryRevision: '2', grantEnvelopeRevision: '10',
      grantKeyVersion: 6, memberKeyGeneration: 3, recipientKeyVersion: 4,
      approvedMethods: 6, deliveryPolicy: 1, remainingUses: 5,
    }))
    expect(mocks.update.mock.calls[0][2].deliveryPolicy).toBe('execOnly')
    expect(mocks.update.mock.calls[0][2].grantEnvelopes).toEqual([{ grantId: 'grant', entryId: 'entry' }])
  })

  it('saves a Key together with new packages for the MCP servers that use it, or not at all', async () => {
    mocks.resealMcp.mockResolvedValueOnce([{ package: { packageRevision: '5' }, memberScope: {} }])
    const { result } = renderHook(() => useUpdateCanonicalEntry('vault', 'entry'), { wrapper })
    result.current.mutate(input as never)
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(mocks.resealMcp).toHaveBeenCalledWith(expect.objectContaining({ vaultId: 'vault' }), expect.anything(),
      expect.objectContaining({ entryId: 'entry', revision: '2' }), undefined)
    expect(mocks.update.mock.calls[0][2].mcpGrantPackages).toEqual([{ package: { packageRevision: '5' }, memberScope: {} }])
    mocks.update.mockClear()
    mocks.resealMcp.mockRejectedValueOnce(new Error('one package failed'))
    result.current.mutate(input as never)
    await waitFor(() => expect(result.current.error).toBeInstanceOf(ActiveGrantRefreshRequiredError))
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('includes subsequently added fields for an all-fields grant', async () => {
    mocks.getGrants.mockResolvedValue({ items: [{
      id: 'grant', vaultId: 'vault', type: 'granular', entryId: 'entry', agentId: 'agent', agentPublicKey: 'PK', recipientAgentKeyVersion: 4,
      methods: 'exec, inject', expiresAt: null, queryLimit: 8, queryCount: 3,
      entryScopes: [{ entryId: 'entry', fieldIds: ['value'], fieldSelectionMode: 'all', selectedFieldIds: [], grantEnvelopeRevision: '9',
        entryRevision: '1', grantKeyVersion: 5 }],
    }], nextCursor: null })
    const { result } = renderHook(() => useUpdateCanonicalEntry('vault', 'entry'), { wrapper })
    result.current.mutate(input as never)
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(mocks.produce).toHaveBeenCalledWith(expect.objectContaining({
      approvedFieldIds: ['value', 'custom:new'], entryRevision: '2', grantEnvelopeRevision: '10',
      grantKeyVersion: 6, memberKeyGeneration: 3, recipientKeyVersion: 4,
      approvedMethods: 6, deliveryPolicy: 1, remainingUses: 5,
    }))
    expect(mocks.update.mock.calls[0][2].deliveryPolicy).toBe('execOnly')
    expect(mocks.update.mock.calls[0][2].grantEnvelopes).toEqual([{ grantId: 'grant', entryId: 'entry' }])
  })

  it('refreshes a Hermes and Playwright grant as GrantPayload v5 with all fields and its exact mask', async () => {
    mocks.getGrants.mockResolvedValue({ items: [{
      id: 'grant', vaultId: 'vault', type: 'granular', entryId: 'entry', agentId: 'agent', agentPublicKey: 'PK', recipientAgentKeyVersion: 4,
      methods: 'Inject, Hermes, Playwright', expiresAt: null, queryLimit: null, queryCount: 0,
      entryScopes: [{ entryId: 'entry', fieldIds: ['value'], fieldSelectionMode: 'all', selectedFieldIds: [], grantEnvelopeRevision: '9',
        entryRevision: '1', grantKeyVersion: 5 }],
    }], nextCursor: null })
    const { result } = renderHook(() => useUpdateCanonicalEntry('vault', 'entry'), { wrapper })
    result.current.mutate(input as never)
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(mocks.produce).not.toHaveBeenCalled()
    expect(mocks.produceV5).toHaveBeenCalledWith(expect.objectContaining({
      approvedFieldIds: ['value', 'custom:new'], approvedMethods: 52,
    }))
  })

  it('requires revoking a legacy active granular grant before editing a credit card', async () => {
    mocks.getGrants.mockResolvedValue({ items: [{
      id: 'legacy-card-grant', type: 'granular', entryId: 'entry', agentId: 'agent',
      entryScopes: [{ entryId: 'entry', fieldIds: ['creditCard.cardNumber'] }],
      scriptScopes: [], methods: 'inject',
    }], nextCursor: null })
    const cardInput = {
      ...input,
      draft: {
        ...input.draft,
        entryType: ENTRY_TYPE_CREDIT_CARD,
        content: { type: ENTRY_TYPE_CREDIT_CARD, cardholderName: 'Ada', cardNumber: '4242424242424242' },
      },
    }
    const { result } = renderHook(() => useUpdateCanonicalEntry('vault', 'entry'), { wrapper })
    result.current.mutate(cardInput as never)

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.error).toBeInstanceOf(ActiveGrantRefreshRequiredError)
    expect(mocks.createMaterial).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('preserves an existing grant mask when an Entry changes to Script', async () => {
    mocks.getGrants.mockResolvedValue({ items: [{
      id: 'grant', type: 'granular', entryId: 'entry', agentId: 'agent', agentPublicKey: 'PK', recipientAgentKeyVersion: 4,
      methods: 'exec, inject', expiresAt: null, queryLimit: null,
      entryScopes: [{ entryId: 'entry', fieldIds: ['value'], selectedFieldIds: [], grantEnvelopeRevision: '9',
        entryRevision: '1', grantKeyVersion: 5 }],
    }], nextCursor: null })
    const scriptInput = {
      ...input,
      draft: {
        ...input.draft,
        entryType: ENTRY_TYPE_SCRIPT,
        content: { type: ENTRY_TYPE_SCRIPT, script: 'echo ok', refs: [] },
      },
    }
    const { result } = renderHook(() => useUpdateCanonicalEntry('vault', 'entry'), { wrapper })
    result.current.mutate(scriptInput as never)

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(mocks.produce).toHaveBeenCalledWith(expect.objectContaining({ approvedMethods: 6 }))
    expect(mocks.update).toHaveBeenCalledTimes(1)
  })

  it('refreshes an affected Script package under the same grant id and the next package revision', async () => {
    mocks.getGrants.mockResolvedValue({ items: [{
      id: 'script-grant', type: 'scriptExecution', agentId: 'agent', agentAccessEpoch: 7,
      agentPublicKey: 'PK', recipientAgentKeyVersion: 4, scriptPackageRevision: '9',
      entryScopes: [], methods: 'exec',
      scriptScopes: [{ entryId: 'entry', entryRevision: '1', isScript: true }],
    }], nextCursor: null })
    const scriptInput = {
      ...input,
      previous: { ...input.previous, entryType: ENTRY_TYPE_SCRIPT },
      draft: {
        ...input.draft,
        entryType: ENTRY_TYPE_SCRIPT,
        content: { type: ENTRY_TYPE_SCRIPT, script: 'echo ok', refs: [] },
      },
    }
    const { result } = renderHook(() => useUpdateCanonicalEntry('vault', 'entry'), { wrapper })
    result.current.mutate(scriptInput as never)

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(mocks.buildScriptPackage).toHaveBeenCalledWith(expect.objectContaining({
      grantId: 'script-grant',
      scriptEntryId: 'entry',
      packageRevision: '10',
      agentAccessEpoch: 7,
      recipientAgentKeyVersion: 4,
      overrides: expect.any(Map),
    }))
    const packageInput = mocks.buildScriptPackage.mock.calls[0][0]
    expect(packageInput.overrides.get('entry')).toMatchObject({ revision: '2' })
    expect(mocks.update.mock.calls[0][2].scriptGrantPackages).toEqual([
      { grantId: 'script-grant', packageRevision: '10' },
    ])
  })

  it('reloads Script package revisions that a signing-key migration just refreshed', async () => {
    const scriptGrant = (scriptPackageRevision: string) => ({
      id: 'script-grant', type: 'scriptExecution', agentId: 'agent', agentAccessEpoch: 7,
      agentPublicKey: 'PK', recipientAgentKeyVersion: 4, scriptPackageRevision,
      entryScopes: [], methods: 'exec',
      scriptScopes: [{ entryId: 'entry', entryRevision: '1', isScript: true }],
    })
    mocks.getGrants
      .mockResolvedValueOnce({ items: [scriptGrant('9')], nextCursor: null })
      .mockResolvedValueOnce({ items: [scriptGrant('10')], nextCursor: null })
    mocks.getVault.mockResolvedValue({ memberVaultKey: {}, memberKeyGeneration: 3,
      currentKeyEpoch: { vaultKeyVersion: 1, vdkVersion: 1, manifestSigningKeyVersion: 1 }, discoveryKey: {} })
    const scriptInput = {
      ...input,
      previous: { ...input.previous, entryType: ENTRY_TYPE_SCRIPT },
      draft: { ...input.draft, entryType: ENTRY_TYPE_SCRIPT, content: { type: ENTRY_TYPE_SCRIPT, script: 'echo ok', refs: [] } },
    }
    const { result } = renderHook(() => useUpdateCanonicalEntry('vault', 'entry'), { wrapper })
    result.current.mutate(scriptInput as never)

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(mocks.getGrants).toHaveBeenCalledTimes(2)
    expect(mocks.buildScriptPackage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ packageRevision: '11' }))
  })

  it('submits canonical ciphertext without grant material when no coverage exists and wipes keys', async () => {
    const { result } = renderHook(() => useUpdateCanonicalEntry('vault', 'entry'), { wrapper })
    result.current.mutate(input as never)
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(mocks.update.mock.calls[0][2]).not.toHaveProperty('draft')
    expect(mocks.createMaterial).toHaveBeenCalledWith(expect.objectContaining({
      revision: '2', entryKeyRevision: '1', entryKeyVersion: 2, memberIndexRevision: '2',
    }), expect.anything(), expect.anything(), expect.anything(), 2)
    expect(mocks.toSecret).toHaveBeenCalledWith(expect.objectContaining({ color: '#EB4747' }))
    expect(mocks.produce).not.toHaveBeenCalled()
    expect(mocks.wipe).toHaveBeenCalledTimes(2)
  })

  it('refuses an MCP revision whose keys changed outside one rotation, before anything is sealed', async () => {
    const previous = mcpMemberSecret('oauth', 2)
    if (previous.entryType !== 'mcp') throw new Error('MCP server expected')
    const changed = { ...previous, content: { ...previous.content, policyKey: { ...generateMcpKeys().policyKey } } }
    const lowered = { ...previous, content: { ...previous.content, stateKey: { ...previous.content.stateKey, version: 1 } } }
    const { result } = renderHook(() => useUpdateCanonicalEntry('vault', 'entry'), { wrapper })
    for (const next of [changed, lowered]) {
      await expect(result.current.mutateAsync({ ...input, detail: { ...input.detail, deliveryPolicy: 'callOnly' },
        previousCanonicalMemberSecret: previous, nextCanonicalMemberSecret: next } as never)).rejects.toThrow('mcp-keys-changed')
    }
    expect(mocks.createMaterial).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('remembers a saved revision at once, so a reload cannot accept the Key it replaced', async () => {
    const { result } = renderHook(() => useUpdateCanonicalEntry('vault', 'entry'), { wrapper })
    await result.current.mutateAsync(input as never)
    expect(mocks.raiseFloor).toHaveBeenCalledWith('vault', 'entry', '2')
    mocks.raiseFloor.mockClear()
    mocks.update.mockRejectedValueOnce(new Error('refused'))
    await expect(result.current.mutateAsync(input as never)).rejects.toThrow('refused')
    expect(mocks.raiseFloor).not.toHaveBeenCalled()
  })

  it('uses exact canonical MemberSecrets for immutable-history restore', async () => {
    const previousCanonicalMemberSecret = { marker: 'previous', content: { totp: { account: null } } }
    const nextCanonicalMemberSecret = { marker: 'historical', content: { totp: { account: null } } }
    const { result } = renderHook(() => useUpdateCanonicalEntry('vault', 'entry'), { wrapper })
    result.current.mutate({
      ...input,
      previousCanonicalMemberSecret,
      nextCanonicalMemberSecret,
    } as never)

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(mocks.toSecret).not.toHaveBeenCalled()
    expect(mocks.createMaterial.mock.calls[0][1]).toBe(nextCanonicalMemberSecret)
  })

  it('takes the batch target from detail.id when no fixed Entry id is provided', async () => {
    const { result } = renderHook(() => useUpdateCanonicalEntry('vault'), { wrapper })
    result.current.mutate(input as never)

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(mocks.update).toHaveBeenCalledWith('vault', 'entry', expect.anything())
    expect(mocks.createMaterial).toHaveBeenCalledWith(
      expect.objectContaining({ entryId: 'entry' }),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      2,
    )
  })

  it('rejects a fixed Entry id that does not match the canonical detail scope', async () => {
    const { result } = renderHook(() => useUpdateCanonicalEntry('vault', 'another-entry'), { wrapper })
    result.current.mutate(input as never)

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.error?.message).toBe('Canonical Entry update scope mismatch')
    expect(mocks.getGrants).not.toHaveBeenCalled()
    expect(mocks.getVault).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('does not submit ciphertext prepared by a replaced unlock session', async () => {
    let finishMaterial: ((value: {
      entryKey: object; memberIndex: object; memberSecret: object; agentDiscovery: null
    }) => void) | undefined
    mocks.createMaterial.mockImplementationOnce(() => new Promise((resolve) => { finishMaterial = resolve }))
    const { result } = renderHook(() => useUpdateCanonicalEntry('vault', 'entry'), { wrapper })
    result.current.mutate(input as never)
    await waitFor(() => expect(mocks.createMaterial).toHaveBeenCalled())

    useAuthStore.setState({ memberKeyVersion: 1, privateKey: new Uint8Array(32).fill(9) })
    finishMaterial?.({ entryKey: {}, memberIndex: {}, memberSecret: {}, agentDiscovery: null })

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.wipe).toHaveBeenCalledTimes(2)
  })

  it('does not submit batch plaintext after its non-secret crypto session generation changes', async () => {
    let finishMaterial: ((value: {
      entryKey: object; memberIndex: object; memberSecret: object; agentDiscovery: null
    }) => void) | undefined
    mocks.createMaterial.mockImplementationOnce(() => new Promise((resolve) => { finishMaterial = resolve }))
    const cryptoSessionGeneration = useAuthStore.getState().cryptoSessionGeneration
    const { result } = renderHook(() => useUpdateCanonicalEntry('vault'), { wrapper })
    result.current.mutate({ ...input, cryptoSessionGeneration } as never)
    await waitFor(() => expect(mocks.createMaterial).toHaveBeenCalled())

    useAuthStore.setState({ cryptoSessionGeneration: cryptoSessionGeneration + 1 })
    finishMaterial?.({ entryKey: {}, memberIndex: {}, memberSecret: {}, agentDiscovery: null })

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.wipe).toHaveBeenCalledTimes(2)
  })

  it('does not open keys after the restore session changes while prerequisite requests are pending', async () => {
    let finishGrants: ((value: { items: never[]; nextCursor: null }) => void) | undefined
    mocks.getGrants.mockImplementationOnce(() => new Promise((resolve) => { finishGrants = resolve }))
    const cryptoSessionGeneration = useAuthStore.getState().cryptoSessionGeneration
    const { result } = renderHook(() => useUpdateCanonicalEntry('vault', 'entry'), { wrapper })
    result.current.mutate({ ...input, cryptoSessionGeneration } as never)
    await waitFor(() => expect(mocks.getGrants).toHaveBeenCalled())

    useAuthStore.setState({
      memberKeyVersion: 1, privateKey: new Uint8Array(32).fill(9),
      cryptoSessionGeneration: cryptoSessionGeneration + 1,
    })
    finishGrants?.({ items: [], nextCursor: null })

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(mocks.openVaultKey).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
  })
})
