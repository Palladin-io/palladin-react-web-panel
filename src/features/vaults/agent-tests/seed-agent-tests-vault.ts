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
import { useAuthStore } from '../../auth'
import { createVault, issueVaultCreationChallenge } from '../api/vault-api'
import { defaultIconFor } from '../components/entry-presentation'
import { newTotpField, withCustomFields } from '../entry-blob'
import { listEncryptedVaults } from '../sync/member-sync-api'
import { useMemberSyncStore } from '../sync/member-sync-store'
import { ENTRY_TYPE_CREDENTIAL, ENTRY_TYPE_KEY, type CustomField } from '../types'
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

export type AgentTestsVaultSeedResult = 'created' | 'failed'

export function buildAgentTestEntries(vaultId: string): CreateEntryInput[] {
  const password = generateAgentTestPassword()
  const totp = totpParamsFromSecret(agentTestTotpSecret(password), {
    issuer: 'Palladin Tests', account: AGENT_TEST_USERNAME,
  })
  if (!totp) throw new Error('Agent test TOTP secret is not base32')
  const fields: CustomField[] = [{ ...newTotpField(), value: totp }]
  return [
    {
      vaultId, label: LOGIN_LABEL, agentLabel: LOGIN_LABEL,
      iconReference: defaultIconFor(ENTRY_TYPE_CREDENTIAL), type: ENTRY_TYPE_CREDENTIAL,
      payload: withCustomFields({
        type: ENTRY_TYPE_CREDENTIAL, username: AGENT_TEST_USERNAME, password,
        url: AGENT_TEST_LOGIN_URL, notes: LOGIN_NOTES,
      }, fields),
      policy: defaultAgentVisibilityPolicy(ENTRY_TYPE_CREDENTIAL, fields),
    },
    {
      vaultId, label: KEY_LABEL, agentLabel: KEY_LABEL,
      iconReference: defaultIconFor(ENTRY_TYPE_KEY), type: ENTRY_TYPE_KEY,
      payload: { type: ENTRY_TYPE_KEY, value: generateAgentTestExecKey(), notes: KEY_NOTES },
      policy: defaultAgentVisibilityPolicy(ENTRY_TYPE_KEY),
    },
  ]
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
  try {
    await createVault(payload)
  } catch (error) {
    // An ambiguous transport failure may still have committed the Vault.
    if (!(await listEncryptedVaults()).some((vault) => vault.id === payload.vaultId)) throw error
  }
  return payload.vaultId
}

/**
 * Creates the synthetic Agent Tests Vault (spec: brain/Plans/2026-11-28-agent-tests-vault.md).
 * It intentionally bypasses the MULTIPLE_VAULTS UI gate and never throws: seeding must not
 * block onboarding or the default-Vault repair.
 */
export async function seedAgentTestsVault(privateKey: Uint8Array): Promise<AgentTestsVaultSeedResult> {
  try {
    if (useAuthStore.getState().privateKey !== privateKey) return 'failed'
    const vaultId = await createAgentTestsVault(privateKey)
    for (const entry of buildAgentTestEntries(vaultId)) {
      if (useAuthStore.getState().privateKey !== privateKey) return 'failed'
      await createEncryptedEntry(entry)
    }
    return 'created'
  } catch {
    return 'failed'
  } finally {
    useMemberSyncStore.getState().retry()
  }
}
