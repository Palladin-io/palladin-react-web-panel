import { registerAccountRemovalCleanup } from '../lib/client-profile-cleanup'

export interface VaultKeyEpoch {
  vaultKeyVersion: number
  memberKeyGeneration: number
}

export class VaultKeyEpochRollbackError extends Error {
  constructor() {
    super('Vault key epoch rollback')
    this.name = 'VaultKeyEpochRollbackError'
  }
}

// A database of its own: raising the version of the ciphertext cache would block every Vault while a tab with an older
// build is open. It holds only IDs and numbers.
const DATABASE_NAME = 'palladin-vault-key-epoch-floors'
const FLOOR_STORE = 'floors'
const USER_INDEX = 'userId'

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const operation = indexedDB.open(DATABASE_NAME, 1)
    operation.onupgradeneeded = () => {
      operation.result.createObjectStore(FLOOR_STORE, { keyPath: ['userId', 'vaultId'] }).createIndex(USER_INDEX, 'userId')
    }
    operation.onsuccess = () => resolve(operation.result)
    operation.onerror = () => reject(operation.error ?? new Error('Unable to open the Vault key epoch floors'))
  })
}

/** Runs `operate` in one transaction, so a concurrent operation or tab cannot pass between its read and its write. */
async function inTransaction(operate: (store: IDBObjectStore) => void): Promise<void> {
  const database = await openDatabase()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(FLOOR_STORE, 'readwrite')
      transaction.oncomplete = () => resolve()
      transaction.onabort = () => reject(transaction.error ?? new Error('Vault key epoch floor transaction aborted'))
      operate(transaction.objectStore(FLOOR_STORE))
    })
  } finally {
    database.close()
  }
}

/**
 * The server names the key epoch in the same response as the wrapper, so only what this account opened on this device
 * before can expose a replayed wrapper whose retired Vault key a removed member or Agent may still hold. Call it only
 * after the wrapper opened. It survives lock and sign-out; a new device or cleared browser data starts without a floor.
 */
export async function assertVaultKeyEpoch(userId: string, vaultId: string, epoch: VaultKeyEpoch): Promise<void> {
  // No browser without IndexedDB can synchronize Vaults; this is the test environment.
  if (typeof indexedDB === 'undefined') return
  let rollback = false
  await inTransaction((store) => {
    const read = store.get([userId, vaultId])
    read.onsuccess = () => {
      const floor = read.result as VaultKeyEpoch | undefined
      rollback = floor !== undefined
        && (epoch.vaultKeyVersion < floor.vaultKeyVersion || epoch.memberKeyGeneration < floor.memberKeyGeneration)
      const raised = !floor || epoch.vaultKeyVersion > floor.vaultKeyVersion || epoch.memberKeyGeneration > floor.memberKeyGeneration
      if (!rollback && raised) store.put({ userId, vaultId, ...epoch })
    }
  })
  if (rollback) throw new VaultKeyEpochRollbackError()
}

if (typeof indexedDB !== 'undefined') {
  registerAccountRemovalCleanup((userId) => inTransaction((store) => {
    const keys = store.index(USER_INDEX).getAllKeys(userId)
    keys.onsuccess = () => { for (const key of keys.result) store.delete(key) }
  }))
}
