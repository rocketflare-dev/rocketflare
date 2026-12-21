/**
 * The type registrations this package's own typecheck compiles against, in place of an app's
 * `src/env.ts`: the kit's schema and config (the SDK's names for them), the examples' tables beside
 * the kit's, and their contract units, so their job types, events, features and subjects are the
 * closed unions the code is written against. Test-only: no entry exports it, no example root holds
 * it (`pnpm examples add` never copies it), and an app never loads it.
 */
import type { KitConfig, KitSchema } from '@rocketflare/kit-sdk/types'
import type { exampleAgentsShared } from './example-agents/shared'
import type { exampleHrShared } from './example-hr/shared'
import type * as hrTables from './example-hr/web/db/schema'
import type { exampleSalesShared } from './example-sales/shared'
import type * as salesTables from './example-sales/web/db/schema'

declare module '@rocketflare/kit-core/db/client' {
  interface DatabaseRegistry {
    schema: KitSchema & typeof hrTables & typeof salesTables
  }
}

declare module '@rocketflare/kit-core/config/registry' {
  interface ConfigRegistry {
    config: KitConfig
  }
}

declare module '@rocketflare/kit-contracts/registry/registry' {
  interface KitRegistry {
    units: readonly [typeof exampleHrShared, typeof exampleSalesShared, typeof exampleAgentsShared]
  }
}
