/**
 * Hono typing: bindings are `RegisteredBindings` from the kit's type registry — the app's own
 * binding type, registered by `src/env.ts` (on Cloudflare, `Cloudflare.Env` from `wrangler types`)
 * — so this file names no platform type. Variables are declared once here, and every `Hono`
 * instance is `Hono<AppEnv>` via `http/router.ts`. No `declare module 'hono'` augmentation.
 */

import type { GroupRef } from '@rocketflare/kit-contracts/org/groups'
import type { MembershipRole } from '@rocketflare/kit-contracts/org/tenants'
import type { KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import type { AppAbility } from '@rocketflare/kit-contracts/registry/permissions'
import type { RegisteredBindings } from '@rocketflare/kit-contracts/registry/registry'
import type { Context } from 'hono'
import type { PinoLogger } from 'hono-pino'
import type { AppConfig } from '../config/registry'
import type { Database, DatabaseHandle } from '../db/client'
import type { Tracer } from '../observability/internal/tracer'
import type { PersonActor } from '../permissions/internal/actor'
import type { DomainRoles } from '../permissions/internal/domains'
import type { DeferredWork } from '../platform/internal/deferred'
import type { Platform } from '../platform/types'
import type { User } from '../schema'
import type { CoreUnit } from '../units/units'

/**
 * What `authMiddleware` sets. Read ONLY through `withAuthAndDb` in routes and the
 * helpers in `http/middleware/internal/permissions.ts`. `tenantId`/`tenantUser` are null for a user
 * with no membership (pending approval) — routes that need a tenant get 403 `no_tenant` before they
 * run.
 */
export interface AuthContext {
  user: User
  /** The active tenant — the ONLY tenant id a query may filter by. */
  tenantId: string | null
  tenantUser: { role: MembershipRole } | null
  /** Resolved tenant summary for `tenantId`; null when there is no membership. */
  tenant: { id: string; name: string; slug: string } | null
  /**
   * The DB session row behind the cookie. Bearer (API-key) auth has no session row, so `id` is
   * `api-key:<keyId>` — `isApiKeySession(auth)` tells the two apart (select-tenant is cookie-only).
   */
  session: { id: string }
  /** Latest access request for the user's email — drives 403 `pending_approval` vs `no_tenant`. */
  accessRequestStatus: 'pending' | 'approved' | 'rejected' | null
  /** `buildAbility({ role, isGlobalAdmin, features })` for this request. */
  ability: AppAbility
  /**
   * Who is asking: the person the ability was built for, and by which credential (`via`). Set by
   * every kit build site (the cookie session, an API key, an MCP token); the request's
   * `platform.jobs` stamps it on every job it enqueues. Optional only so a hand-built auth context
   * (a test's) still compiles; the kit always sets it.
   */
  actor?: PersonActor
  isGlobalAdmin: boolean
  /** Feature flags on for the active tenant → `can('access', 'Feature:<f>')`. */
  features: string[]
  /** Features the platform has on here and the organisation's own admins turned off. */
  featuresOptedOut?: string[]
  /**
   * The groups this person belongs to IN THE ACTIVE TENANT — empty without a membership.
   * Read it through `accessScopeOf(auth)` (`permissions/internal/access.ts`) rather than directly:
   * visibility is a SQL predicate, never a CASL condition.
   */
  groups: GroupRef[]
  /**
   * The person's role per unit where a domain grant raised it above `tenantUser.role` (absent =
   * the tenant role; `{}` with no grants). Read through `unitRoleOf` / `seesAllRows(auth, unit)`.
   * Only a unit's own subjects follow it (`buildAbility`); every core check stays on the tenant
   * role. Never CASL-derived and never consulted for core subjects.
   */
  domainRoles: DomainRoles
  /**
   * The installed units (app domains and plugins) this person may open in the active tenant:
   * every one unless an admin restricted it to groups they are not in, or turned it off (the kill
   * switch, which closes it to admins too). Read like `features`, never through CASL. Every door
   * of a unit checks it: its mounts (404 `domain_unavailable`), the agent list, the tool list for
   * chat, agents and MCP, and (through the session) its nav and routes. `[]` with no tenant.
   */
  domains: string[]
  /**
   * The units where one of this person's groups holds a grant, of any role — what a run or thread
   * stamped `visibility: 'groups'` asks of its requester. Independent of the current access mode.
   */
  grantedDomains: string[]
}

export interface AppVariables {
  /** Validated config — routes read this, never `c.env`. */
  config: AppConfig
  /**
   * Per-request drizzle handle: the owner's until `authMiddleware` knows the organisation, then
   * that organisation's (`tenantDatabase`). `/api/admin/*` and public routes keep the owner's.
   */
  db: Database
  /** Ends the request's DB client; the database middleware schedules it in `waitUntil`. */
  dbClose?: () => Promise<void>
  /**
   * Opens ANOTHER handle with the request's opener (`kit.database`): `streamDatabase(c)` for a
   * stream, the tracer's span store. The caller closes it. Set by `databaseMiddleware`.
   */
  openDatabase?: () => DatabaseHandle
  /**
   * The work this request deferred (`platform/internal/deferred.ts`): `deferOrAwait` records every
   * promise here, and the database middleware closes `db` only once all of them have settled.
   */
  deferred?: DeferredWork
  logger: PinoLogger
  requestId: string
  /** Per-request tracer: Langfuse batcher when keys are set, else no-op. Set by `tracerMiddleware`. */
  tracer: Tracer
  /**
   * The runtime's capabilities (`src/platform/types.ts`), built per request by the app's
   * `platformMiddleware`. Read through `platformOf(c)` (`middleware/platform.ts`).
   */
  platform: Platform
  /**
   * The app's units, the kit's first (`kit.units`), set by `unitsMiddleware`. Read through
   * `unitsOf(c)` (`middleware/units.ts`).
   */
  units?: readonly CoreUnit[]
  /**
   * The app's contracts object (`kit.contracts`), set by `contractsMiddleware`. Read through
   * `contractsOf(c)` (`middleware/contracts.ts`).
   */
  contracts?: KitContracts
  /** Set by `authMiddleware`; absent on public routes. */
  auth?: AuthContext
  /**
   * The unit (plugin or app domain) whose mount is answering this request, stamped beside its
   * `authMiddleware` in `api/index.ts`; absent on a core route. `requestCtx` reads it for
   * `unitRole` / `isUnitAdmin`.
   */
  unitId?: string
  /**
   * Opt-in from ONE route: this response may be framed by a same-origin page
   * (`middleware/security-headers.ts` then relaxes `X-Frame-Options`/`frame-ancestors` for it
   * alone). Only a route that has PROVED the content type may set it — `routes/files.ts` sets it
   * from `openFile` (`@rocketflare/kit-core/files/files`), which checks
   * `isEmbeddableMimeType(row.contentType)` — because framing is the app shell's one clickjacking
   * defence and a path allowlist would relax it for the `text/html` we deliberately download.
   */
  embeddable?: boolean
  /** The public CSP of a site host, set by `middleware/public-sites.ts`; applied on hits and misses. */
  publicSiteCsp?: string
  /**
   * Send `Referrer-Policy: no-referrer`: the page a visitor's emailed link opens, whose URL holds
   * the link's token. It can only make the header stricter.
   */
  noReferrer?: true
}

export type AppEnv = { Bindings: RegisteredBindings; Variables: AppVariables }
export type AppContext = Context<AppEnv>
