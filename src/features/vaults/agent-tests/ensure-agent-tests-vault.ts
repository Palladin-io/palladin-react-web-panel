import { getAccount } from '../../../shared/api/account-api'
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
import { PERMISSION_VAULT_MANAGE } from '../../../shared/lib/permissions'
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

interface EnsureSession {
  organizationId: string
  memberId: string
  /** Mirrors createDefaultVaultSafe: same unlocked session, key buffer and authority as at the start. */
  isCurrent: () => boolean
}

function captureSession(privateKey: Uint8Array): EnsureSession | null {
  const auth = useAuthStore.getState()
  if (!auth.userId || !auth.accessToken || auth.privateKey !== privateKey) return null
  const organizationId = parseJwtPayload(auth.accessToken)['org_id']
  if (typeof organizationId !== 'string') return null
  const memberId = auth.userId
  const isCurrent = () => {
    const state = useAuthStore.getState()
    return !state.isVaultLocked && state.emailVerified && !!state.accessToken
      && state.userId === memberId && state.privateKey === privateKey
      && state.cryptoSessionGeneration === auth.cryptoSessionGeneration
      && parseJwtPayload(state.accessToken)['org_id'] === organizationId
      && (state.permissions & PERMISSION_VAULT_MANAGE) !== 0
  }
  return isCurrent() ? { organizationId, memberId, isCurrent } : null
}

class EnsureSessionChangedError extends Error {}

function assertCurrent(session: EnsureSession) {
  if (!session.isCurrent()) throw new EnsureSessionChangedError()
}

async function createAgentTestsVault(privateKey: Uint8Array, session: EnsureSession): Promise<string> {
  const [challenge, account] = await Promise.all([issueVaultCreationChallenge(), getAccount()])
  assertCurrent(session)
  if (!account.memberKeyVersion) throw new Error('Current Member key version is missing')
  const payload = await createVaultProtocolPayload({
    organizationId: session.organizationId,
    vaultId: challenge.vaultId,
    memberId: session.memberId,
    memberKeyVersion: account.memberKeyVersion,
    memberPrivateKey: privateKey,
    metadata: {
      schema: 'palladin.member-vault-metadata.v1',
      name: AGENT_TESTS_VAULT_NAME,
      description: null,
      icon: { kind: 'glyph', value: AGENT_TESTS_VAULT_ICON },
      color: AGENT_TESTS_VAULT_COLOR,
      grantMode: 'granular',
    },
  })
  assertCurrent(session)
  try {
    await createVault(payload)
  } catch (error) {
    // An ambiguous transport failure may still have committed the Vault.
    if (!(await listEncryptedVaults()).some((vault) => vault.id === payload.vaultId)) throw error
  }
  assertCurrent(session)
  return payload.vaultId
}

let inFlight: Promise<AgentTestsVaultResult> | null = null

/**
 * Idempotently ensures the synthetic Agent Tests Vault (spec: brain/Plans/2026-11-28-agent-tests-vault.md)
 * and its two Entries: creates the Vault when none exists, otherwise only the missing Entries. The
 * decision is made only after a fresh, fully successful member sync; otherwise it fails without writing.
 * Calls share one run per tab and are serialized across tabs by an account-scoped Web Lock (browsers
 * without `navigator.locks` keep only the per-tab guarantee). The unlocked session is re-verified after
 * every await and before every mutation. It bypasses the MULTIPLE_VAULTS UI gate and never throws.
 */
export function ensureAgentTestsVault(privateKey: Uint8Array): Promise<AgentTestsVaultResult> {
  inFlight ??= runExclusive(privateKey).finally(() => { inFlight = null })
  return inFlight
}

async function runExclusive(privateKey: Uint8Array): Promise<AgentTestsVaultResult> {
  const session = captureSession(privateKey)
  if (!session) return { status: 'failed' }
  try {
    if (typeof navigator === 'undefined' || !navigator.locks) return await runEnsure(privateKey, session)
    return await navigator.locks.request(
      `palladin:agent-tests-vault:${session.organizationId}:${session.memberId}`,
      () => runEnsure(privateKey, session),
    )
  } catch {
    return { status: 'failed' }
  }
}

async function runEnsure(privateKey: Uint8Array, session: EnsureSession): Promise<AgentTestsVaultResult> {
  try {
    // Deciding from cached or partial sync state could duplicate the Vault or its Entries.
    if (!(await awaitFreshMemberSync())) return { status: 'failed' }
    assertCurrent(session)
    const existing = findAgentTestsVault()
    const vaultId = existing?.vaultId ?? await createAgentTestsVault(privateKey, session)
    for (const entry of missingAgentTestEntries(vaultId, existing)) {
      assertCurrent(session)
      await createEncryptedEntry(entry, { isSessionCurrent: session.isCurrent })
    }
    return { status: 'ready', vaultId }
  } catch {
    return { status: 'failed' }
  } finally {
    useMemberSyncStore.getState().retry()
  }
}
