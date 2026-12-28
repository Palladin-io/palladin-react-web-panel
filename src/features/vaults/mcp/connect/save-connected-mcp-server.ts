import type { McpTokenStateV1 } from '@palladin/crypto'
import { HTTPError } from 'ky'
import { sealEntryShareCopy } from '../../../../shared/crypto/entry-share-copy-encryption'
import { newMcpKeySecret, newMcpServerSecret, sealNewMcpObjects, type McpSubmissionPayload } from '../../../../shared/crypto/mcp-create'
import type { McpSignedIn } from '../../../../shared/mcp-connector/protocol'
import { memberKeyFor } from '../../../auth'
import { assertSession, currentAuthority } from '../../../submissions/submission-approval'
import { issueEntryCreationChallenges } from '../../api/vault-api'
import { getEncryptedVault } from '../../sync/member-sync-api'
import type { McpInputServer } from '../mcp-config-input'
import { createMcpServer } from '../mcp-api'
import { mcpWebsiteIcon } from '../mcp-website-icon'

export type McpConnection =
  | { kind: 'oauth'; signedIn: Omit<McpSignedIn, 'tools'>; tokenState: McpTokenStateV1 }
  | { kind: 'apiKey'; headerName: string; prefix: string; value: string; keyLabel: string }

export interface SaveConnectedMcpServerInput {
  vaultId: string
  name: string
  server: Pick<McpInputServer, 'url' | 'host' | 'extraHeaders'>
  catalog: McpSubmissionPayload['content']['catalog']
  connection: McpConnection
}

/** Creates the server, with its first catalog, its tokens or a new Key Entry, in one request. */
export async function saveConnectedMcpServer({ vaultId, name, server, catalog, connection }: SaveConnectedMcpServerInput): Promise<string> {
  const { privateKey, organizationId, memberId } = currentAuthority()
  const apiKey = connection.kind === 'apiKey' ? connection : null
  const [vault, [{ entryId }, keyChallenge], iconReference] = await Promise.all([
    getEncryptedVault(vaultId), issueEntryCreationChallenges(vaultId, apiKey ? 2 : 1), mcpWebsiteIcon(server.host),
  ])
  const keyEntry = apiKey && keyChallenge ? { entryId: keyChallenge.entryId, secret: newMcpKeySecret(apiKey.keyLabel, apiKey.value) } : undefined
  const auth: McpSubmissionPayload['content']['auth'] = connection.kind === 'oauth'
    ? { kind: 'oauth', issuer: connection.signedIn.issuer, resource: connection.signedIn.resource, scopes: connection.signedIn.scopes,
      preRegisteredClient: null, subject: connection.signedIn.subject, accountLabel: connection.signedIn.accountLabel }
    : { kind: 'header', headerName: connection.headerName, prefix: connection.prefix }
  const extraHeaders = server.extraHeaders.filter(({ name: header }) => auth.kind !== 'header' || header.toLowerCase() !== auth.headerName.toLowerCase())
  const secret = newMcpServerSecret({ label: name, content: { server: { url: server.url, host: server.host }, auth, extraHeaders } }, { iconReference: iconReference ?? undefined, keyEntryId: keyEntry?.entryId })
  // The Vault response must be the selected Vault in the JWT organization, and its wrapper must address this member.
  const seal = (target: typeof secret, id: string) => sealEntryShareCopy(
    target, vault, { organizationId, memberId, vaultId, entryId: id }, memberKeyFor(privateKey), new AbortController().signal)
  const body = {
    entry: { vaultId, entryId, deliveryPolicy: 'callOnly' as const, ...await seal(secret, entryId) },
    ...(keyEntry ? { keyEntry: { vaultId, entryId: keyEntry.entryId, deliveryPolicy: 'standard' as const, ...await seal(keyEntry.secret, keyEntry.entryId) } } : {}),
    ...sealNewMcpObjects(secret, { organizationId, vaultId, entryId }, { catalog, ...(connection.kind === 'oauth' ? { tokenState: connection.tokenState } : {}) }),
  }
  assertSession(privateKey)
  try {
    await createMcpServer(vaultId, body)
  } catch (error) {
    // Only a clear refusal proves that nothing was stored; anything else may hide a saved server.
    const refused = error instanceof HTTPError && error.response.status < 500 && error.response.status !== 429
    throw refused ? error : new McpSaveOutcomeUnknownError()
  }
  return entryId
}

/** The server may have been stored with these tokens, so they must not be ended. */
export class McpSaveOutcomeUnknownError extends Error {
  constructor() {
    super('The MCP server may have been saved')
    this.name = 'McpSaveOutcomeUnknownError'
  }
}
