/**
 * Signing in and out on a public site host: everything under `/__auth/`, on a site that declares
 * `publicSites.visitors`. The kit answers it all; the site's router never sees one of these requests.
 * Loaded on the first of them.
 *
 * | Route | Does |
 * |---|---|
 * | `POST /__auth/request` | asks for a sign-in link; one answer whatever the address is |
 * | `GET /__auth/callback` | the page a link opens: a button, and nothing used up (mail scanners open links) |
 * | `POST /__auth/confirm` | uses the link up and sets the session's cookie |
 * | `POST /__auth/logout` | ends the session |
 *
 * **Nobody else can sign a visitor in or out.** Each POST must come from a page of this very host:
 * the app's own CSRF check accepts a sibling site's request, which a site host does not. `confirm`
 * asks for a second proof, a value in both the callback page and a `__Host-` cookie, so a page
 * elsewhere cannot send a visitor through somebody else's link without them seeing the button.
 *
 * The callback's URL holds the link's token, so that page is never stored and sends no referrer.
 * Every refusal of a link shows one page; `redeemSiteLink` logs why, and no address.
 */
import { bodyLimit } from 'hono/body-limit'
import { asAppConfig } from '../../config/registry'
import { randomToken } from '../../crypto/internal/ids'
import { ownerDatabase, pgErrorCode } from '../../db/client'
import { escapeHtml } from '../../email/internal/layout'
import {
  clearFlowCookie,
  clearVisitorCookie,
  cookieJar,
  readFlowCookie,
  readVisitorToken,
  setFlowCookie,
  setVisitorCookie,
  VISITOR_FLOW_COOKIE_NAME,
  VISITOR_PROFILE_COOKIE_NAME,
} from '../../identity/sessions/cookies'
import {
  createSiteSession,
  deleteSiteSession,
  resolveSiteSession,
} from '../../identity/sessions/internal/site-sessions'
import { safeRedirectPath } from '../../identity/sign-in/internal/login-redirects'
import {
  requestSiteSignIn,
  type SiteVisitorDeps,
  unitsOffering,
} from '../../identity/sign-in/internal/site-access'
import { describedAs } from '../../identity/sign-in/invitation-description'
import { loginRequestMeta } from '../../identity/sign-in/login'
import { SITE_LINK_PATH, siteLinkDescription } from '../../identity/sign-in/site-links'
import { redeemSiteLink } from '../../identity/sign-in/site-redemption'
import { evaluateSsoPolicyForAll } from '../../identity/sign-in/sso-policy'
import { isUnitOff } from '../../org/internal/domain-switch'
import { resolvePublicSiteTenant } from '../../org/internal/public-site-tenant'
import type { Realtime } from '../../realtime/internal/realtime'
import { ApiError, RateLimitedError } from '../errors'
import type { PublicSiteBinding } from '../internal/public-site-hosts'
import { makeDefer } from '../route-helpers'
import type { AppContext } from '../types'
import { SITE_AUTH_PATHS } from './internal/public-site-paths'
import type { PublicSitesDeclaration } from './internal/public-types'
import { platformOf } from './platform'
import { clientIp, enforceRateLimit } from './rate-limit'
import { unitsOf } from './units'

/** An address, a path and a Turnstile token; or a link's token. */
const BODY_BYTES = 16 * 1024
/** All of these POSTs together, per IP address and host. Asking for a link has its own, smaller. */
const RATE_LIMIT = { max: 30, windowSeconds: 60 }

const STYLE =
  'body{font:16px/1.5 system-ui,sans-serif;max-width:26rem;margin:15vh auto;padding:0 1rem;color:#1f2328;background:#fff}h1{font-size:1.4rem;line-height:1.3}button{font:inherit;padding:.6rem 1.2rem;border:0;border-radius:.4rem;color:#fff;background:#1f2328;cursor:pointer}a{color:inherit}'

let styleHash: Promise<string> | undefined

/** This page's policy: its one style, and a form that posts to this host. */
async function pageCsp(origin: string): Promise<string> {
  styleHash ??= crypto.subtle
    .digest('SHA-256', new TextEncoder().encode(STYLE))
    .then(digest => btoa(String.fromCharCode(...new Uint8Array(digest))))
  return [
    "default-src 'none'",
    `style-src 'sha256-${await styleHash}'`,
    `form-action ${origin}`,
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join('; ')
}

interface Page {
  title: string
  body: string
  status?: 200 | 400 | 403 | 413 | 429 | 500
}

async function page(c: AppContext, { title, body, status = 200 }: Page): Promise<Response> {
  c.set('publicSiteCsp', await pageCsp(new URL(c.req.url).origin))
  c.set('noReferrer', true)
  return c.html(
    `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title><style>${STYLE}</style></head>
<body><main><h1>${escapeHtml(title)}</h1>
${body}</main></body></html>`,
    status,
    { 'Cache-Control': 'no-store' }
  )
}

const HOME = '<p><a href="/">Back to the site</a></p>'

/** One page for every reason: it says nothing about the link, the person or their account. */
const refusedLink = (c: AppContext) =>
  page(c, {
    title: 'This link does not work',
    body: `<p>It may have expired or been used already. Open the link in your email again, or ask for a new one.</p>${HOME}`,
    status: 400,
  })

/** A script asked (`Accept: application/json`), rather than a form. */
const wantsJson = (c: AppContext) => /\bapplication\/json\b/i.test(c.req.header('accept') ?? '')

async function refused(c: AppContext, err: ApiError): Promise<Response> {
  if (err instanceof RateLimitedError && err.retryAfterSeconds) {
    c.header('Retry-After', String(err.retryAfterSeconds))
  }
  if (wantsJson(c)) {
    const { message, statusCode, code } = err
    c.header('Cache-Control', 'no-store')
    return c.json({ error: message, statusCode, ...(code && { code }) }, statusCode as 400)
  }
  const [title, line, status] =
    err.statusCode === 429
      ? (['Too many requests', 'Wait a minute, then try again.', 429] as const)
      : err.statusCode === 400
        ? (['Check your email address', 'Go back and enter a valid email address.', 400] as const)
        : err.statusCode === 413
          ? (['This request is too large', 'Go back and try again.', 413] as const)
          : (['We could not do that', 'Go back and try again.', 403] as const)
  return page(c, { title, body: `<p>${line}</p>${HOME}`, status })
}

/**
 * Did a page of this host send the request? `other` when anything says no; `unknown` when nothing
 * says either (a program, or an old browser on a page that sends no referrer, whose `Origin` is
 * `null`). `Sec-Fetch-Site` and `Origin` are the browser's own words: no page can set them.
 */
export function requestOrigin(url: string, headers: Headers): 'own' | 'other' | 'unknown' {
  const site = headers.get('sec-fetch-site')?.toLowerCase()
  if (site && site !== 'same-origin') return 'other'
  const origin = headers.get('origin')
  if (origin && origin !== 'null') return origin === new URL(url).origin ? 'own' : 'other'
  return site ? 'own' : 'unknown'
}

const notFromHere = () => new ApiError(403, 'Request from another site refused', 'csrf_failed')

type Fields = Readonly<Record<string, string>>

/** The body's text fields, under the cap; a file or a repeated field is ignored. */
async function readForm(c: AppContext): Promise<Fields> {
  let fields: Fields = {}
  const tooLarge = await bodyLimit({
    maxSize: BODY_BYTES,
    onError: inner => inner.text('Payload Too Large', 413),
  })(c, async () => {
    const body = await c.req.parseBody().catch(() => ({}))
    fields = Object.fromEntries(
      Object.entries(body).filter((e): e is [string, string] => typeof e[1] === 'string')
    )
  })
  if (tooLarge) throw new ApiError(413, 'Payload Too Large')
  return fields
}

interface AuthSite {
  id: string
  declaration: PublicSitesDeclaration
  binding: PublicSiteBinding
}

function depsOf(c: AppContext): SiteVisitorDeps & { realtime: Realtime } {
  const db = ownerDatabase(c.get('db'))
  const config = c.get('config')
  const logger = c.get('logger')
  const units = unitsOf(c)
  const platform = platformOf(c)
  const defer = makeDefer(c)
  return {
    db,
    config,
    logger,
    units,
    platform,
    defer,
    ip: clientIp(c.req.raw.headers),
    realtime: { defer, hub: platform.realtime },
    sso: emails =>
      evaluateSsoPolicyForAll(
        units.filter((u): u is typeof u & { shared: { id: string } } => 'shared' in u),
        db,
        config,
        emails,
        logger
      ),
  }
}

async function assertPerson(c: AppContext, site: AuthSite, form: Fields): Promise<void> {
  const { visitors } = site.declaration
  if (typeof visitors !== 'object' || !visitors.verify) return
  const { host, siteKey } = site.binding
  let passed = false
  try {
    passed = await visitors.verify(
      { form, ip: clientIp(c.req.raw.headers) },
      { host, ...(siteKey === undefined ? {} : { siteKey }), config: asAppConfig(c.get('config')) }
    )
  } catch (err) {
    const error = err instanceof Error ? err.name : 'Error'
    c.get('logger').error({ plugin: site.id, host, error }, 'visitor check threw; refused')
  }
  if (passed !== true) throw new ApiError(403, 'The check did not pass', 'verification_failed')
}

/** The host's organisation: null when it is gone, or has the unit that serves this site turned off. */
async function openTenantId(c: AppContext, site: AuthSite): Promise<string | null> {
  const db = ownerDatabase(c.get('db'))
  const tenant = await resolvePublicSiteTenant(db, c.get('config'), site.binding)
  return !tenant || (await isUnitOff(db, tenant.id, site.id)) ? null : tenant.id
}

async function request(c: AppContext, site: AuthSite, form: Fields): Promise<Response> {
  // First: a program learns nothing and causes nothing, not even a query.
  await assertPerson(c, site, form)
  if (!(await openTenantId(c, site))) throw new ApiError(403, 'Not available', 'site_unavailable')
  const { email = '', redirectTo, sentTo } = form
  await requestSiteSignIn(depsOf(c), { binding: site.binding, email, redirectTo })
  // The same whoever has the address: what depends on it is deferred.
  if (wantsJson(c)) return c.json({ ok: true }, 202, { 'Cache-Control': 'no-store' })
  if (sentTo) return c.redirect(safeRedirectPath(sentTo), 303)
  return page(c, {
    title: 'Check your email',
    body: `<p>If this address can sign in here, a link is on its way. It works for 15 minutes.</p>${HOME}`,
  })
}

/** The address of whoever this browser is signed in as here already: theirs, never the link's. */
async function signedInAs(
  c: AppContext,
  site: AuthSite,
  token: string | undefined
): Promise<string | null> {
  if (!token) return null
  const session = await resolveSiteSession(ownerDatabase(c.get('db')), token, site.binding)
  if (!session) return null
  const offering = unitsOffering(unitsOf(c), session.role)
  return offering.some(unit => !session.unitsOff.includes(unit.id)) ? session.email : null
}

const FLOW = /^[\w-]{43}$/

async function callback(c: AppContext, site: AuthSite): Promise<Response> {
  const token = c.req.query('token') ?? ''
  if (!token || token.length > 256) return refusedLink(c)
  if (c.req.method === 'HEAD') return c.body(null, 200, { 'Cache-Control': 'no-store' })
  const tenantId = await openTenantId(c, site)
  if (!tenantId) return refusedLink(c)
  // A link that does not work gets the same page as one that says nothing.
  const { host } = site.binding
  const about = await siteLinkDescription(ownerDatabase(c.get('db')), token, { host, tenantId })
  const jar = cookieJar(c)
  const signedIn = await signedInAs(c, site, readVisitorToken(jar))
  // Kept when there is one, so a second link opened in another tab does not break the first.
  const held = readFlowCookie(jar, VISITOR_FLOW_COOKIE_NAME)
  const flow = held && FLOW.test(held) ? held : randomToken(32)
  setFlowCookie(jar, VISITOR_FLOW_COOKIE_NAME, flow)
  return page(c, {
    title: `Sign in to ${site.binding.host}`,
    body: `${about ? `<p>${escapeHtml(describedAs(about))}</p>\n` : ''}<p>Continue only if you asked for this link.</p>
${signedIn ? `<p>You are signed in as ${escapeHtml(signedIn)}. Continuing replaces that.</p>` : ''}
<form method="post" action="${SITE_AUTH_PATHS.confirm}">
<input type="hidden" name="token" value="${escapeHtml(token)}">
<input type="hidden" name="flow" value="${flow}">
<p><button type="submit">Continue</button></p>
</form>`,
  })
}

async function confirm(c: AppContext, site: AuthSite, form: Fields): Promise<Response> {
  const jar = cookieJar(c)
  const flow = readFlowCookie(jar, VISITOR_FLOW_COOKIE_NAME)
  if (!flow || !FLOW.test(flow) || form.flow !== flow) {
    c.get('logger').info({ host: site.binding.host, reason: 'flow_mismatch' }, 'site link: refused')
    return refusedLink(c)
  }
  if (!(await openTenantId(c, site))) return refusedLink(c)
  const deps = depsOf(c)
  const redeemed = await redeemSiteLink(deps, {
    token: form.token ?? '',
    binding: site.binding,
    profileNonce: jar.get(VISITOR_PROFILE_COOKIE_NAME),
  })
  if (!redeemed.ok) return refusedLink(c)
  const { user, tenantId, host, redirectTo } = redeemed
  const session = await createSiteSession(deps.db, {
    userId: user.id,
    tenantId,
    host,
    ...loginRequestMeta(c.req.raw.headers),
  })
  if (!session) return refusedLink(c)
  // Whoever was signed in here before is not any more.
  const previous = readVisitorToken(jar)
  if (previous) await deleteSiteSession(deps.db, previous, host)
  setVisitorCookie(jar, session.token, session.expiresAt)
  clearFlowCookie(jar, VISITOR_FLOW_COOKIE_NAME)
  clearFlowCookie(jar, VISITOR_PROFILE_COOKIE_NAME)
  c.header('Cache-Control', 'no-store')
  return c.redirect(redirectTo, 303)
}

async function logout(c: AppContext, site: AuthSite, form: Fields): Promise<Response> {
  const jar = cookieJar(c)
  const token = readVisitorToken(jar)
  if (token) await deleteSiteSession(c.get('db'), token, site.binding.host)
  clearVisitorCookie(jar)
  c.header('Cache-Control', 'no-store')
  return c.redirect(safeRedirectPath(form.redirectTo), 303)
}

const POSTS: Readonly<
  Record<string, (c: AppContext, site: AuthSite, form: Fields) => Promise<Response>>
> = {
  [SITE_AUTH_PATHS.request]: request,
  [SITE_AUTH_PATHS.confirm]: confirm,
  [SITE_AUTH_PATHS.logout]: logout,
}

/** Answer any request under `/__auth/`. */
export async function answerSiteAuth(c: AppContext, site: AuthSite): Promise<Response> {
  const { method, path } = c.req
  const plain = (body: string, status: 404 | 405, allow?: string) =>
    c.text(body, status, { 'Cache-Control': 'no-store', ...(allow && { Allow: allow }) })
  if (path === SITE_LINK_PATH) {
    if (method === 'GET' || method === 'HEAD') return callback(c, site)
    return plain('Method Not Allowed', 405, 'GET, HEAD')
  }
  const handler = Object.hasOwn(POSTS, path) ? POSTS[path] : undefined
  if (!handler) return plain('Not Found', 404)
  if (method !== 'POST') return plain('Method Not Allowed', 405, 'POST')
  try {
    // `confirm` proves the browser itself; the page it is posted from makes an old one say nothing.
    const from = requestOrigin(c.req.url, c.req.raw.headers)
    if (from === 'other' || (from === 'unknown' && handler !== confirm)) throw notFromHere()
    const key = `rl:site-auth:${site.binding.host}:${clientIp(c.req.raw.headers)}`
    await enforceRateLimit(platformOf(c).rateLimiter, key, RATE_LIMIT)
    return await handler(c, site, await readForm(c))
  } catch (err) {
    if (err instanceof ApiError) return refused(c, err)
    // A database error quotes its parameters, an address among them: log its code alone.
    const what = {
      host: site.binding.host,
      path,
      error: (err as Error)?.name,
      pg: pgErrorCode(err),
    }
    c.get('logger').error(what, 'site sign-in failed')
    if (handler === confirm) return refusedLink(c)
    return refused(c, new ApiError(500, 'Something went wrong'))
  }
}
