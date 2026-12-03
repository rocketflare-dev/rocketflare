/**
 * An AI client's consent (`/consent?request=<id>`): the request's details, read once and never
 * retried (an unknown or used request is simply not valid), and the decision — Approve with the
 * organisation chosen, or Deny with none — whose answer is where the browser goes next.
 */
import {
  type ConsentDetails,
  consentDecisionResponseSchema,
  consentDetailsSchema,
} from '@rocketflare/kit-contracts/oauth'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { api } from '../api/api-client'
import { queryKeys } from '../api/query-keys'
import { hardNavigate } from '../navigation/navigation'

export function useConsentDetails(requestId: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.oauthConsent.detail(requestId),
    queryFn: () => api.get(`/oauth/consent/${requestId}`, { schema: consentDetailsSchema }),
    enabled,
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  })
}

export function useConsentDecision(details: ConsentDetails) {
  const { organisations } = details
  const [tenantId, setTenantId] = useState(organisations[0]?.id ?? '')
  const [phase, setPhase] = useState<'idle' | 'working' | 'failed'>('idle')
  useEffect(() => {
    if (!organisations.some(o => o.id === tenantId)) setTenantId(organisations[0]?.id ?? '')
  }, [organisations, tenantId])
  const chosen = organisations.find(o => o.id === tenantId)

  const decide = async (approve: boolean) => {
    setPhase('working')
    try {
      const { redirectTo } = await api.post(
        '/oauth/consent',
        approve
          ? { requestId: details.requestId, approve: true, tenantId }
          : { requestId: details.requestId, approve: false },
        { schema: consentDecisionResponseSchema }
      )
      hardNavigate(redirectTo)
    } catch {
      setPhase('failed')
    }
  }

  return { tenantId, setTenantId, chosen, phase, decide }
}
