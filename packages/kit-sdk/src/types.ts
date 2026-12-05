/**
 * The plugin context family — the base every execution context extends, and the handful of
 * types a plugin must be able to NAME rather than receive.
 *
 * **Why this layer exists.** The documented plugin contract is "four published entries per plugin".
 * Without this layer a plugin reaches into dozens of core modules, some of them six relative
 * levels deep into `apps/web/tests/**`, because there is no other way to hand it a database
 * handle, a logger, a tenant id or a `guardPermission`.
 *
 * The fix is not a longer allow-list. Nearly every one of those symbols takes an execution
 * context as its FIRST argument — `guardPermission(c, …)`, `uuidParam(c, 'id')`, `nudge(realtime,
 * …)`, `enqueueJob(env.JOBS_QUEUE, …)` — so nearly every one is a method in waiting. Core injects
 * context in five places, and they disagree: `cfg` in `RouteContext` and `AgentContext`, `config` in `JobContext` and
 * `TaskContext`. This module names the family, and every context below standardises on `config`.
 *
 * **These are thin ADAPTERS over the core internal contexts, not the same objects.** That is
 * load-bearing twice over. It lets core internals move — rename a field, split a context, add one —
 * without moving a plugin's ground. And the adapter is the only place that names `cfg`, so the plugin
 * surface reads `config` without changing a core route.
 *
 * The adapter being the ONLY place core internals are named is also what makes the enforcement rule
 * (`packages/kit-testkit/src/fixtures/plugins.ts`) one sentence rather than a table: *a plugin imports only from
 * declared entries, and receives everything else as injected context.*
 */

import type { AgentsConfig } from '@rocketflare/kit-agents/config'
import type { AgentsSchema } from '@rocketflare/kit-agents/internal/database'
import type { KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import type { RegisteredBindings } from '@rocketflare/kit-contracts/registry/registry'
import type { AppConfig } from '@rocketflare/kit-core/config/registry'
import type { Database, DatabaseHandle } from '@rocketflare/kit-core/db/client'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import type { Actor } from '@rocketflare/kit-core/permissions/internal/actor'
import type { Platform } from '@rocketflare/kit-core/platform/types'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'

/**
 * The kit's registrations for a package compiled on its own, in place of an app's `src/env.ts`:
 * the kit tables a plugin's code can reach (`DatabaseRegistry.schema`, with the package's own
 * tables beside them) and the kit config it reads (`ConfigRegistry.config`). A plugin package's
 * `src/registry.test-d.ts` registers them (`pnpm plugin convert` writes it); an app never does, it
 * registers its own composition.
 */
export type KitSchema = AgentsSchema

/** The kit's config, for a package compiled on its own (`KitSchema`). */
export type KitConfig = AgentsConfig

/**
 * The five things every execution context carries, whatever invoked it.
 *
 * `config`, not `cfg` — one spelling across all seven contexts. The core `RouteContext` and
 * `AgentContext` say `cfg` internally; the adapters map
 * it, which is the whole point of there being adapters.
 */
export interface PluginContext {
  /**
   * The drizzle handle for THIS unit of work, and never a value to store: a request's client is
   * closed in `waitUntil` the moment the Response is returned, a job's in the consumer's
   * `finally`, and a Workflow step's when that step ends.
   */
  db: Database
  /** Validated config, including whatever this plugin's `SharedPlugin.config` added to the schema. */
  config: PluginConfig
  logger: PluginLogger
  /**
   * The Worker bindings. A plugin reads the ones its own `plugin.json` declares; reaching for a
   * core binding directly is usually the sign that a method is missing from this surface.
   */
  env: PluginBindings
  /**
   * The host's runtime capabilities (`src/platform/types.ts`): jobs, storage, realtime, models, the
   * run engine — the one the invocation that built this context holds, never one rebuilt from
   * `env`. Neutral: the same shape whatever the host runs on. Prefer the context's own methods
   * (`enqueue`, `nudge`, `storage()`) where one exists.
   */
  platform: PluginPlatform
  /**
   * The app's units — the kit's own, the installed plugins and the app's domains — as the
   * invocation that built this context was handed them (`kit.units`). The context's own methods
   * read it (`emit`, `features`, `memberCan`, the identity and knowledge helpers); a plugin rarely
   * needs it itself. Never a value to store.
   */
  units: PluginUnits
  /**
   * The app's contracts object (`kit.contracts`), handed in beside `units`: the job variants, agent
   * keys, feature registry and realtime events the context's own methods read. Never a value to
   * store.
   */
  contracts: KitContracts
  /**
   * Who this invocation acts for (`Actor`): the signed-in person on a request, the unit's system
   * actor in a cron task, an inbound email, an event delivery or a Workflow step, the job's actor
   * in a job (its unit's system actor for an envelope that carries no stamp), the public on a
   * public mount and a plugin's sign-in. Read it; never build one.
   *
   * @deprecated No replacement: optional only so a context a plugin assembles by hand (a test's)
   * still compiles; every context the kit builds carries it. It becomes required with the plugin
   * majors.
   */
  actor?: Actor
}

// ---- Bare types a plugin NAMES rather than receives ----------------------------------------------

export type {
  StorageService,
  StoredObject,
  StoredObjectMeta,
} from '@rocketflare/kit-core/files/internal/storage'
/**
 * The types below are not obtained from a context, and that is not an oversight.
 *
 * They are the PARAMETER types of a plugin's own internal service functions — the `(db, tenantId,
 * …)` modules the core service rule asks for, which one plugin calls from a route, a job, a hook
 * and an agent tool alike. Such a function cannot take "whichever context this is"; it takes a
 * `Database` and a `Logger`. So they have to stay nameable standalone, from a declared entry.
 *
 * `Database` and `Logger` are the two the measurement actually found being imported for exactly
 * this reason. The other two are here because the same argument covers them.
 */
/**
 * Who a call acts for (`ctx.actor`): a person, a unit's system actor, or the public. Named so a
 * plugin's own function can take it and pass it on (`recordActivityAs(db, input, actor)`). Read
 * one from a context; never build one.
 */
export type { Actor, Database, DatabaseHandle, Logger }

/** What `ctx.config` is, named so a plugin's own function signature can take it. */
export type PluginConfig = AppConfig

/**
 * The four level methods, and deliberately no more.
 *
 * A request carries hono-pino's `PinoLogger` while a job, a cron task and a Workflow step carry a
 * plain pino `Logger`, and the two are NOT the same type — the request one has no `level`, `silent`
 * or `msgPrefix`. Typing the family as either would force a cast at one of the adapters, and a cast
 * in an adapter is exactly the kind of small lie this layer exists to avoid. Narrowing to what the
 * two genuinely share costs a plugin nothing: everything logs, nothing reconfigures a logger it did
 * not create.
 *
 * `child()` is absent for the same reason — the request logger is already bound to its request id,
 * and a plugin re-binding it would detach its lines from the request they belong to.
 */
export type PluginLogger = Pick<Logger, 'debug' | 'info' | 'warn' | 'error'>

/**
 * What `ctx.env` is, named for the same reason: the app's registered bindings (`src/env.ts`; on
 * Cloudflare, `Cloudflare.Env`), so a plugin reading its own binding sees the type it always did.
 */
export type PluginBindings = RegisteredBindings

/** What `ctx.platform` is, named for the same reason. */
export type PluginPlatform = Platform

/** What `ctx.units` is, named for the same reason. */
export type PluginUnits = readonly CoreUnit[]
