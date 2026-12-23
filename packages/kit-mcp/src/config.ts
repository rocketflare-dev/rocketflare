/**
 * kit-mcp's config slice: whether an organisation starts with the server on, how long a connection
 * lives, how long the call log is kept, and the per-minute call caps.
 *
 * The app composes it in its `src/config.ts`: `mcpConfig`, or `createMcpConfig(defaults)` for its
 * own defaults. `McpConfig` is this slice's keys and those of the packages below it: what a
 * kit-mcp function reads.
 */

import type { CoreConfig } from '@rocketflare/kit-core/config'
import { configSlice, type SliceConfig } from '@rocketflare/kit-core/config/build'
import { optionalBoolean, optionalPositiveInt } from '@rocketflare/kit-core/config/internal/vars'

/** The app's own defaults for kit-mcp's keys; a deployment's `[vars]` still override them. */
export interface McpConfigDefaults {
  /** `MCP_ENABLED_DEFAULT` when the env sets none. Absent, false. */
  readonly MCP_ENABLED_DEFAULT?: boolean
}

/** kit-mcp's slice with the app's defaults, in place of `mcpConfig` in the app's `src/config.ts`. */
export function createMcpConfig(defaults: McpConfigDefaults = {}) {
  return configSlice({
    /**
     * Whether the MCP server is on in an organisation whose admins have never saved Settings → MCP server.
     * Once they save, their choice holds; until then, changing this changes theirs.
     */
    MCP_ENABLED_DEFAULT: optionalBoolean(defaults.MCP_ENABLED_DEFAULT ?? false),
    /**
     * The MCP server (`/mcp`, when the deployment ships the `mcp` feature). A connection lapses
     * after `MCP_GRANT_IDLE_DAYS` without a call or `MCP_GRANT_MAX_DAYS` after it was made,
     * whichever comes first; the call log keeps `MCP_CALL_RETENTION_DAYS`. Tool calls are capped
     * per minute per connection, per person in an organisation (across all their connections) and
     * per organisation — over a cap the call answers a tool error the client's model can read,
     * never a 429 that some clients treat as a dead server. The person's cap is twice one
     * connection's, so someone running two clients at once is not slowed, and a fifth of the
     * organisation's, so no single member can spend its whole minute.
     */
    MCP_GRANT_IDLE_DAYS: optionalPositiveInt(30),
    MCP_GRANT_MAX_DAYS: optionalPositiveInt(90),
    MCP_CALL_RETENTION_DAYS: optionalPositiveInt(90),
    MCP_CALLS_PER_GRANT_PER_MINUTE: optionalPositiveInt(60),
    MCP_CALLS_PER_USER_PER_MINUTE: optionalPositiveInt(120),
    MCP_CALLS_PER_TENANT_PER_MINUTE: optionalPositiveInt(600),
  })
}

/** kit-mcp's slice with the kit's defaults: the server off in an organisation until it turns it on. */
export const mcpConfig = createMcpConfig()

/** This slice's keys alone, as they parse. */
export type McpSliceConfig = SliceConfig<typeof mcpConfig>

/** What a kit-mcp function reads: this slice and the slices of the packages below it. */
export type McpConfig = CoreConfig & McpSliceConfig
