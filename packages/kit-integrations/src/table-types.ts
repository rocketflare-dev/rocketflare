/**
 * The shapes the integrations tables keep in their `jsonb` columns: types only, importing nothing
 * but the contracts. A table file never imports a runtime module, even for a type: an app's
 * contracts reach the tables through `KitSchema` (`kit-sdk/types`), and would pull the client, the
 * registry and kit-ai into a program with no registered schema
 * (`apps/web/tests/kit-only/schema-imports.test.ts`). The modules that write these columns
 * (`client/mcp-transport.ts`, `client/mcp-oauth.ts`, `client/mcp-declared.ts`) re-export them.
 */
import type { IntegrationMcpTool } from '@rocketflare/kit-contracts/integrations'

export type McpEra = 'modern' | 'legacy'

/** What a server was found to speak, and when: kept on the server row. */
export interface McpProtocolRecord {
  readonly era: McpEra
  readonly version: string
  readonly checkedAt: string
}

/** The caching hints the last `tools/list` gave, and whose connection fetched it: kept on the row. */
export interface McpToolsCache {
  /** Null when the server gave none: the admin's refresh decides. */
  readonly ttlMs: number | null
  readonly cacheScope: 'public' | 'private' | null
  readonly connectionId: string | null
  /** Asked for again, or failed: not tried again before this. */
  readonly retryAt: string | null
}

/** What discovery found: everything the sign-in and every refresh are pinned to. */
export interface McpOAuthDiscovery {
  /** The RFC 8707 resource indicator: the protected resource's own identifier. */
  readonly resource: string
  readonly issuer: string
  readonly authorizationEndpoint: string
  readonly tokenEndpoint: string
  readonly revocationEndpoint: string | null
  readonly registrationEndpoint: string | null
  /** What to ask for: the challenge's `scope`, else the resource's `scopes_supported`. */
  readonly scopes: readonly string[]
  /** The server takes a client metadata document URL as a client id. */
  readonly clientIdMetadataDocument: boolean
  /**
   * The server says it names itself on the redirect back (RFC 9207
   * `authorization_response_iss_parameter_supported`): a redirect without `iss` is then refused.
   * Absent on a discovery stored before it was read, which counts as false.
   */
  readonly issParameterSupported?: boolean
  readonly discoveredAt: string
}

/** The last `tools/list` of a declared MCP integration, on its installation. */
export interface DeclaredMcpToolsCache {
  readonly tools: IntegrationMcpTool[]
  /** ISO time it was fetched. */
  readonly fetchedAt: string
  /** The server's `ttlMs`, kept as it said: the organisation's setting decides (`client/tool-lists.ts`). */
  readonly ttlMs: number | null
  /** Asked for again: not asked again before this. */
  readonly retryAt?: string
}

/** The same for an integration with several servers: each one's own list, by its key. */
export interface DeclaredMcpServersCache {
  readonly servers: Readonly<Record<string, DeclaredMcpToolsCache>>
  readonly retryAt?: string
}
