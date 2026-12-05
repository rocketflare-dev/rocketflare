/**
 * The browser side of CLI login, as `GET /auth/cli` and `POST /auth/cli/confirm` run it.
 *
 * `redirect_uri` MUST be a loopback `http://127.0.0.1:<port>/callback` or
 * `http://localhost:<port>/callback` (`validateCliRedirectUri`) — that allowlist is what makes
 * handing the key over in a query string acceptable; anything else is 400 `invalid_redirect_uri`,
 * checked before the session is looked at.
 *
 * `cliLoginStart` never creates anything: no session → the login page with a `returnUrl` back to
 * `/auth/cli`; session but no tenant → `/select-tenant` (under `TENANCY_MODE=single`, where there
 * is nothing to select, `/`, which routes a member-less person exactly as after a web sign-in:
 * `/pending`, `/no-access`, or the suspended notice); otherwise the SPA's `/cli/confirm`, where
 * the person sees what is about to happen. `confirmCliLogin` (JSON, cookie session, so the CSRF
 * middleware applies) mints a tenant API key named `cli:<hostname>` (scopes `['*']`, via the same
 * helper `POST /api/keys` uses), records `api_key.created` (`via: 'cli'`) and answers the loopback
 * URL `?key=&tenant_id=&tenant_name=&state=` for the page to navigate to. `state` is the CLI's own
 * per-login value, passed through untouched. The key is never logged.
 */

import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { CliConfirmResponse } from '@rocketflare/kit-contracts/identity/auth'
import { recordActivityAs } from '../../activity/activity'
import type { CoreConfig } from '../../config'
import type { KitDatabase } from '../../db/client'
import { BadRequestError, ForbiddenError, UnauthorizedError } from '../../http/errors'
import type { Defer } from '../../http/route-helpers'
import { mintApiKey } from '../api-keys/internal/api-keys'
import type { AuthRedirect } from './internal/login-redirects'
import type { CurrentAuth } from './login'

/** `http://127.0.0.1:<port>/callback` | `http://localhost:<port>/callback`, nothing else. */
export function validateCliRedirectUri(value: string | undefined): URL | null {
  if (!value) return null
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (url.protocol !== 'http:') return null
  if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') return null
  if (url.pathname !== '/callback') return null
  if (url.search || url.hash || url.username || url.password) return null
  return url
}

/** `cli:<hostname>`, the hostname reduced to `[a-z0-9._-]`, at most 64 characters. */
function cliKeyName(hostname: string | undefined): string {
  const clean = (hostname ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 64)
  return `cli:${clean || 'cli'}`
}

function requireCliRedirectUri(value: string | undefined): URL {
  const url = validateCliRedirectUri(value)
  if (!url) {
    throw new BadRequestError(
      'redirect_uri must be http://127.0.0.1:<port>/callback or http://localhost:<port>/callback',
      'invalid_redirect_uri'
    )
  }
  return url
}

/**
 * `GET /auth/cli`: where the browser goes next. Throws 400 for a non-loopback `redirect_uri`.
 * `cfg` tells a single-tenant deployment, whose tenant-less person has nothing to select; without
 * it the deployment is treated as multi-tenant.
 */
export async function cliLoginStart(
  query: { redirectUri?: string; hostname?: string; state?: string },
  currentAuth: CurrentAuth,
  cfg?: Pick<CoreConfig, 'TENANCY_MODE'>
): Promise<AuthRedirect> {
  const redirectUri = requireCliRedirectUri(query.redirectUri)
  const params = new URLSearchParams({ redirect_uri: redirectUri.toString() })
  if (query.hostname) params.set('hostname', query.hostname)
  if (query.state) params.set('state', query.state)
  const returnUrl = `/auth/cli?${params}`
  const auth = await currentAuth()
  if (!auth) return { location: `/login?returnUrl=${encodeURIComponent(returnUrl)}`, status: 302 }
  if (!auth.tenantId || !auth.tenant) {
    // Single mode: no organisation to pick, and joining one is admission's decision, never this
    // hand-off's (a removed member signs in to no organisation on the web too).
    if (cfg?.TENANCY_MODE === 'single') return { location: '/', status: 302 }
    return { location: `/select-tenant?returnUrl=${encodeURIComponent(returnUrl)}`, status: 302 }
  }
  return { location: `/cli/confirm?${params}`, status: 302 }
}

/**
 * `POST /auth/cli/confirm`: mint the CLI's key for the session's tenant and answer the loopback URL
 * carrying it. 400 `invalid_redirect_uri`, then 401 without a session, 403 `no_tenant` without a
 * selected organisation.
 */
export async function confirmCliLogin(
  deps: { db: KitDatabase; cfg: Pick<CoreConfig, 'APP_SLUG'>; defer: Defer },
  input: { redirectUri: string; hostname?: string; state?: string },
  currentAuth: CurrentAuth
): Promise<CliConfirmResponse> {
  const target = requireCliRedirectUri(input.redirectUri)
  const auth = await currentAuth()
  if (!auth) throw new UnauthorizedError('Authentication required')
  if (!auth.tenantId || !auth.tenant) {
    throw new ForbiddenError('No organisation selected', ERROR_CODES.noTenant)
  }

  const { db } = deps
  const { row, plaintext } = await mintApiKey(db, deps.cfg, {
    tenantId: auth.tenantId,
    createdByUserId: auth.user.id,
    name: cliKeyName(input.hostname),
    scopes: ['*'],
  })
  deps.defer(() =>
    recordActivityAs(
      db,
      {
        tenantId: row.tenantId,
        userId: auth.user.id,
        type: 'api_key.created',
        subjectType: 'ApiKey',
        subjectId: row.id,
        metadata: { name: row.name, via: 'cli' },
      },
      auth.actor
    )
  )

  target.searchParams.set('key', plaintext)
  target.searchParams.set('tenant_id', auth.tenantId)
  target.searchParams.set('tenant_name', auth.tenant.name)
  if (input.state) target.searchParams.set('state', input.state)
  return { redirectTo: target.toString() }
}
