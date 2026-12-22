/**
 * Integrations: `GET /api/integrations` (one card per integration, with the organisation's and the
 * reader's own connections), connect, test, turn off, the installation's settings, and the platform
 * admin's counts. Every write refetches the overview, the one query the screens read. A write's
 * error is toasted by the client; a success shows in the card, never in a toast.
 */
import type {
  StartIntegrationConnectionRequest,
  UpdateIntegrationInstallationRequest,
} from '@rocketflare/kit-contracts/integrations'
import { adminIntegrationCountsRoute } from '@rocketflare/kit-contracts/routes/admin'
import {
  disconnectIntegrationConnectionRoute,
  getIntegrationOverviewRoute,
  startIntegrationConnectionRoute,
  testIntegrationConnectionRoute,
  updateIntegrationInstallationRoute,
} from '@rocketflare/kit-contracts/routes/integrations'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { queryKeys } from '../api/query-keys'
import { callRoute } from '../api/route-call'

export function useIntegrationOverview(enabled = true) {
  return useQuery({
    queryKey: queryKeys.integrations.overview,
    queryFn: () => callRoute(getIntegrationOverviewRoute, {}),
    enabled,
  })
}

function useRefetchOverview() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: queryKeys.integrations.all })
}

/** Start or redo a connection: an API key connects at once, a sign-in answers a URL to go to. */
export function useConnectIntegration() {
  const refetch = useRefetchOverview()
  return useMutation({
    mutationFn: (args: { integrationId: string; body: StartIntegrationConnectionRequest }) =>
      callRoute(startIntegrationConnectionRoute, {
        params: { integrationId: args.integrationId },
        body: args.body,
      }),
    onSuccess: refetch,
  })
}

/** Run the health check now. The answer lands in the overview, so the card shows it. */
export function useTestIntegrationConnection() {
  const refetch = useRefetchOverview()
  return useMutation({
    mutationFn: (id: string) => callRoute(testIntegrationConnectionRoute, { params: { id } }),
    onSuccess: refetch,
  })
}

/** "Turn off": the credential is deleted, the connection and its data stay. */
export function useTurnOffIntegrationConnection() {
  const refetch = useRefetchOverview()
  return useMutation({
    mutationFn: (id: string) => callRoute(disconnectIntegrationConnectionRoute, { params: { id } }),
    onSuccess: refetch,
  })
}

export function useUpdateIntegrationInstallation() {
  const refetch = useRefetchOverview()
  return useMutation({
    mutationFn: (args: { integrationId: string; body: UpdateIntegrationInstallationRequest }) =>
      callRoute(updateIntegrationInstallationRoute, {
        params: { integrationId: args.integrationId },
        body: args.body,
      }),
    onSuccess: refetch,
  })
}

/** The platform admin's counts by state, across organisations (counts and ids only). */
export function useAdminIntegrationCounts() {
  return useQuery({
    queryKey: queryKeys.admin.integrations,
    queryFn: () => callRoute(adminIntegrationCountsRoute, {}),
  })
}
