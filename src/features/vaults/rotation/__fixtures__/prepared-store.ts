import { createHash } from 'node:crypto'
import type { RotationBatch, RotationPreparedItemCursor } from '../rotation-api'

/** Test double of the backend's prepared-item store: its keys, JSON form, canonical order and digest. */

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
export const ICON = new Uint8Array(Buffer.from(PNG, 'base64'))

const ENVELOPE_PURPOSES = ['', 'memberVaultMetadata', 'vaultDiscoveryKey', 'vaultAgentMessagePrivateKey', 'vaultManifestSigningPrivateKey',
  'memberIndex', 'memberSecret', 'agentDiscovery', 'entryDekByVaultKey']
const WRAPPER_PURPOSES = ['', 'memberVaultKey', 'agentVaultDiscoveryKey', 'reasonDek', 'grantDek', 'agentVaultKey']
const KEY_KINDS: Record<number, string> = { 1: 'agentEncryption', 5: 'memberEncryption' }
const OPERATIONS = ['', 'created', 'updated', 'archived', 'restored', 'deleted']
type Json = Record<string, unknown>

/** The backend names enum values and writes absent envelope scope fields as null. */
function backendJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(backendJson)
  if (value === null || typeof value !== 'object') return value
  const result: Json = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, backendJson(item)]))
  if ('cryptoSuiteId' in result && 'binding' in result) {
    result.purpose = ENVELOPE_PURPOSES[result.purpose as number]
    result.scope = { organizationId: null, vaultId: null, entryId: null, grantOrRequestId: null, agentId: null, memberId: null, ...result.scope as Json }
    const binding = result.binding as Json
    if (typeof binding.operation === 'number') result.binding = { operation: OPERATIONS[binding.operation] }
  } else if ('wrapperSuiteId' in result && 'recipientKeyKind' in result) {
    result.purpose = WRAPPER_PURPOSES[result.purpose as number]
    result.recipientKeyKind = KEY_KINDS[result.recipientKeyKind as number]
  }
  return result
}

interface Item { kindCode: number; subjectId: string; subjectVersion: string; payload: Buffer; asset?: Uint8Array }
interface AssetRow { assetId: string; target: 1 | 2; entryId: string | null }
const sha = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest()

export function createRotationStore(vaultId: string) {
  const items = new Map<string, Item>()
  const assets = new Map<string, AssetRow & { ciphertext: Uint8Array }>()
  const put = (kindCode: number, subjectId: string, value: unknown, subjectVersion: number | string = 0, asset?: Uint8Array) =>
    items.set(`${kindCode}:${subjectId}:${subjectVersion}`, {
      kindCode, subjectId, subjectVersion: String(subjectVersion), payload: Buffer.from(JSON.stringify(backendJson(value))), asset,
    })
  const ordered = () => [...items.values()].sort((a, b) => a.kindCode - b.kindCode || (a.subjectId < b.subjectId ? -1 : a.subjectId > b.subjectId ? 1 : 0)
    || Number(BigInt(a.subjectVersion) - BigInt(b.subjectVersion)))
  const metadata = (row: AssetRow, ciphertext: Uint8Array) => ({
    assetId: row.assetId, ciphertextLength: ciphertext.length, ciphertextSha256: sha(ciphertext).toString('base64url'),
  })
  const entryId = (envelope: unknown) => (envelope as { descriptor: { scope: { entryId: string } } }).descriptor.scope.entryId
  const first = (kindCode: number) => ordered().find((item) => item.kindCode === kindCode)!

  return {
    pageSize: 100,
    prepare(batch: RotationBatch) {
      if (batch.memberVaultMetadata) put(1, vaultId, batch.memberVaultMetadata)
      for (const item of (batch.memberVaultKeys ?? []) as { wrappedVaultKey: { descriptor: { scope: { memberId: string } } } }[]) put(2, item.wrappedVaultKey.descriptor.scope.memberId, item)
      for (const item of (batch.entryKeys ?? []) as { descriptor: { keyVersion: number } }[]) put(3, entryId(item), item, item.descriptor.keyVersion)
      for (const item of batch.entryDiscoveries ?? []) put(4, entryId(item.envelope), item.envelope)
      for (const item of batch.agentDiscoveries ?? []) put(5, item.agentId, item)
      if (batch.discoveryKey) put(6, vaultId, batch.discoveryKey, 1)
      for (const item of (batch.vaultPrivateKeys ?? []) as { descriptor: { purpose: number } }[]) put(6, vaultId, item, item.descriptor.purpose - 1)
      if (batch.vaultAgentMessagePublicKey) put(7, vaultId, batch.vaultAgentMessagePublicKey, 1)
      if (batch.vaultManifestSigningPublicKey) {
        put(7, vaultId, { publicKey: batch.vaultManifestSigningPublicKey, continuitySignature: batch.vaultManifestSigningKeyContinuitySignature }, 2)
      }
      for (const item of (batch.agentWrappedVaultKeys ?? []) as { wrappedVaultKey: { descriptor: { scope: { grantOrRequestId: string } } } }[]) {
        put(8, item.wrappedVaultKey.descriptor.scope.grantOrRequestId, item)
      }
      for (const item of batch.entryMemberHeads ?? []) put(9, entryId(item.memberIndex), item)
    },
    addAsset(row: AssetRow, ciphertext: Uint8Array) { assets.set(row.assetId, { ...row, ciphertext }) },
    assets: () => [...assets.values()].map(({ ciphertext, ...row }) => ({
      ...row, ...metadata(row, ciphertext), mediaType: 'image/png', downloadUrl: `https://assets.test/current/${row.assetId}`,
    })),
    putAsset(assetId: string, encoded: string, digest: string) {
      const ciphertext = new Uint8Array(Buffer.from(encoded, 'base64url'))
      if (sha(ciphertext).toString('base64url') !== digest) throw new Error('digest')
      // The backend reads the container header and accepts only the target generation.
      if (Buffer.from(ciphertext).readUInt32BE(24) !== 2) throw new Error('asset does not target the rotation generation')
      put(10, assetId, metadata(assets.get(assetId)!, ciphertext), 0, ciphertext)
    },
    download(url: string) {
      const [kind, assetId] = new URL(url).pathname.slice(1).split('/')
      return kind === 'current' ? assets.get(assetId)!.ciphertext : items.get(`10:${assetId}:0`)!.asset!
    },
    pendingAsset: (assetId: string) => items.get(`10:${assetId}:0`)!.asset!,
    readBack(after: RotationPreparedItemCursor | null, limit: number) {
      const all = ordered()
      const from = after ? all.findIndex((item) => item.kindCode === after.kindCode && item.subjectId === after.subjectId
        && item.subjectVersion === after.subjectVersion) + 1 : 0
      const size = Math.min(this.pageSize, limit)
      const window = all.slice(from, from + size)
      return {
        items: window.map(({ asset, payload, ...item }) => ({
          ...item, payload: payload.toString('base64url'), assetDownloadUrl: asset ? `https://assets.test/pending/${item.subjectId}` : null,
        })),
        next: window.length === size ? window.at(-1)! : null,
      }
    },
    digest() {
      const hash = createHash('sha256').update('PLDNV2DG:ROTATION-PREPARED-SET:')
      for (const item of ordered()) {
        const record = Buffer.alloc(26)
        record.writeUInt16BE(item.kindCode, 0)
        record.write(item.subjectId.replaceAll('-', ''), 2, 'hex')
        record.writeBigUInt64BE(BigInt(item.subjectVersion), 18)
        hash.update(record).update(sha(item.payload))
      }
      const count = Buffer.alloc(8)
      count.writeBigUInt64BE(BigInt(items.size))
      return hash.update(count).digest('base64url')
    },
    /** Alters one stored item's ciphertext while its JSON stays well formed. */
    corrupt(kindCode: number) {
      const item = first(kindCode)
      const text = item.payload.toString()
      item.payload = Buffer.from(text.replace(/("(?:encodedSuitePayload|ciphertextSha256)":")(.)/, (_m, key: string, char: string) => key + (char === 'A' ? 'B' : 'A')))
    },
    drop(kindCode: number) {
      const item = first(kindCode)
      items.delete(`${item.kindCode}:${item.subjectId}:${item.subjectVersion}`)
    },
    leaveBehind(kindCode: number, subjectId: string, version: string) { put(kindCode, subjectId, { stale: true }, version) },
  }
}
