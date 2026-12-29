/**
 * What the client and the token machinery are handed: the request's database and config, and the
 * seams a test replaces (`fetch`, `sleep`, `now`). One shape so `tokens.ts`, `client.ts`,
 * `acting.ts` and `tools.ts` agree on it.
 */
import type { Tracer } from '@rocketflare/kit-core/observability/internal/tracer'
import type { ValidatedJobs } from '@rocketflare/kit-core/platform/types'
import type { IntegrationsConfig } from '../config'
import type { IntegrationsDatabase } from '../internal/database'
import type { IntegrationUnit } from '../registry'
import type { McpLimits } from './mcp-transport'

/**
 * The state a connection moved to and why, for whoever notifies the people who can act
 * (`stateChangeNotifier` in `../notices.ts`). `healthy` is a recovery.
 */
export interface ConnectionStateChange {
  readonly tenantId: string
  readonly connectionId: string
  readonly integrationId: string
  readonly ownerType: 'org' | 'user'
  readonly ownerUserId: string | null
  readonly state: 'needs_reconnect' | 'error' | 'degraded' | 'healthy'
  readonly code: string
}

export interface ClientLimits {
  /** One request, per attempt. */
  readonly timeoutMs: number
  /** The most a response body may carry; past it the call fails and the body is dropped. */
  readonly maxResponseBytes: number
  /** A `Retry-After` longer than this is not waited for: the call fails `rate_limited`. */
  readonly maxRetryAfterMs: number
  /** Retries after a 429, each after its `Retry-After`. */
  readonly maxRateLimitRetries: number
  readonly maxRedirects: number
}

export const DEFAULT_CLIENT_LIMITS: ClientLimits = {
  timeoutMs: 30_000,
  maxResponseBytes: 10 * 1024 * 1024,
  maxRetryAfterMs: 30_000,
  maxRateLimitRetries: 2,
  maxRedirects: 5,
}

export interface ClientEnv {
  readonly db: IntegrationsDatabase
  readonly cfg: IntegrationsConfig
  readonly units: readonly IntegrationUnit[]
  readonly fetch?: typeof fetch
  /** Fetches a stale list of tools later (`tool-lists.ts`); without it the hourly check does. */
  readonly jobs?: ValidatedJobs | null
  readonly sleep?: (ms: number) => Promise<void>
  readonly now?: () => Date
  /** Starts a trace for a call made outside any active span (a route, a sync job). */
  readonly tracer?: Tracer
  readonly limits?: Partial<ClientLimits>
  /** A remote MCP server's exchanges (`mcp-transport.ts`): deadline, size cap, pages. */
  readonly mcpLimits?: Partial<McpLimits>
  /** Called when a call moves a connection to a worse state (`stateChangeNotifier` is what a caller hands here). */
  readonly onStateChange?: (change: ConnectionStateChange) => void | Promise<void>
}

export const sleepFor = (env: ClientEnv) =>
  env.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)))
