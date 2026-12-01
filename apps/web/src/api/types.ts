/**
 * Hono typing: bindings come from `wrangler types` (`Cloudflare.Env` in
 * worker-configuration.d.ts), variables are declared once here, and every `Hono` instance is
 * `Hono<AppEnv>` via `utils/routes/router.ts`. No `declare module 'hono'` augmentation.
 */
import type { GroupRef } from '@rocketflare/shared/groups'
import type { AppAbility } from '@rocketflare/shared/permissions'
import type { MembershipRole } from '@rocketflare/shared/tenants'
import type { Context } from 'hono'
import type { PinoLogger } from 'hono-pino'
import type { AppConfig, EmailBinding } from '../config'
import type { Database } from '../db/client'
import type { User } from '../db/schema'
import type { DomainRoles } from '../permissions/domains'
import type { Tracer } from './observability/tracer'

declare global {
  namespace Cloudflare {
    /**
     * `AI` is declared here as well as by `wrangler types` so that the type exists in BOTH toml
     * states: a copy that removes `[ai]` from both tomls (the zero-spend switch) regenerates a
     * `worker-configuration.d.ts` with no `AI`, and every `c.env` handed to an `AiEnv` slice would
     * then fail TypeScript's weak-type check (TS2559). With `[ai]` present the two declarations are
     * identical and merge. The runtime value is absent there, and locally under
     * `DEV_WORKERS_AI=off` (`scripts/lib/dev-ai.mjs`) — read it only through `AiEnv` (`AI?`) and
     * `services/ai/resolve.ts`.
     */
    interface Env {
      AI: Ai
    }
  }
}

/**
 * What `authMiddleware` sets. Read ONLY through `withAuthAndDb` in routes and the
 * helpers in `middleware/permissions.ts`. `tenantId`/`tenantUser` are null for a user with no
 * membership (pending approval) — routes that need a tenant get 403 `no_tenant` before they run.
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
  isGlobalAdmin: boolean
  /** Feature flags on for the active tenant → `can('access', 'Feature:<f>')`. */
  features: string[]
  /**
   * The groups this person belongs to IN THE ACTIVE TENANT — empty without a membership.
   * Read it through `accessScopeOf(auth)` (`services/access.ts`) rather than directly: visibility
   * is a SQL predicate, never a CASL condition.
   */
  groups: GroupRef[]
  /**
   * The person's role per unit where a domain grant raised it above `tenantUser.role` (absent =
   * the tenant role; `{}` with no grants). Read through `unitRoleOf` / `isAdminLevel(auth, unit)`.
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

/**
 * The generated `Cloudflare.Env` plus the two bindings the tomls ship without, so `wrangler
 * types` omits them: `HYPERDRIVE` (`DATABASE_DRIVER = "postgres"`) and the `send_email` binding
 * `EMAIL` (`EMAIL_SENDER = "cloudflare"`). A copy on either has it. Optional either way.
 */
export type AppBindings = Cloudflare.Env & { HYPERDRIVE?: Hyperdrive; EMAIL?: EmailBinding }

export interface AppVariables {
  /** Validated config — routes read this, never `c.env`. */
  config: AppConfig
  /** Per-request drizzle handle (owner connection). */
  db: Database
  /** Ends the request's DB client; the database middleware schedules it in `waitUntil`. */
  dbClose?: () => Promise<void>
  logger: PinoLogger
  requestId: string
  /** Per-request tracer: Langfuse batcher when keys are set, else no-op. Set by `tracerMiddleware`. */
  tracer: Tracer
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
   * alone). Only a route that has PROVED the content type may set it — `routes/files.ts` checks
   * `isEmbeddableMimeType(row.contentType)` — because framing is the app shell's one clickjacking
   * defence and a path allowlist would relax it for the `text/html` we deliberately download.
   */
  embeddable?: boolean
  /** The public CSP of a site host, set by `middleware/public-sites.ts`; applied on hits and misses. */
  publicSiteCsp?: string
}

export type AppEnv = { Bindings: AppBindings; Variables: AppVariables }
export type AppContext = Context<AppEnv>
