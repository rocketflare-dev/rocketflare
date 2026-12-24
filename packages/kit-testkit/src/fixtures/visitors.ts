/**
 * A real signed-in visitor of a public site: `visitorAs(db, { role, tenantId, host, attrs? })` writes
 * the person, their membership and their session on that host, and `visitor.request(path)` sends what
 * their browser would. Nothing is mocked: the kit resolves them from the cookie, so the site must
 * declare `publicSites.visitors`, `host` must be bound to `tenantId` in the env the request runs with,
 * and `role` must be an external role the app registered and an installed plugin offers.
 */
import type { RegisteredRole } from '@rocketflare/kit-contracts/registry/registry'
import type { KitDatabase } from '@rocketflare/kit-core/db/client'
import { VISITOR_COOKIE_NAME } from '@rocketflare/kit-core/identity/sessions/cookies'
import { createSiteSession } from '@rocketflare/kit-core/identity/sessions/internal/site-sessions'
import type { NewUser, User } from '@rocketflare/kit-core/schema'
import type { CoreUnit, PersonAttributes } from '@rocketflare/kit-core/units/units'
import { createTestUser, linkUserToTenant } from './auth'
import { testHost } from './entry-points'
import { type RequestOptions, request } from './request'

export interface VisitorOptions {
  /** An external role, registered in the app and offered by an installed plugin. */
  role: RegisteredRole | (string & {})
  tenantId: string
  /** The site host they are signed in on, as its hosts var names it. */
  host: string
  /**
   * What `visitor.attrs` holds for this person, instead of what the plugin's own `personAttributes`
   * would answer. Omitted, the plugin's loader runs, which is what the plugin's own tests want.
   */
  attrs?: Readonly<Record<string, unknown>>
  user?: Partial<NewUser>
  /** The units of the app under test, when it is not the app's own (`createApp(units)`). */
  units?: readonly CoreUnit[]
}

export interface TestVisitor {
  user: User
  tenantId: string
  host: string
  /** The `Cookie` header alone, for a request the test builds itself. */
  headers: { Cookie: string }
  /** `path` on their host, as their browser sends it: the cookie and, on a POST, this very origin. */
  request(path: string, init?: RequestInit, options?: RequestOptions): Promise<Response>
}

type Loaders = Record<string, PersonAttributes>
const given = new Map<string, Readonly<Record<string, unknown>>>()
const wrapped = new WeakMap<object, Set<string>>()

/** Answer `given` for the people a test gave attributes, and the plugin's own loader for the rest. */
function answerGiven(units: readonly CoreUnit[], role: string): void {
  const unit = units.find(u => {
    const { shared } = u as { shared?: { roles?: object } }
    return !!shared?.roles && Object.hasOwn(shared.roles, role)
  })
  if (!unit) throw new Error(`visitorAs: no installed plugin offers the role '${role}'`)
  const done = wrapped.get(unit) ?? new Set<string>()
  if (done.has(role)) return
  const own = unit.personAttributes ?? {}
  const loader = own[role]
  const next: Loaders = {
    ...own,
    [role]: async (ctx, person) =>
      given.get(person.userId) ?? (loader ? await loader(ctx, person) : {}),
  }
  Object.defineProperty(unit, 'personAttributes', { value: next, configurable: true })
  wrapped.set(unit, done.add(role))
}

export async function visitorAs(db: KitDatabase, options: VisitorOptions): Promise<TestVisitor> {
  const { role, tenantId, host, attrs } = options
  const user = await createTestUser(db, options.user)
  await linkUserToTenant(db, user.id, tenantId, role as RegisteredRole)
  if (attrs) {
    answerGiven(options.units ?? testHost.units, role)
    given.set(user.id, attrs)
  }
  const session = await createSiteSession(db, {
    userId: user.id,
    tenantId,
    host,
    ip: null,
    userAgent: null,
  })
  if (!session) throw new Error('visitorAs: the membership was not written')
  const headers = { Cookie: `${VISITOR_COOKIE_NAME}=${session.token}` }
  return {
    user,
    tenantId,
    host,
    headers,
    request: (path, init = {}, requestOptions) => {
      const sent = new Headers(init.headers)
      if (!sent.has('cookie')) sent.set('cookie', headers.Cookie)
      const safe = ['GET', 'HEAD'].includes((init.method ?? 'GET').toUpperCase())
      if (!safe && !sent.has('origin')) sent.set('origin', `https://${host}`)
      return request(`https://${host}${path}`, { ...init, headers: sent }, requestOptions)
    },
  }
}
