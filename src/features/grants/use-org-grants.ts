import { useQuery } from '@tanstack/react-query'
import { getOrgGrants, type GetOrgGrantsParams, type OrgGrant, type OrgGrantPage } from './api/org-grants-api'
import { ORG_GRANTS_QUERY_KEY } from './query-keys'

/**
 * Org-wide grants list (all statuses) for the Approvals right panel. Filters
 * live in the query key so each filter combination caches independently.
 *
 * `enabled` gates the fetch on the GrantManage permission so users without it
 * never trigger a 403. Shares the `['grants',…]` tree, so SignalR grant
 * lifecycle invalidations refresh it live.
 */
export function useOrgGrants(params: GetOrgGrantsParams = {}, enabled = true) {
  return useQuery({
    queryKey: [...ORG_GRANTS_QUERY_KEY, params] as const,
    queryFn: () => getOrgGrants(params),
    staleTime: 15_000,
    enabled,
  })
}

const LOCATE_MAX_PAGES = 20

/**
 * Finds a grant opened from a deep link when it is not on the first page of the
 * scoped list, following `nextCursor` for a bounded number of pages.
 */
export function useLocatedOrgGrant(
  params: GetOrgGrantsParams,
  grantId: string | undefined,
  firstPage: OrgGrantPage | undefined,
  enabled = true,
) {
  const missing = Boolean(grantId && firstPage?.nextCursor
    && !firstPage.items.some((grant) => grant.id === grantId))
  return useQuery({
    queryKey: [...ORG_GRANTS_QUERY_KEY, params, 'locate', grantId] as const,
    queryFn: async (): Promise<OrgGrant | null> => {
      let cursor = firstPage?.nextCursor ?? null
      for (let page = 0; cursor && page < LOCATE_MAX_PAGES; page++) {
        const next = await getOrgGrants({ ...params, cursor })
        const found = next.items.find((grant) => grant.id === grantId)
        if (found) return found
        cursor = next.nextCursor
      }
      return null
    },
    staleTime: 15_000,
    enabled: enabled && missing,
  })
}
