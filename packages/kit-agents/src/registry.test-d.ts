/**
 * The type registrations this package's own typecheck compiles against, in place of an app's
 * `src/env.ts`: without them kit-core's carriers fall back to kit-core's schema and config, and
 * this package's reads of its own tables and keys through them fail. Test-only: no entry exports
 * it, and an app's program never loads it.
 */
import type { AgentsConfig } from './config'
import type { AgentsSchema } from './internal/database'

declare module '@rocketflare/kit-core/db/client' {
  interface DatabaseRegistry {
    schema: AgentsSchema
  }
}

declare module '@rocketflare/kit-core/config/registry' {
  interface ConfigRegistry {
    config: AgentsConfig
  }
}
