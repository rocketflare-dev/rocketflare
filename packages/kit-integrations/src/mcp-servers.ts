/**
 * The products of one declared integration: the MCP servers behind it, and what an organisation and an account allow of
 * them. A vendor may run one server per product under one sign-in (`defineIntegration({ kind: 'mcp',
 * servers })`): a person connects once, an admin turns each product on, and the sign-in asks only
 * for the permissions of those that are on. An integration with ordinary tools declares the same with
 * `products`, which have no address here. Pure: no database, no network.
 *
 * **One list of tools.** `defineIntegration` puts every server's tools on `mcp.tools` under
 * `<server>.<tool>` (`calendar.create_event`), the name an admin's choice is kept under, so the
 * choices, the schema checks and the model's names (`google_calendar_create_event`) work as they do
 * for an integration with one server, whose key here is null and whose tools keep their own names.
 */
import type {
  IntegrationMcpTool,
  IntegrationPolicy,
  IntegrationProductState,
} from '@rocketflare/kit-contracts/integrations'
import type { IntegrationDefinition, IntegrationProduct, McpIntegrationServer } from './define'
import type { DeclaredMcpServersCache, DeclaredMcpToolsCache } from './table-types'

export interface DeclaredMcpServer {
  /** Its key in `servers` or `products`; null for an integration that is one server. */
  readonly key: string | null
  /** Its short name on the integration's own screen ("Calendar"). */
  readonly name: string
  /** Its name in a sentence ("Google Calendar"). */
  readonly title: string
  readonly url: string | undefined
  readonly scopes: readonly string[]
  readonly permissions: readonly string[]
  readonly startsOn: boolean
}

type Policy = Pick<IntegrationPolicy, 'servers' | 'allowedDomains'> | undefined

/**
 * The servers of a declared MCP integration, or the products of one with ordinary tools, in the order
 * the code names them; none for any other.
 */
export function declaredServers(definition: IntegrationDefinition): DeclaredMcpServer[] {
  const { mcp, title, products } = definition
  const named = (
    entries: Readonly<Record<string, IntegrationProduct | Omit<McpIntegrationServer, 'tools'>>>
  ) =>
    Object.entries(entries).map(([key, entry]) => ({
      key,
      name: entry.title,
      title: `${title} ${entry.title}`,
      url: 'url' in entry ? entry.url : undefined,
      scopes: entry.scopes ?? [],
      permissions: entry.permissions ?? [],
      startsOn: entry.startsOn ?? true,
    }))
  if (products) return named(products)
  if (!mcp) return []
  if (!mcp.servers) {
    return [
      { key: null, name: title, title, url: mcp.url, scopes: [], permissions: [], startsOn: true },
    ]
  }
  return named(mcp.servers)
}

/** A server's tool as `mcp.tools`, the choices and the model's name have it. */
export function qualifiedTool(key: string | null, tool: string): string {
  return key === null ? tool : `${key}.${tool}`
}

/** The server a tool on `mcp.tools` is of, and its name there. */
export function serverOfTool(
  definition: IntegrationDefinition,
  name: string
): { readonly server: DeclaredMcpServer; readonly tool: string } | null {
  for (const server of declaredServers(definition)) {
    if (server.key === null) return { server, tool: name }
    if (name.startsWith(`${server.key}.`))
      return { server, tool: name.slice(server.key.length + 1) }
  }
  return null
}

/** Is this server on for an organisation: the admin's word, else where the code starts it. */
export function serverOn(server: DeclaredMcpServer, policy: Policy): boolean {
  if (server.key === null) return true
  const own = policy?.servers
  return own && Object.hasOwn(own, server.key) ? own[server.key] === true : server.startsOn
}

export function serversOn(definition: IntegrationDefinition, policy: Policy): DeclaredMcpServer[] {
  return declaredServers(definition).filter(s => serverOn(s, policy))
}

/** The permissions a sign-in asks for these servers, each once. */
export function scopesOf(servers: readonly DeclaredMcpServer[]): string[] {
  return [...new Set(servers.flatMap(s => s.scopes))]
}

/** Did the account give everything this server needs? The vendor's own list of what it granted. */
export function permits(row: { readonly scopes: readonly string[] }, server: DeclaredMcpServer) {
  return server.scopes.every(scope => row.scopes.includes(scope))
}

/**
 * May this organisation use the account a connection is to? Every account, until an admin names the
 * domains allowed; then only one the vendor named in them. An account with no domain (a personal
 * one, or one connected before the vendor was asked) is refused.
 */
export function accountAllowed(
  policy: Policy,
  account: { readonly accountDomain?: string | null } | null
): boolean {
  const domains = policy?.allowedDomains ?? []
  if (domains.length === 0) return true
  const domain = account?.accountDomain?.toLowerCase()
  return domain !== undefined && domains.includes(domain)
}

/** Each server's last list, by key. */
function listings(
  cache: DeclaredMcpToolsCache | DeclaredMcpServersCache | null
): Map<string | null, DeclaredMcpToolsCache> {
  if (!cache) return new Map()
  if ('servers' in cache) return new Map(Object.entries(cache.servers))
  return new Map([[null, cache]])
}

/** What the servers last listed, under the names of `mcp.tools`. */
export interface DeclaredListing {
  readonly tools: readonly IntegrationMcpTool[]
  /** One server's list as it was kept; undefined before the first. */
  readonly of: (key: string | null) => DeclaredMcpToolsCache | undefined
}

export function declaredListing(
  definition: IntegrationDefinition,
  cache: DeclaredMcpToolsCache | DeclaredMcpServersCache | null
): DeclaredListing {
  const kept = listings(cache)
  return {
    tools: declaredServers(definition).flatMap(({ key }) =>
      (kept.get(key)?.tools ?? []).map(tool => ({ ...tool, name: qualifiedTool(key, tool.name) }))
    ),
    of: key => kept.get(key),
  }
}

/** The products of an integration as the screens show them; undefined for one that has none. */
export function productStates(
  definition: IntegrationDefinition,
  policy: Policy,
  cache: DeclaredMcpToolsCache | DeclaredMcpServersCache | null
): IntegrationProductState[] | undefined {
  if (!definition.mcp?.servers && !definition.products) return undefined
  const listing = declaredListing(definition, cache)
  return declaredServers(definition).map(server => {
    const fetchedAt = listing.of(server.key)?.fetchedAt
    return {
      key: server.key as string,
      title: server.name,
      permissions: [...server.permissions],
      on: serverOn(server, policy),
      fetchedAt: fetchedAt ? new Date(fetchedAt) : null,
    }
  })
}
