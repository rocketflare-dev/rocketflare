/**
 * kit-mcp's config slice: how long a connection lives, how long the call log is kept, and the
 * per-minute call caps.
 *
 * The app composes it in its `src/config.ts`. `McpConfig` is this slice's keys and those of the
 * packages below it: what a kit-mcp function reads.
 */

import type { CoreConfig } from '@rocketflare/kit-core/config'
import { configSlice, type SliceConfig } from '@rocketflare/kit-core/config/build'
import { optionalPositiveInt } from '@rocketflare/kit-core/config/internal/vars'

export const mcpConfig = configSlice({
  /**
   * The MCP server (`/mcp`, when the deployment ships the `mcp` feature). A connection lapses
   * after `MCP_GRANT_IDLE_DAYS` without a call or `MCP_GRANT_MAX_DAYS` after it was made, whichever
   * comes first; the call log keeps `MCP_CALL_RETENTION_DAYS`. Tool calls are capped per minute
   * per connection, per person in an organisation (across all their connections) and per
   * organisation — over a cap the call answers a tool error the client's model can read, never a
   * 429 that some clients treat as a dead server. The person's cap is twice one connection's, so
   * someone running two clients at once is not slowed, and a fifth of the organisation's, so no
   * single member can spend its whole minute.
   */
  MCP_GRANT_IDLE_DAYS: optionalPositiveInt(30),
  MCP_GRANT_MAX_DAYS: optionalPositiveInt(90),
  MCP_CALL_RETENTION_DAYS: optionalPositiveInt(90),
  MCP_CALLS_PER_GRANT_PER_MINUTE: optionalPositiveInt(60),
  MCP_CALLS_PER_USER_PER_MINUTE: optionalPositiveInt(120),
  MCP_CALLS_PER_TENANT_PER_MINUTE: optionalPositiveInt(600),
})

/** This slice's keys alone, as they parse. */
export type McpSliceConfig = SliceConfig<typeof mcpConfig>

/** What a kit-mcp function reads: this slice and the slices of the packages below it. */
export type McpConfig = CoreConfig & McpSliceConfig
