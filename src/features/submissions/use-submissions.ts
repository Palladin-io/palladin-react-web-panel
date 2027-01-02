import { useEffect, useMemo } from 'react'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  openSubmissionAsApprover,
  wipeApproverKeys,
  type AgentEntrySubmission,
  type AgentSubmissionPayload,
} from '../../shared/crypto/agent-submission'
import i18n from '../../shared/lib/i18n'
import { asMcpSubmission } from '../../shared/crypto/mcp-create'
import { useAuthStore } from '../auth'
import { GRANT_STATUS_ACTIVE, GRANT_TYPE_FULL, GRANT_TYPE_GRANULAR, getOrgGrants } from '../grants'
import { GRANT_MUTATION_INVALIDATION_KEYS } from '../grants/query-keys'
import { NOTIFICATIONS_QUERY_KEY } from '../notifications/notification-queries'
import { useMemberSyncStore } from '../vaults/sync/member-sync-store'
import {
  denySubmission,
  getSubmission,
  listSubmissions,
  restoreSubmission,
  type ApproveSubmissionResponse,
  type SubmissionListItem,
  type SubmissionListState,
} from './api/submissions-api'
import { loadOwnApproverKeys } from './approver-keys'
import { hostOf } from './submission-presentation'
import { approveAsNewEntry, approveAsUpdate, type ApproveAsNewEntryInput, type ApproveAsUpdateInput } from './submission-approval'
import { approveAsMcpServer, type ApproveAsMcpServerInput } from './mcp-submission-approval'
import { useCanReviewSubmissions } from './use-approver-keys'

export const SUBMISSIONS_QUERY_KEY = ['submissions'] as const
const SUBMISSION_REVIEW_QUERY_KEY = ['submission-review'] as const

export function useSubmissions(state: SubmissionListState) {
  const canReview = useCanReviewSubmissions()
  return useQuery({
    queryKey: [...SUBMISSIONS_QUERY_KEY, state],
    queryFn: () => listSubmissions(state),
    enabled: canReview,
    staleTime: 15_000,
  })
}

export interface OpenedSubmission {
  submission: AgentEntrySubmission
  payload: AgentSubmissionPayload
}

async function openSubmission(item: SubmissionListItem, signal: AbortSignal): Promise<OpenedSubmission> {
  const [detail, { keys, authority }] = await Promise.all([
    getSubmission(item.submissionId, signal),
    loadOwnApproverKeys(),
  ])
  try {
    const payload = await openSubmissionAsApprover(detail.submission, {
      organizationId: authority.organizationId,
      submissionId: item.submissionId,
      agentId: item.agentId,
      agentSigningKey: detail.agentSigningKey,
      approverKeys: keys,
    })
    // The core checked the payload against the submission contract before returning it.
    return { submission: detail.submission, payload: payload as unknown as AgentSubmissionPayload }
  } finally {
    wipeApproverKeys(keys)
  }
}

/**
 * Verifies and decrypts one pending or denied submission. Plaintext lives
 * only in this unlocked session's in-memory query, is dropped when the view
 * unmounts and is removed as soon as the Vault locks.
 */
export function useSubmissionReview(item: SubmissionListItem | undefined) {
  const sessionKey = useReviewSession()
  const generation = useAuthStore((state) => state.cryptoSessionGeneration)
  return useQuery(submissionReviewQuery(item, sessionKey, generation))
}

/** Website host of each verified submission, for its Inbox card. */
export function useSubmissionSites(items: readonly SubmissionListItem[]): ReadonlyMap<string, string> {
  return useOpenedSubmissionValues(items, ({ payload }) => asMcpSubmission(payload)?.content.server.host ?? hostOf(payload.content.url))
}

/** Entry name of each verified submission, for its Inbox card. */
export function useSubmissionLabels(items: readonly SubmissionListItem[]): ReadonlyMap<string, string> {
  return useOpenedSubmissionValues(items, ({ payload }) => payload.label)
}

/** Shares the review query, so plaintext follows the same in-memory lifetime. */
function useOpenedSubmissionValues(
  items: readonly SubmissionListItem[], select: (opened: OpenedSubmission) => string | null | undefined,
): ReadonlyMap<string, string> {
  const sessionKey = useReviewSession()
  const generation = useAuthStore((state) => state.cryptoSessionGeneration)
  const results = useQueries({
    queries: items.map((item) => submissionReviewQuery(item, sessionKey, generation)),
  })
  const signature = JSON.stringify(results.flatMap((result, index) => {
    const value = result.data && select(result.data)
    return value ? [[items[index].submissionId, value]] : []
  }))
  // Stable identity while the values are unchanged, so callers can memoize on it.
  return useMemo(() => new Map(JSON.parse(signature) as [string, string][]), [signature])
}

export interface McpSubmissionSummary { submissionId: string; name: string; host: string; toolCount: number; suggestedVaultId?: string }

/** What an Inbox card of a submitted MCP server shows, from its verified payload. */
export function useMcpSubmissionSummaries(items: readonly SubmissionListItem[]): readonly McpSubmissionSummary[] {
  const sessionKey = useReviewSession()
  const generation = useAuthStore((state) => state.cryptoSessionGeneration)
  return useQueries({
    queries: items.map((item) => submissionReviewQuery(item, sessionKey, generation)),
    combine: (results) => results.flatMap(({ data }): McpSubmissionSummary[] => {
      const payload = data && asMcpSubmission(data.payload)
      return payload ? [{
        submissionId: data.submission.submissionId, name: payload.label, host: payload.content.server.host, toolCount: payload.content.catalog.tools.length,
        suggestedVaultId: data.submission.target.suggestedVaultId,
      }] : []
    }),
  })
}

function useReviewSession() {
  const queryClient = useQueryClient()
  const sessionKey = useAuthStore((state) => state.privateKey)
  useEffect(() => {
    if (!sessionKey) queryClient.removeQueries({ queryKey: SUBMISSION_REVIEW_QUERY_KEY })
  }, [queryClient, sessionKey])
  return sessionKey
}

function submissionReviewQuery(item: SubmissionListItem | undefined, sessionKey: unknown, generation: number) {
  return {
    queryKey: [...SUBMISSION_REVIEW_QUERY_KEY, item?.submissionId, item?.approverKeyVersion, generation],
    queryFn: ({ signal }: { signal: AbortSignal }) => openSubmission(item!, signal),
    enabled: Boolean(sessionKey && item && (item.state === 'pending' || item.state === 'trashed')),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  }
}


export type ExistingAgentAccess = 'none' | 'full' | 'entry'

/** Active coverage for the Agent; a covered Entry gets no second grant. */
export function useExistingAgentAccess(agentId: string | undefined, vaultId: string | undefined, entryId?: string) {
  return useQuery({
    queryKey: ['grants', 'submission-coverage', agentId, vaultId, entryId ?? null],
    enabled: Boolean(agentId && vaultId),
    queryFn: async (): Promise<ExistingAgentAccess> => {
      let cursor: string | undefined
      do {
        const page = await getOrgGrants({ agentId, vaultId, status: GRANT_STATUS_ACTIVE, cursor, pageSize: 100 })
        if (page.items.some((grant) => grant.agentId === agentId && grant.vaultId === vaultId && grant.type === GRANT_TYPE_FULL)) {
          return 'full'
        }
        if (entryId && page.items.some((grant) => grant.agentId === agentId && grant.type === GRANT_TYPE_GRANULAR
          && grant.entryScopes.some((scope) => scope.entryId === entryId))) return 'entry'
        cursor = page.nextCursor ?? undefined
      } while (cursor)
      return 'none'
    },
  })
}

function useInvalidateAfterDecision() {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: SUBMISSIONS_QUERY_KEY })
    void queryClient.invalidateQueries({ queryKey: NOTIFICATIONS_QUERY_KEY })
  }
}

export function useApproveSubmission() {
  return useApproval((input: ({ kind: 'new' } & ApproveAsNewEntryInput) | ({ kind: 'update' } & ApproveAsUpdateInput)) =>
    input.kind === 'new' ? approveAsNewEntry(input) : approveAsUpdate(input))
}

export interface McpSubmissionDecision extends Pick<ApproveAsMcpServerInput, 'vaultId' | 'iconReference' | 'grant'> { item: SubmissionListItem }

/** The submission holds tokens or an API key, so the decision reads it from the review query instead of receiving it. */
export function useApproveMcpSubmission() {
  const queryClient = useQueryClient()
  return useApproval(async ({ item, ...decision }: McpSubmissionDecision) => {
    const { privateKey, cryptoSessionGeneration } = useAuthStore.getState()
    const opened = queryClient.getQueryData<OpenedSubmission>(submissionReviewQuery(item, privateKey, cryptoSessionGeneration).queryKey)
    const payload = privateKey && opened ? asMcpSubmission(opened.payload) : null
    if (!payload) throw new Error('The submission is not open')
    return approveAsMcpServer({
      ...decision, submissionId: item.submissionId, agentId: item.agentId, payload, keyLabel: i18n.t('mcp.review.keyName', { name: payload.label }),
    })
  })
}

function useApproval<T>(mutationFn: (input: T) => Promise<ApproveSubmissionResponse>) {
  const queryClient = useQueryClient()
  const invalidate = useInvalidateAfterDecision()
  const isLocked = useAuthStore((state) => state.privateKey === null)
  const mutation = useMutation({
    mutationFn,
    // The input of a password submission is plaintext: it goes with the dialog and with the key.
    gcTime: 0,
    onSuccess: () => {
      for (const queryKey of GRANT_MUTATION_INVALIDATION_KEYS) void queryClient.invalidateQueries({ queryKey })
      useMemberSyncStore.getState().retry()
    },
    onSettled: invalidate,
  })
  const { reset } = mutation
  useEffect(() => {
    if (isLocked) reset()
  }, [isLocked, reset])
  return mutation
}

export function useDenySubmission() {
  const invalidate = useInvalidateAfterDecision()
  return useMutation({ mutationFn: denySubmission, onSettled: invalidate })
}

export function useRestoreSubmission() {
  const invalidate = useInvalidateAfterDecision()
  return useMutation({ mutationFn: restoreSubmission, onSettled: invalidate })
}
