/**
 * `PublicCtx` — what a plugin's PUBLIC route handler is handed: an admin-consent
 * callback, a webhook, a push endpoint. Anything a third party calls, which carries no session and
 * no API key.
 *
 * A public mount is `ServerPlugin.publicMounts`, at `/api/hooks/<plugin id>` and beneath it, and
 * the host mounts it with NO `authMiddleware` — every other global still applies (request id,
 * logger, config, security headers, the JSON body limit, CORS, cookie-only CSRF, the per-request
 * database, the tracer). The prefix is structural rather than conventional because it is what
 * keeps the unauthenticated surface ENUMERABLE: `packages/kit-testkit/checks/config/plugins.test.ts` refuses a public
 * mount anywhere else, and refuses an authed mount under `/api/hooks`. The one exception is
 * declared: a public OUTSIDE mount (`ServerPlugin.outsideMounts`, `access: 'public'`, with a
 * reason) at an exact path a vendor fixes, which the host guards and stamps exactly as it does a
 * public mount, so its handler gets this same context and `requireOn` reads the same switch.
 *
 * **There is no tenant here, and that is the point of the type.** A request to a public mount has
 * not proved who it is; the handler proves it — a `verifyState` token it minted, a `clientState`
 * it stored, a signature the provider sent — and only THEN knows which organisation the request is
 * about. So nothing on this context is bound to one, every method that needs one takes it, and the
 * database handle is the unscoped one a job gets. A query in a public handler is therefore always
 * `where tenant_id = <the id the handler just proved>`, never an ambient value.
 *
 * **The kill switch, once the tenant is proved.** The host cannot gate a public mount at its door,
 * because no organisation is known there. So a handler that has proved the tenant calls
 * `await ctx.requireOn(tenantId)`, which answers 404 `domain_unavailable` while this unit is
 * turned off for that organisation — and `memberCan` and every `identityFor(c, id).provision`
 * method that takes a `tenantId` already do it, so a consent callback or a SCIM call is refused
 * without a line of the plugin's. What a handler only verifies and enqueues is stopped anyway:
 * the job of a unit that is off is acknowledged without running, and an agent run is refused.
 *
 * Answer fast. A provider that sends webhooks usually wants a 2xx inside a few seconds and treats
 * a slow endpoint as a failing one (Microsoft Graph: 3 s), so the shape is verify → `enqueue` →
 * 202, with the real work in a job. That is the core rule — routes enqueue, never run.
 */

import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '@rocketflare/kit-core/http/errors'
import type { PublicSiteBinding } from '@rocketflare/kit-core/http/internal/public-site-hosts'
import { hostOf } from '@rocketflare/kit-core/http/middleware/host'
import { publicSiteBindingOf } from '@rocketflare/kit-core/http/middleware/internal/public-site-binding'
import {
  type PublicSiteVisitor,
  publicSiteVisitorOf,
} from '@rocketflare/kit-core/http/middleware/internal/public-site-visitor'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { makeDefer } from '@rocketflare/kit-core/http/route-helpers'
import type { AppContext } from '@rocketflare/kit-core/http/types'
import { DomainUnavailableError, isUnitOff } from '@rocketflare/kit-core/org/internal/domain-switch'
import { PUBLIC_ACTOR } from '@rocketflare/kit-core/permissions/internal/actor'
import type { Actions, Subjects } from './auth'
import { type BackgroundMethods, backgroundMethods } from './jobs'
import type { PluginContext } from './types'

/** The prefix every public mount lives under; the plugin's id is the next segment. */
export const PUBLIC_MOUNT_ROOT = '/api/hooks'

/**
 * The kit's reading of a public site's hosts var: each host, whose organisation it is and the site
 * it shows. `publicSiteHosts(config, 'SITES_HOSTS')` is for `publicSites.hosts`, a cron or an admin
 * route; a request on the site reads its own binding from `publicCtx(c).site`.
 */
export {
  type PublicSiteBinding,
  type PublicSiteHostProblem,
  type PublicSiteHostsResult,
  type PublicSiteTenant,
  publicSiteHosts,
} from '@rocketflare/kit-core/http/internal/public-site-hosts'
/** The signed-in person a public site answers (`publicCtx(c).visitor`): never staff. */
export type { PublicSiteVisitor } from '@rocketflare/kit-core/http/middleware/internal/public-site-visitor'
/**
 * Two headers a site's router sets for the kit, which removes both (`@rocketflare/kit-core/http/middleware/public-sites`):
 * a page's own additions to the public CSP; and the mark of an answer that depends on the visitor.
 */
export {
  PUBLIC_SITE_BY_VISITOR_HEADER,
  PUBLIC_SITE_PAGE_CSP_HEADER,
} from '@rocketflare/kit-core/http/middleware/public-sites'
/** The active tenant a binding names, or null: it is gone, suspended, or the config names none. */
export { resolvePublicSiteTenant } from '@rocketflare/kit-core/org/internal/public-site-tenant'

export interface PublicCtx extends PluginContext, BackgroundMethods {
  /** `APP_URL` — the origin a third party is told to call back, and to redirect a browser to. */
  readonly appUrl: string
  /** The unit whose public mount or public site is answering (from `/api/hooks/<id>`). */
  readonly unitId: string | undefined
  /**
   * On a public site host, the host's binding as the deployment's config gives it; absent on a
   * public mount. `resolvePublicSiteTenant(ctx.db, ctx.config, ctx.site)` is its organisation.
   */
  readonly site?: PublicSiteBinding
  /**
   * On a public site with `publicSites.visitors`, the external person who is signed in on this host.
   * Absent for anybody else, for a render that is stored, on a form posted from another site, and on
   * a public mount. While it is set, `db` is limited to `visitor.tenantId` where row-level security
   * is on; scope each query by the tenant and by `attrs` all the same. They hold no ability: the
   * actor is still the public one, and the kit's own services refuse them.
   */
  readonly visitor?: PublicSiteVisitor
  /**
   * Call once the handler has proved which organisation the request is about: 404
   * `domain_unavailable` while this unit is turned off there. One primary-key read.
   */
  requireOn(tenantId: string): Promise<void>
  /** As on `RequestCtx`: through `waitUntil`, never awaited, logged rather than thrown. */
  defer(fn: () => Promise<unknown>): void
  notFound(message?: string, code?: string): never
  badRequest(message?: string, code?: string, details?: unknown): never
  forbidden(message?: string, code?: string): never
  unauthorized(message?: string): never
}

/**
 * Does this person hold this grant in this tenant RIGHT NOW? For a public callback completing
 * something a signed state started — an OAuth connection, a consent — where the state only proves
 * who minted it, and when: the admin may have left or been demoted since. Call it right after
 * `verifyState`, with the action and subject the start route guarded, and on `false` change nothing.
 *
 * `false` too for an unknown person, a blocked account or a suspended tenant. Called with a
 * `publicCtx` whose unit is turned off for the tenant, it throws 404 `domain_unavailable`.
 */
export async function memberCan(
  ctx: PluginContext,
  who: { tenantId: string; userId: string },
  action: Actions,
  subject: Subjects
): Promise<boolean> {
  // A public handler's unit, turned off for this organisation, completes nothing there.
  const unitId = (ctx as Partial<PublicCtx>).unitId
  if (unitId && (await isUnitOff(ctx.db, who.tenantId, unitId))) {
    throw new DomainUnavailableError(unitId)
  }
  // Function-scope import: `member-ability` builds abilities from the plugin barrel (see `http.ts`).
  const { memberAbility } = await import(
    '@rocketflare/kit-core/permissions/internal/member-ability'
  )
  const ability = await memberAbility(ctx.db, ctx.config, ctx, who.tenantId, who.userId)
  return ability?.can(action, subject) ?? false
}

/** The unit a public request belongs to: the host's stamp, else the `/api/hooks/<id>` segment. */
function publicUnitOf(c: AppContext): string | undefined {
  const stamped = c.get('unitId')
  if (stamped) return stamped
  const path = c.req.path
  if (!path.startsWith(`${PUBLIC_MOUNT_ROOT}/`)) return undefined
  return path.slice(PUBLIC_MOUNT_ROOT.length + 1).split('/')[0] || undefined
}

/** Build a public handler's context. The only function here that reads the Hono context. */
export function publicCtx(c: AppContext): PublicCtx {
  const base: PluginContext = {
    db: c.get('db'),
    config: c.get('config'),
    logger: c.get('logger'),
    env: c.env,
    platform: platformOf(c),
    ...hostOf(c),
    // Nobody has proved who is calling: the public actor, whose jobs carry no stamp.
    actor: PUBLIC_ACTOR,
  }
  const unitId = publicUnitOf(c)
  const site = publicSiteBindingOf(c)
  const visitor = publicSiteVisitorOf(c)
  return {
    ...base,
    ...backgroundMethods(base),
    appUrl: base.config.APP_URL,
    unitId,
    ...(site ? { site } : {}),
    ...(visitor ? { visitor } : {}),
    requireOn: async tenantId => {
      if (unitId && (await isUnitOff(base.db, tenantId, unitId))) {
        throw new DomainUnavailableError(unitId)
      }
    },
    defer: makeDefer(c),
    notFound: (message = 'Not found', code = ERROR_CODES.notFound) => {
      throw new NotFoundError(message, code)
    },
    badRequest: (message = 'Bad request', code, details) => {
      throw new BadRequestError(message, code, details)
    },
    forbidden: (message = 'Forbidden', code = ERROR_CODES.forbidden) => {
      throw new ForbiddenError(message, code)
    },
    unauthorized: (message = 'Unauthorized') => {
      throw new UnauthorizedError(message)
    },
  }
}
