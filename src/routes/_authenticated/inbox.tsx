import { createFileRoute } from '@tanstack/react-router'
import { NotificationCenterPage } from '../../features/notifications'

type InboxTab = 'all' | 'todo' | 'history' | 'grants'
const INBOX_TABS: InboxTab[] = ['all', 'todo', 'history', 'grants']

interface InboxSearch {
  tab?: InboxTab
  review?: string
}

export const Route = createFileRoute('/_authenticated/inbox')({
  validateSearch: (search: Record<string, unknown>): InboxSearch => {
    const validated: InboxSearch = {}
    const tab = search.tab
    if (typeof tab === 'string' && (INBOX_TABS as string[]).includes(tab)) {
      validated.tab = tab as InboxTab
    }
    if (typeof search.review === 'string' && search.review) {
      validated.review = search.review
    }
    return validated
  },
  component: InboxRoute,
})

function InboxRoute() {
  const { tab, review } = Route.useSearch()
  return <NotificationCenterPage initialSegment={tab} initialReviewSubmissionId={review} />
}
