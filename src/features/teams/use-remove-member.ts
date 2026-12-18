import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  ORGANIZATION_MEMBERS_QUERY_KEY,
  requestOrganizationMemberRemoval,
} from '../../shared/api/organization-members-api'

export function useRemoveMember() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: requestOrganizationMemberRemoval,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ORGANIZATION_MEMBERS_QUERY_KEY }),
  })
}
