import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { consentQueryKey } from '../../shared/api/consents-api'
import { useRouterState } from '@tanstack/react-router'
import { useAuthStore, clientSessionGenerationMatches } from '../auth'
import { analytics } from '../../shared/lib/analytics'
import { isAnalyticsPaused } from '../../shared/lib/analytics-pause'
import { useConsents, useAnalyticsPaused } from './use-consents'

export function ConsentRuntime() {
  const consents = useConsents()
  const queryClient = useQueryClient()
  const paused = useAnalyticsPaused(consents.userId)
  const accessToken = useAuthStore(state => state.accessToken)
  const routeId = useRouterState({ select: state => state.matches.at(-1)?.routeId ?? '__root__' })
  // The route template stays the same between entries/vaults; any location change counts as activity.
  const locationHref = useRouterState({ select: state => state.location.href })
  const consent = consents.data?.consents.find(value => value.purpose === 'product_analytics')
  const granted = consent?.status === 'granted' && !!consent.currentNotice
    && consent.noticeVersion === consent.currentNotice.version
  const deadline = (consents.data?.observedAt ?? 0) + (consents.data?.maxAgeSeconds ?? 0) * 1000
  const lastDemandRead = useRef(0)

  useEffect(() => {
    const userId = consents.userId
    const generation = consents.data?.generation
    if (!consents.sessionAllowed || !userId || !accessToken || consents.isError || consents.invalidated || !granted || paused
      || generation === undefined || !clientSessionGenerationMatches(generation)) {
      analytics.reset()
      return
    }
    const snapshot = consents.data
    const queryKey = consentQueryKey(userId, consents.locale)
    analytics.authorize(userId, deadline, () => {
      const current = queryClient.getQueryState(queryKey)
      return current?.status === 'success' && current.data === snapshot && !current.isInvalidated
        && useAuthStore.getState().userId === userId && !!useAuthStore.getState().accessToken
        && clientSessionGenerationMatches(generation) && !isAnalyticsPaused(userId)
    })
  }, [consents.sessionAllowed, consents.userId, accessToken, consents.isError, consent, granted, paused, deadline, consents.data, consents.invalidated, consents.locale, queryClient])

  // No timer renews consent: an expired grant is re-read only on navigation, at
  // most once per maxAge, so an idle tab makes no consent requests. Capture stays
  // off until that fresh read re-authorizes it.
  const { refetch, isFetching } = consents
  const maxAgeMs = (consents.data?.maxAgeSeconds ?? 0) * 1000
  useEffect(() => {
    const now = Date.now()
    if (!consents.sessionAllowed || !consents.data || isFetching || now < deadline || now - lastDemandRead.current < maxAgeMs) return
    lastDemandRead.current = now
    void refetch()
    // Navigation is the activity signal; other dependency changes must not start a read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locationHref])

  useEffect(() => {
    if (consents.sessionAllowed) analytics.pageview(routeId)
  }, [consents.sessionAllowed, routeId, consent?.activationRevision, granted, paused])

  useEffect(() => {
    const suspend = () => analytics.reset()
    window.addEventListener('offline', suspend)
    window.addEventListener('pagehide', suspend)
    return () => { window.removeEventListener('offline', suspend); window.removeEventListener('pagehide', suspend); analytics.reset() }
  }, [])
  return null
}
