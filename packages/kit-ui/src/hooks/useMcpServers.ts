/**
 * AI tool connections (remote MCP servers, `/api/integrations/mcp/*`): the organisation's rule, the
 * servers the reader may use (every one for an admin), a server's tools with each one's choice,
 * and its connections. Every write refetches what the screens read; a write's error is toasted by
 * the client, and a success shows in the page, never in a toast.
 */
import type {
  AddIntegrationMcpServerRequest,
  IntegrationMcpMyToolsResponse,
  IntegrationMcpServerPolicy,
  IntegrationMcpServerToolsResponse,
  McpToolsCacheMinutes,
  StartIntegrationMcpConnectionRequest,
  UpdateIntegrationMcpMyToolsRequest,
  UpdateIntegrationMcpServerRequest,
  UpdateIntegrationMcpToolsRequest,
} from '@rocketflare/kit-contracts/integrations'
import {
  addIntegrationMcpServerRoute,
  getIntegrationMcpPolicyRoute,
  listIntegrationConnectionsRoute,
  listIntegrationMcpMyToolsRoute,
  listIntegrationMcpServersRoute,
  listIntegrationMcpToolsRoute,
  refreshIntegrationMcpToolsRoute,
  removeIntegrationMcpServerRoute,
  resetIntegrationMcpMyToolsRoute,
  startIntegrationMcpConnectionRoute,
  updateIntegrationMcpMyToolsRoute,
  updateIntegrationMcpPolicyRoute,
  updateIntegrationMcpServerRoute,
  updateIntegrationMcpToolsRoute,
} from '@rocketflare/kit-contracts/routes/integrations'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { queryKeys } from '../api/query-keys'
import { callRoute } from '../api/route-call'

function useRefetch() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: queryKeys.integrations.all })
}

/** The remote MCP servers the reader may use (every one, for an admin). */
export function useIntegrationMcpServers(enabled = true) {
  return useQuery({
    queryKey: queryKeys.integrations.mcpServers,
    queryFn: () => callRoute(listIntegrationMcpServersRoute, {}),
    enabled,
  })
}

/** The organisation's rule: which servers may be added and used. No row on the server is `off`. */
export function useMcpPolicy(enabled = true) {
  return useQuery({
    queryKey: queryKeys.integrations.mcpPolicy,
    queryFn: () => callRoute(getIntegrationMcpPolicyRoute, {}),
    enabled,
  })
}

export function useUpdateMcpPolicy() {
  const refetch = useRefetch()
  return useMutation({
    mutationFn: (mcpServers: IntegrationMcpServerPolicy) =>
      callRoute(updateIntegrationMcpPolicyRoute, { body: { mcpServers } }),
    onSuccess: refetch,
  })
}

/** How long a server's list of tools is kept, the rest of the organisation's rule left as it is. */
export function useUpdateMcpToolsCache() {
  const refetch = useRefetch()
  return useMutation({
    mutationFn: (toolsCacheMinutes: McpToolsCacheMinutes) =>
      callRoute(updateIntegrationMcpPolicyRoute, { body: { toolsCacheMinutes } }),
    onSuccess: refetch,
  })
}

/** The connections to servers: `all` an admin's view of every one, `mine` the reader's own. */
export function useMcpServerConnections(owner: 'all' | 'mine', enabled = true) {
  return useQuery({
    queryKey: queryKeys.integrations.mcpConnections(owner),
    queryFn: () =>
      callRoute(listIntegrationConnectionsRoute, {
        query: { owner, integrationId: 'mcp', page: 1, pageSize: 200 },
      }),
    enabled,
  })
}

export function useAddMcpServer() {
  const refetch = useRefetch()
  return useMutation({
    mutationFn: (body: AddIntegrationMcpServerRequest) =>
      // The form words each refusal itself, beside the field it is about.
      callRoute(addIntegrationMcpServerRoute, { body }, { showErrorToast: false }),
    onSuccess: refetch,
  })
}

/**
 * Change a server's name, address or sign-in. A new address or sign-in signs everyone out of it
 * and clears its tools, so every integrations query is fetched again.
 */
export function useUpdateMcpServer(
  serverId: string,
  /** The form shows each refusal itself, beside the field it is about; a switch has no such place. */
  { showErrorToast = false }: { showErrorToast?: boolean } = {}
) {
  const refetch = useRefetch()
  return useMutation({
    mutationFn: (body: UpdateIntegrationMcpServerRequest) =>
      callRoute(
        updateIntegrationMcpServerRoute,
        { params: { id: serverId }, body },
        { showErrorToast }
      ),
    onSuccess: refetch,
  })
}

export function useRemoveMcpServer() {
  const refetch = useRefetch()
  return useMutation({
    mutationFn: (serverId: string) =>
      callRoute(removeIntegrationMcpServerRoute, { params: { id: serverId } }),
    onSuccess: refetch,
  })
}

/** Connect to a remote MCP server: a key or no sign-in connects at once, a sign-in answers a URL. */
export function useConnectMcpServer() {
  const refetch = useRefetch()
  return useMutation({
    mutationFn: (args: { serverId: string; body: StartIntegrationMcpConnectionRequest }) =>
      callRoute(startIntegrationMcpConnectionRoute, {
        params: { id: args.serverId },
        body: args.body,
      }),
    onSuccess: refetch,
  })
}

/**
 * A server's tools with each one's choice. Read only when `enabled`: the server answers 409 while
 * the organisation's setting is off, which the screen never asks about.
 */
export function useMcpServerTools(serverId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.integrations.mcpTools(serverId),
    queryFn: () => callRoute(listIntegrationMcpToolsRoute, { params: { id: serverId } }),
    enabled,
  })
}

/** "Check for new tools": ask the service for its list now. The answer replaces the cached list. */
export function useRefreshMcpTools(serverId: string) {
  const queryClient = useQueryClient()
  const refetch = useRefetch()
  return useMutation({
    mutationFn: () => callRoute(refreshIntegrationMcpToolsRoute, { params: { id: serverId } }),
    onSuccess: (answer: IntegrationMcpServerToolsResponse) => {
      queryClient.setQueryData(queryKeys.integrations.mcpTools(serverId), answer)
      return refetch()
    },
  })
}

/**
 * Set tools to Always allow, Needs approval or Off (a group in one request), and override what they
 * do. The answer is the whole list again.
 */
export function useUpdateMcpTools(serverId: string) {
  const queryClient = useQueryClient()
  const refetch = useRefetch()
  return useMutation({
    mutationFn: (body: UpdateIntegrationMcpToolsRequest) =>
      callRoute(updateIntegrationMcpToolsRoute, { params: { id: serverId }, body }),
    onSuccess: (answer: IntegrationMcpServerToolsResponse) => {
      queryClient.setQueryData(queryKeys.integrations.mcpTools(serverId), answer)
      return refetch()
    },
  })
}

/**
 * The tools of the reader's own connection: each one's organisation choice, their own
 * and what applies. Read only when `enabled`; a connection that is not theirs answers 404, which
 * the screen never asks about and does not toast.
 */
export function useMyMcpTools(connectionId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.integrations.mcpMyTools(connectionId),
    queryFn: () =>
      callRoute(
        listIntegrationMcpMyToolsRoute,
        { params: { id: connectionId } },
        { showErrorToast: false }
      ),
    enabled,
  })
}

/** Choose for the reader's own account, or `null` back to the organisation's choice. */
export function useUpdateMyMcpTools(connectionId: string) {
  const queryClient = useQueryClient()
  const refetch = useRefetch()
  return useMutation({
    mutationFn: (body: UpdateIntegrationMcpMyToolsRequest) =>
      callRoute(updateIntegrationMcpMyToolsRoute, { params: { id: connectionId }, body }),
    onSuccess: (answer: IntegrationMcpMyToolsResponse) => {
      queryClient.setQueryData(queryKeys.integrations.mcpMyTools(connectionId), answer)
      return refetch()
    },
  })
}

/** Every tool of the reader's own connection back to the organisation's choice. */
export function useResetMyMcpTools(connectionId: string) {
  const queryClient = useQueryClient()
  const refetch = useRefetch()
  return useMutation({
    mutationFn: () => callRoute(resetIntegrationMcpMyToolsRoute, { params: { id: connectionId } }),
    onSuccess: (answer: IntegrationMcpMyToolsResponse) => {
      queryClient.setQueryData(queryKeys.integrations.mcpMyTools(connectionId), answer)
      return refetch()
    },
  })
}
