/**
 * Integrations: `GET /api/integrations` (one card per integration, with the organisation's and the
 * reader's own connections), connect, test, turn off, the installation's settings, and the platform
 * admin's counts. Every write refetches the overview, the one query the screens read. A write's
 * error is toasted by the client; a success shows in the card, never in a toast.
 */
import type {
  StartIntegrationConnectionRequest,
  UpdateIntegrationInstallationRequest,
  UpdateIntegrationMcpMyToolsRequest,
} from '@rocketflare/kit-contracts/integrations'
import { adminIntegrationCountsRoute } from '@rocketflare/kit-contracts/routes/admin'
import {
  disconnectIntegrationConnectionRoute,
  getIntegrationDeliveryRoute,
  getIntegrationOverviewRoute,
  listIntegrationDeliveriesRoute,
  listIntegrationOutboundDeliveriesRoute,
  listIntegrationOutboundRoute,
  listIntegrationWebhookEndpointsRoute,
  replayIntegrationDeliveryRoute,
  replayIntegrationOutboundDeliveryRoute,
  rotateIntegrationWebhookSecretRoute,
  startIntegrationConnectionRoute,
  testIntegrationConnectionRoute,
  updateIntegrationInstallationRoute,
  updateIntegrationOutboundRoute,
  updateMyIntegrationToolsRoute,
} from '@rocketflare/kit-contracts/routes/integrations'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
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

/** The reader's own choices for the tools of an account they connected; `null` back to the organisation's. */
export function useUpdateMyIntegrationTools() {
  const refetch = useRefetchOverview()
  return useMutation({
    mutationFn: (args: { integrationId: string; body: UpdateIntegrationMcpMyToolsRequest }) =>
      callRoute(updateMyIntegrationToolsRoute, {
        params: { integrationId: args.integrationId },
        body: args.body,
      }),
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

/**
 * What an integration received from its vendor, newest first, the first `size`. While one is still
 * being worked on the list is read again every few seconds, so a Replay settles on screen.
 */
export function useIntegrationDeliveries(integrationId: string, size: number, enabled = true) {
  return useQuery({
    queryKey: queryKeys.integrations.deliveries(integrationId, size),
    queryFn: () =>
      callRoute(listIntegrationDeliveriesRoute, {
        query: { integrationId, page: 1, pageSize: size },
      }),
    enabled,
    refetchInterval: query =>
      query.state.data?.items.some(i => i.status === 'received') ? 3000 : false,
    // Show more asks for a longer page: the rows shown stay while it loads.
    placeholderData: keepPreviousData,
  })
}

/** One delivery's thread, for the runs it started. */
export function useIntegrationDelivery(id: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.integrations.delivery(id),
    queryFn: () => callRoute(getIntegrationDeliveryRoute, { params: { id } }),
    enabled,
  })
}

/** Run a delivery again. The list is read again, so the row shows it working. */
export function useReplayIntegrationDelivery() {
  const refetch = useRefetchOverview()
  return useMutation({
    mutationFn: (id: string) => callRoute(replayIntegrationDeliveryRoute, { params: { id } }),
    onSuccess: refetch,
  })
}

/** The addresses an integration's vendor sends updates to, one per connection. */
export function useIntegrationWebhookEndpoints(integrationId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.integrations.endpoints(integrationId),
    queryFn: () => callRoute(listIntegrationWebhookEndpointsRoute, { query: { integrationId } }),
    enabled,
  })
}

/** A new secret for one address. The answer carries it once, when a person must paste it. */
export function useRotateIntegrationWebhookSecret() {
  const refetch = useRefetchOverview()
  return useMutation({
    mutationFn: (id: string) =>
      callRoute(rotateIntegrationWebhookSecretRoute, {
        params: { id },
        body: { overlapMinutes: 24 * 60 },
      }),
    onSuccess: refetch,
  })
}

/** The outbound webhooks an integration declares, with this organisation's switches. */
export function useIntegrationOutbound(integrationId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.integrations.outbound(integrationId),
    queryFn: () => callRoute(listIntegrationOutboundRoute, { query: { integrationId } }),
    enabled,
  })
}

/** The one thing an admin sets: a declared webhook on or off. */
export function useSetIntegrationOutbound() {
  const refetch = useRefetchOverview()
  return useMutation({
    mutationFn: (args: { integrationId: string; key: string; enabled: boolean }) =>
      callRoute(updateIntegrationOutboundRoute, {
        params: { integrationId: args.integrationId, key: args.key },
        body: { enabled: args.enabled },
      }),
    onSuccess: refetch,
  })
}

/** What an integration sent, newest first, the first `size`; read again while one is in flight. */
export function useIntegrationOutboundDeliveries(
  integrationId: string,
  size: number,
  enabled = true
) {
  return useQuery({
    queryKey: queryKeys.integrations.outboundDeliveries(integrationId, size),
    queryFn: () =>
      callRoute(listIntegrationOutboundDeliveriesRoute, {
        query: { integrationId, page: 1, pageSize: size },
      }),
    enabled,
    refetchInterval: query =>
      query.state.data?.items.some(i => i.status === 'pending') ? 3000 : false,
    // Show more asks for a longer page: the rows shown stay while it loads.
    placeholderData: keepPreviousData,
  })
}

/** Send one delivery again. The log and the lines are read again. */
export function useReplayIntegrationOutboundDelivery() {
  const refetch = useRefetchOverview()
  return useMutation({
    mutationFn: (id: string) =>
      callRoute(replayIntegrationOutboundDeliveryRoute, { params: { id } }),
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
