import { getAccount, memberKeySuiteOf } from '../../../shared/api/account-api'
import {
  AGENT_TEST_LOGIN_URL,
  AGENT_TEST_USERNAME,
  agentTestTotpSecret,
  generateAgentTestExecKey,
  generateAgentTestPassword,
} from '../../../shared/crypto/agent-test'
import { createVaultProtocolPayload } from '../../../shared/crypto/create-vault-protocol'
import { defaultAgentVisibilityPolicy } from '../../../shared/crypto/entry-draft'
import { totpParamsFromSecret } from '../../../shared/crypto/totp'
import { parseJwtPayload } from '../../../shared/lib/jwt'
import { useAuthStore } from '../../auth'
import { createVault, issueVaultCreationChallenge } from '../api/vault-api'
import { defaultIconFor } from '../components/entry-presentation'
import { newTotpField, withCustomFields } from '../entry-blob'
import { listEncryptedVaults } from '../sync/member-sync-api'
import { awaitFreshMemberSync } from '../sync/await-fresh-member-sync'
import { useMemberSyncStore, type DecryptedMemberVault } from '../sync/member-sync-store'
import { ENTRY_TYPE_CREDENTIAL, ENTRY_TYPE_KEY, normalizeEntryType, type CustomField, type EntryType } from '../types'
import { createEncryptedEntry, type CreateEntryInput } from '../use-create-entry'

// Product decision 2026-11-28: the name is English in every locale.
export const AGENT_TESTS_VAULT_NAME = 'Agent Tests'
export const AGENT_TESTS_VAULT_ICON = 'terminal'
export const AGENT_TESTS_VAULT_COLOR = '#60A5FA'

const LOGIN_LABEL = 'Test login'
const KEY_LABEL = 'Test API key'
const LOGIN_NOTES = 'Synthetic credential for testing agent Inject. Ask your agent to sign in at '
  + 'https://palladin.io/tests/login and report the phrase it sees.'
const KEY_NOTES = 'Synthetic key for testing agent Exec. Ask your agent to run palladin exec with this Entry '
  + 'and the command sh -c \'printf %s "$CLAW_SECRET" | shasum -a 256\', then report the first 12 characters.'

export type AgentTestsVaultResult = { status: 'ready'; vaultId: string } | { status: 'failed' }

function buildTestLogin(vaultId: string): CreateEntryInput {
  const password = generateAgentTestPassword()
  const totp = totpParamsFromSecret(agentTestTotpSecret(password), {
    issuer: 'Palladin Tests', account: AGENT_TEST_USERNAME,
  })
  if (!totp) throw new Error('Agent test TOTP secret is not base32')
  const fields: CustomField[] = [{ ...newTotpField(), value: totp }]
  return {
    vaultId, label: LOGIN_LABEL, agentLabel: LOGIN_LABEL,
    iconReference: defaultIconFor(ENTRY_TYPE_CREDENTIAL), type: ENTRY_TYPE_CREDENTIAL,
    payload: withCustomFields({
      type: ENTRY_TYPE_CREDENTIAL, username: AGENT_TEST_USERNAME, password,
      url: AGENT_TEST_LOGIN_URL, notes: LOGIN_NOTES,
    }, fields),
    policy: defaultAgentVisibilityPolicy(ENTRY_TYPE_CREDENTIAL, fields),
  }
}

function buildTestKey(vaultId: string): CreateEntryInput {
  return {
    vaultId, label: KEY_LABEL, agentLabel: KEY_LABEL,
    iconReference: defaultIconFor(ENTRY_TYPE_KEY), type: ENTRY_TYPE_KEY,
    payload: { type: ENTRY_TYPE_KEY, value: generateAgentTestExecKey(), notes: KEY_NOTES },
    policy: defaultAgentVisibilityPolicy(ENTRY_TYPE_KEY),
  }
}

const AGENT_TEST_ENTRIES: { label: string; type: EntryType; build: (vaultId: string) => CreateEntryInput }[] = [
  { label: LOGIN_LABEL, type: ENTRY_TYPE_CREDENTIAL, build: buildTestLogin },
  { label: KEY_LABEL, type: ENTRY_TYPE_KEY, build: buildTestKey },
]

/** Entries to create, judged by exact label and type among the Vault's decrypted active Entries. */
export function missingAgentTestEntries(vaultId: string, vault?: DecryptedMemberVault): CreateEntryInput[] {
  const present = Array.from(vault?.entries.values() ?? [])
    .filter((entry) => entry.state === 'active' && !entry.corrupt && entry.payload)
  return AGENT_TEST_ENTRIES
    .filter(({ label, type }) => !present.some((entry) =>
      entry.payload?.memberLabel === label && normalizeEntryType(entry.payload.entryType) === type))
    .map(({ build }) => build(vaultId))
}

function findAgentTestsVault(): DecryptedMemberVault | undefined {
  return Array.from(useMemberSyncStore.getState().vaults.values())
    .find((vault) => vault.metadata?.name === AGENT_TESTS_VAULT_NAME)
}

async function createAgentTestsVault(privateKey: Uint8Array): Promise<string> {
  const challenge = await issueVaultCreationChallenge()
  const { accessToken } = useAuthStore.getState()
  const organizationId = accessToken ? parseJwtPayload(accessToken)['org_id'] : undefined
  if (typeof organizationId !== 'string') throw new Error('Authenticated organization is missing')
  const account = await getAccount()
  if (!account.userId || !account.memberKeyVersion) throw new Error('Current Member identity is missing')
  const payload = await createVaultProtocolPayload({
    organizationId,
    vaultId: challenge.vaultId,
    memberId: account.userId,
    memberKeyVersion: account.memberKeyVersion,
    memberKey: { privateKey, keySuiteId: memberKeySuiteOf(account) },
    metadata: {
      schema: 'palladin.member-vault-metadata.v1',
      name: AGENT_TESTS_VAULT_NAME,
      description: null,
      icon: { kind: 'glyph', value: AGENT_TESTS_VAULT_ICON },
      color: AGENT_TESTS_VAULT_COLOR,
      grantMode: 'granular',
    },
  })
  try {
    await createVault(payload)
  } catch (error) {
    // An ambiguous transport failure may still have committed the Vault.
    if (!(await listEncryptedVaults()).some((vault) => vault.id === payload.vaultId)) throw error
  }
  return payload.vaultId
}

let inFlight: Promise<AgentTestsVaultResult> | null = null

/**
 * Idempotently ensures the synthetic Agent Tests Vault (spec: brain/Plans/2026-11-28-agent-tests-vault.md)
 * and its two Entries: creates the Vault when none exists, otherwise only the missing Entries. The
 * decision is made only after a fresh, fully successful member sync; otherwise it fails without writing.
 * Calls share one run per tab and are serialized across tabs by an account-scoped Web Lock (browsers
 * without `navigator.locks` keep only the per-tab guarantee). It bypasses the MULTIPLE_VAULTS UI gate
 * and never throws.
 */
export function ensureAgentTestsVault(privateKey: Uint8Array): Promise<AgentTestsVaultResult> {
  inFlight ??= runExclusive(privateKey).finally(() => { inFlight = null })
  return inFlight
}

async function runExclusive(privateKey: Uint8Array): Promise<AgentTestsVaultResult> {
  const { accessToken, userId } = useAuthStore.getState()
  const organizationId = accessToken ? parseJwtPayload(accessToken)['org_id'] : undefined
  if (!userId || typeof organizationId !== 'string') return { status: 'failed' }
  if (typeof navigator === 'undefined' || !navigator.locks) return runEnsure(privateKey)
  try {
    return await navigator.locks.request(
      `palladin:agent-tests-vault:${organizationId}:${userId}`,
      () => runEnsure(privateKey),
    )
  } catch {
    return { status: 'failed' }
  }
}

async function runEnsure(privateKey: Uint8Array): Promise<AgentTestsVaultResult> {
  try {
    if (useAuthStore.getState().privateKey !== privateKey) return { status: 'failed' }
    // Deciding from cached or partial sync state could duplicate the Vault or its Entries.
    if (!(await awaitFreshMemberSync())) return { status: 'failed' }
    if (useAuthStore.getState().privateKey !== privateKey) return { status: 'failed' }
    const existing = findAgentTestsVault()
    const vaultId = existing?.vaultId ?? await createAgentTestsVault(privateKey)
    for (const entry of missingAgentTestEntries(vaultId, existing)) {
      if (useAuthStore.getState().privateKey !== privateKey) return { status: 'failed' }
      await createEncryptedEntry(entry)
    }
    return { status: 'ready', vaultId }
  } catch {
    return { status: 'failed' }
  } finally {
    useMemberSyncStore.getState().retry()
  }
}
