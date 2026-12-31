import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { HTTPError } from 'ky'
import Papa from 'papaparse'
import { renderHook, waitFor } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore } from '../auth'
import { ENTRY_TYPE_BANK_ACCOUNT, ENTRY_TYPE_CREDENTIAL, ENTRY_TYPE_CREDIT_CARD, ENTRY_TYPE_KEY, ENTRY_TYPE_SCRIPT } from './types'
import { useMemberSyncStore } from './sync/member-sync-store'
import { useExportEntries } from './use-export-entries'
import { passkeySecret } from './vault-test-fixtures'
import { passkeyFields } from './import/passkey'
import type { PasskeyContentV1 } from '@palladin/crypto'

const mocks = vi.hoisted(() => ({
  getVault: vi.fn(),
  getEntry: vi.fn(),
  getHistory: vi.fn(),
  openVaultKey: vi.fn(async () => new Uint8Array(32).fill(7)),
  decryptCurrent: vi.fn(),
  decryptHistorical: vi.fn(),
  wipe: vi.fn((value: Uint8Array) => value.fill(0)),
}))

vi.mock('./sync/member-sync-api', () => ({ getEncryptedVault: mocks.getVault }))
vi.mock('./api/vault-api', () => ({
  getCanonicalEntry: mocks.getEntry,
  getEntryHistory: mocks.getHistory,
}))
vi.mock('../../shared/crypto/vault-protocol', () => ({ openMemberVaultKey: mocks.openVaultKey }))
vi.mock('../../shared/crypto/entry-protocol', () => ({
  openMemberSecret: (entryKey: { entryId?: string }) => mocks.decryptCurrent({ id: entryKey.entryId }),
  openHistoricalMemberSecret: (_entryKey: unknown, memberSecret: unknown) => mocks.decryptHistorical(undefined, memberSecret),
}))
vi.mock('../../shared/crypto/entry-draft', () => ({ fromMemberSecret: (value: unknown) => value }))
vi.mock('@palladin/crypto', async (importOriginal) => ({
  ...await importOriginal<typeof import('@palladin/crypto')>(),
  wipe: mocks.wipe,
}))

const privateKey = new Uint8Array(32).fill(3)
const records = [
  { entryId: 'active', state: 'active' as const },
  { entryId: 'archived', state: 'archived' as const },
  { entryId: 'deleted', state: 'deleted' as const },
]

function wrapper({ children }: { children: ReactNode }) {
  return createElement(QueryClientProvider, { client: new QueryClient({ defaultOptions: {
    queries: { retry: false }, mutations: { retry: false },
  } }) }, children)
}

function secret(label: string, password = `secret-${label}`) {
  return {
    schemaVersion: 1,
    memberLabel: label,
    agentLabel: label,
    entryType: ENTRY_TYPE_CREDENTIAL,
    content: { type: ENTRY_TYPE_CREDENTIAL, username: `user-${label}`, password },
    agentVisibilityPolicy: { discoverable: false, fields: {} },
  }
}

describe('useExportEntries', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAuthStore.setState({ privateKey, memberKeyVersion: 1 })
    useMemberSyncStore.setState({
      status: 'ready',
      vaults: new Map([['vault', {
        vaultId: 'vault',
        metadata: { name: 'Production' },
        structure: {},
        entries: new Map(records.map((record) => [record.entryId, {
          ...record,
          currentRevision: '2',
          memberIndexRevision: '2',
          currentKeyVersion: 1,
          payload: { memberLabel: record.entryId, entryType: 'credential', description: null, icon: null,
            color: null, username: null, urlDomain: null, customIndex: [] },
          corrupt: false,
        }])),
        appliedThroughSequence: '3',
        status: 'ready',
        failureKind: null,
      } as never]]),
      error: null,
    })
    mocks.getVault.mockResolvedValue({
      memberVaultKey: {},
      currentKeyEpoch: { vaultKeyVersion: 1 },
      memberKeyGeneration: 1,
    })
    mocks.getEntry.mockImplementation((_vaultId: string, entryId: string) => Promise.resolve({
      organizationId: 'org', vaultId: 'vault', id: entryId, currentRevision: '2',
      entryKey: { entryId }, memberSecret: {},
    }))
    mocks.decryptCurrent.mockImplementation((detail: { id: string }) => Promise.resolve(secret(detail.id)))
    mocks.getHistory.mockResolvedValue({ items: [], nextBeforeRevision: null })
  })

  function addEntry(entryType: string) {
    const vault = useMemberSyncStore.getState().vaults.get('vault')!
    useMemberSyncStore.setState({ vaults: new Map([['vault', { ...vault, entries: new Map([...vault.entries,
      ['future', { ...vault.entries.get('active')!, entryId: 'future', payload: { memberLabel: 'future', entryType } as never }],
    ]) }]]) })
  }

  function exportFile(format: 'json' | 'csv' | 'cxf') {
    const file = { text: '' }
    const { result } = renderHook(useExportEntries, { wrapper })
    result.current.mutate({
      vaults: [{ id: 'vault', name: 'Production' }], format,
      includeArchived: false, includeDeleted: false, includeHistory: false,
      onFileReady: ({ content }) => { file.text = new TextDecoder().decode(content) },
    })
    return { result, file }
  }

  it.each([['unsupported', 'json'], ['passkey', 'csv']] as const)('leaves out the type %s from %s without aborting the export', async (entryType, format) => {
    addEntry(entryType)
    const { result, file } = exportFile(format)
    await waitFor(() => expect(result.current.data?.totalEntries).toBe(1))
    expect(mocks.getEntry).not.toHaveBeenCalledWith('vault', 'future', undefined)
    expect(file.text).toContain('secret-active')
    expect(file.text).not.toContain('future')
  })

  it('writes every stored passkey field to JSON', async () => {
    addEntry('passkey')
    const passkey = passkeySecret(-7)
    // `fromMemberSecret` is the identity here, so the opened secret doubles as its draft.
    mocks.decryptCurrent.mockImplementation((detail: { id: string }) => Promise.resolve(detail.id === 'future'
      ? { ...passkey, memberLabel: 'future', agentVisibilityPolicy: { discoverable: true, fields: {} } }
      : secret(detail.id)))
    const { result, file } = exportFile('json')
    await waitFor(() => expect(result.current.data?.totalEntries).toBe(2))
    const exported = JSON.parse(file.text).vaults[0].entries.find((entry: { name: string }) => entry.name === 'future')
    const content = passkey.content as PasskeyContentV1
    expect(exported).toMatchObject({ type: 'passkey', notes: content.notes, passkey: passkeyFields(content) })
  })

  it('writes logins and passkeys to a CXF file and leaves other types out', async () => {
    addEntry('key')
    const { result, file } = exportFile('cxf')
    await waitFor(() => expect(result.current.data?.totalEntries).toBe(1))
    expect(mocks.getEntry).not.toHaveBeenCalledWith('vault', 'future', undefined)
    const cxf = JSON.parse(file.text)
    expect(cxf.version).toEqual({ major: 1, minor: 0 })
    expect(cxf.accounts[0].items.map((item: { title: string }) => item.title)).toEqual(['active'])
  })

  it('never loads previous versions for a CXF file', async () => {
    const { result } = renderHook(useExportEntries, { wrapper })
    result.current.mutate({
      vaults: [{ id: 'vault', name: 'Production' }], format: 'cxf',
      includeArchived: false, includeDeleted: false, includeHistory: true, onFileReady: () => undefined,
    })
    await waitFor(() => expect(result.current.data?.totalEntries).toBe(1))
    expect(mocks.getHistory).not.toHaveBeenCalled()
  })

  it('exports active current entries by default and wipes the delivered byte buffer', async () => {
    let delivered: Uint8Array | undefined
    let plaintext = ''
    const { result } = renderHook(useExportEntries, { wrapper })
    result.current.mutate({
      vaults: [{ id: 'vault', name: 'ignored-server-label' }],
      format: 'json',
      includeArchived: false,
      includeDeleted: false,
      includeHistory: false,
      onFileReady: ({ content }) => {
        delivered = content
        plaintext = new TextDecoder().decode(content)
      },
    })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(mocks.getEntry).toHaveBeenCalledTimes(1)
    expect(mocks.getEntry).toHaveBeenCalledWith('vault', 'active', undefined)
    expect(plaintext).toContain('secret-active')
    expect(plaintext).toContain('Production')
    expect(plaintext).not.toContain('secret-archived')
    expect(plaintext).not.toContain('ignored-server-label')
    expect(delivered).toBeDefined()
    expect([...delivered!]).toEqual(new Array(delivered!.length).fill(0))
    expect(result.current.data).toEqual({
      totalEntries: 1,
      perVault: [{ id: 'vault', count: 1 }],
      format: 'json',
    })
    expect(result.current.data).not.toHaveProperty('content')
  })

  it('includes archived, deleted, and historical versions only when explicitly selected', async () => {
    mocks.getHistory.mockImplementation((_vault: string, entryId: string) => Promise.resolve({
      items: [{ revision: '1', memberSecret: { entryId }, entryKey: { entryId, historical: true } }],
      nextBeforeRevision: null,
    }))
    mocks.decryptHistorical.mockImplementation((_detail: unknown, member: { entryId: string }) => (
      Promise.resolve(secret(`${member.entryId}-history`))
    ))
    let plaintext = ''
    const { result } = renderHook(useExportEntries, { wrapper })
    result.current.mutate({
      vaults: [{ id: 'vault', name: 'ignored' }],
      format: 'json',
      includeArchived: true,
      includeDeleted: true,
      includeHistory: true,
      onFileReady: ({ content }) => { plaintext = new TextDecoder().decode(content) },
    })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data?.totalEntries).toBe(6)
    expect(plaintext).toContain('secret-archived')
    expect(plaintext).toContain('secret-deleted')
    expect(plaintext).toContain('secret-active-history')
    expect(plaintext).toContain('"historical": true')
  })

  describe('complete Entry data', () => {
    const totp = { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 }
    const common = {
      agentLabel: 'Agent label',
      description: 'Entry description',
      iconReference: 'builtin:key',
      color: '#AABBCC',
      agentVisibilityPolicy: { discoverable: true, fields: { 'custom:f1': 'never' } },
    }
    const views: Record<string, unknown> = {
      active: {
        ...common, memberLabel: 'Credential', entryType: ENTRY_TYPE_CREDENTIAL,
        content: {
          type: ENTRY_TYPE_CREDENTIAL, username: 'user', password: 'pass', url: 'https://example.com',
          totp: 'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP', notes: 'credential notes',
          fields: [
            { id: 'f1', label: 'Recovery code', type: 'concealed', value: 'custom-secret' },
            { id: 'f2', label: 'Backup OTP', type: 'totp', value: totp },
          ],
        },
      },
      archived: {
        ...common, memberLabel: 'Key', entryType: ENTRY_TYPE_KEY,
        content: { type: ENTRY_TYPE_KEY, value: 'key-secret', url: 'https://api.example.com', notes: 'key notes', fields: [] },
      },
      deleted: {
        ...common, memberLabel: 'Script', entryType: ENTRY_TYPE_SCRIPT,
        content: {
          type: ENTRY_TYPE_SCRIPT, script: 'echo $TOKEN', interpreter: 'bash', notes: 'script notes',
          execution: { schema: 'palladin.script-execution.v1', resultMode: 'withheld' },
          refs: [{ env: 'TOKEN', vaultId: 'vault', entryId: 'archived', field: 'value' }],
          fields: [],
        },
      },
      card: {
        ...common, memberLabel: 'Card', entryType: ENTRY_TYPE_CREDIT_CARD,
        content: {
          type: ENTRY_TYPE_CREDIT_CARD, cardholderName: 'Ada', cardNumber: '4242424242424242', cvv: '123',
          expiryMonth: '12', expiryYear: '2030', billingAddress: '1 Main Street', notes: 'card notes', fields: [],
        },
      },
      bank: {
        ...common, memberLabel: 'Account', entryType: ENTRY_TYPE_BANK_ACCOUNT,
        content: { type: ENTRY_TYPE_BANK_ACCOUNT, iban: 'PL61109010140000071219812874', accountHolder: 'Ada', bic: 'WBKPPLPP', fields: [] },
      },
    }

    beforeEach(() => {
      const vault = useMemberSyncStore.getState().vaults.get('vault') as unknown as {
        entries: Map<string, { entryId: string; state: string }>
      }
      vault.entries.set('card', { ...vault.entries.get('active')!, entryId: 'card', state: 'active' })
      vault.entries.set('bank', { ...vault.entries.get('active')!, entryId: 'bank', state: 'active' })
      mocks.decryptCurrent.mockImplementation((detail: { id: string }) => Promise.resolve(views[detail.id]))
    })

    async function exportFile(format: 'json' | 'csv'): Promise<string> {
      let plaintext = ''
      const { result } = renderHook(useExportEntries, { wrapper })
      result.current.mutate({
        vaults: [{ id: 'vault', name: 'ignored' }],
        format,
        includeArchived: true,
        includeDeleted: true,
        includeHistory: false,
        onFileReady: ({ content }) => { plaintext = new TextDecoder().decode(content) },
      })
      await waitFor(() => expect(result.current.isSuccess).toBe(true))
      return plaintext
    }

    it('writes every Entry field, custom field, and Script setting to JSON', async () => {
      const json = JSON.parse(await exportFile('json'))
      const entries = Object.fromEntries(json.vaults[0].entries.map((entry: { name: string }) => [entry.name, entry]))

      for (const entry of Object.values(entries)) {
        expect(entry).toMatchObject({
          agentLabel: 'Agent label', description: 'Entry description', icon: 'builtin:key', color: '#AABBCC',
          discoverable: true, agentFieldAccess: { 'custom:f1': 'never' },
        })
      }
      expect(entries.Credential).toMatchObject({
        username: 'user', password: 'pass', urlDomain: 'https://example.com', notes: 'credential notes',
        totp: 'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP',
        customFields: [
          { id: 'f1', label: 'Recovery code', type: 'concealed', value: 'custom-secret' },
          { id: 'f2', label: 'Backup OTP', type: 'totp', value: totp },
        ],
      })
      expect(entries.Key).toMatchObject({ value: 'key-secret', urlDomain: 'https://api.example.com', notes: 'key notes' })
      expect(entries.Script).toMatchObject({
        value: 'echo $TOKEN', interpreter: 'bash', notes: 'script notes',
        execution: { schema: 'palladin.script-execution.v1', resultMode: 'withheld' },
        refs: [{ env: 'TOKEN', vaultId: 'vault', entryId: 'archived', field: 'value' }],
      })
      expect(entries.Card).toMatchObject({
        cardholderName: 'Ada', cardNumber: '4242424242424242', cvv: '123', expiryMonth: '12',
        expiryYear: '2030', billingAddress: '1 Main Street', notes: 'card notes',
      })
      expect(entries.Account).toMatchObject({ iban: 'PL61109010140000071219812874', accountHolder: 'Ada', bic: 'WBKPPLPP' })
    })

    it('writes descriptions, custom fields, and Script settings to CSV', async () => {
      const rows = Papa.parse<Record<string, string>>(await exportFile('csv'), { header: true }).data
      const byName = Object.fromEntries(rows.map((row) => [row.name, row]))

      expect(byName.Credential.description).toBe('Entry description')
      expect(JSON.parse(byName.Credential.customFields)).toEqual([
        { id: 'f1', label: 'Recovery code', type: 'concealed', value: 'custom-secret' },
        { id: 'f2', label: 'Backup OTP', type: 'totp', value: totp },
      ])
      expect(byName.Key.url).toBe('https://api.example.com')
      expect(byName.Script.interpreter).toBe('bash')
      expect(byName.Account).toMatchObject({ iban: 'PL61109010140000071219812874', accountHolder: 'Ada', bankName: '', bic: 'WBKPPLPP' })
      expect(JSON.parse(byName.Script.scriptRefs)).toEqual([{ env: 'TOKEN', vaultId: 'vault', entryId: 'archived', field: 'value' }])
    })
  })

  it('skips an Entry the server has already purged instead of failing the export', async () => {
    mocks.getEntry.mockImplementation((_vaultId: string, entryId: string) => entryId === 'deleted'
      ? Promise.reject(new HTTPError(new Response(null, { status: 404 }), new Request('https://api.test/entry'), {} as never))
      : Promise.resolve({
        organizationId: 'org', vaultId: 'vault', id: entryId, currentRevision: '2',
        entryKey: { entryId }, memberSecret: {},
      }))
    let plaintext = ''
    const { result } = renderHook(useExportEntries, { wrapper })
    result.current.mutate({
      vaults: [{ id: 'vault', name: 'ignored' }],
      format: 'json',
      includeArchived: true,
      includeDeleted: true,
      includeHistory: true,
      onFileReady: ({ content }) => { plaintext = new TextDecoder().decode(content) },
    })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data?.totalEntries).toBe(2)
    expect(plaintext).toContain('secret-archived')
    expect(plaintext).not.toContain('secret-deleted')
  })

  it('keeps the progress total fixed to the selected Entry count while history loads', async () => {
    mocks.getHistory.mockImplementation((_vault: string, entryId: string) => Promise.resolve({
      items: [
        { revision: '1', memberSecret: { entryId }, entryKey: { entryId, historical: true } },
        { revision: '0', memberSecret: { entryId }, entryKey: { entryId, historical: true } },
      ],
      nextBeforeRevision: null,
    }))
    mocks.decryptHistorical.mockImplementation((_detail: unknown, member: { entryId: string }) => (
      Promise.resolve(secret(`${member.entryId}-history`))
    ))
    const progress: [number, number][] = []
    const { result } = renderHook(useExportEntries, { wrapper })
    result.current.mutate({
      vaults: [{ id: 'vault', name: 'ignored' }],
      format: 'json',
      includeArchived: true,
      includeDeleted: true,
      includeHistory: true,
      onProgress: (done, total) => progress.push([done, total]),
      onFileReady: () => {},
    })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(new Set(progress.map(([, total]) => total))).toEqual(new Set([3]))
    expect(progress.at(-1)).toEqual([3, 3])
  })

  it('fails closed without creating a file when the Vault locks during export', async () => {
    const onFileReady = vi.fn()
    const { result } = renderHook(useExportEntries, { wrapper })
    result.current.mutate({
      vaults: [{ id: 'vault', name: 'ignored' }],
      format: 'json',
      includeArchived: false,
      includeDeleted: false,
      includeHistory: false,
      onProgress: (done) => { if (done === 1) useAuthStore.setState({ privateKey: null }) },
      onFileReady,
    })
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(onFileReady).not.toHaveBeenCalled()
    expect(result.current.error).toMatchObject({ name: 'AbortError' })
  })
})
