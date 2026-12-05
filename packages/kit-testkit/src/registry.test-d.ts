/**
 * The type registrations this package's own typecheck compiles against, in place of an app's
 * `src/env.ts`: without them kit-core's carriers fall back to kit-core's schema and config, and
 * this package's reads of its own tables and keys through them fail. Test-only: no entry exports
 * it, and an app's program never loads it.
 */
import type { AgentsConfig } from '@rocketflare/kit-agents/config'
import type { AgentRunEnv } from '@rocketflare/kit-agents/definition'
import type { McpConfig } from '@rocketflare/kit-mcp/config'
import type { McpSchema } from '@rocketflare/kit-mcp/internal/database'

declare module '@rocketflare/kit-core/db/client' {
  interface DatabaseRegistry {
    schema: McpSchema
  }
}

declare module '@rocketflare/kit-core/config/registry' {
  interface ConfigRegistry {
    config: McpConfig & AgentsConfig
  }
}

declare module '@rocketflare/kit-contracts/registry/registry' {
  interface KitRegistry {
    bindings: AgentRunEnv
  }
}
