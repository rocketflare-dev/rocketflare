/**
 * The signed-in person a public site's router is answering: an external person, on the host their
 * session is for. The public-sites middleware records them on the context of ONE nested dispatch,
 * the one that answers them, and never on the outer context, whose variables are copied into the
 * render that fills the shared cache.
 *
 * A module-private map, as the host's binding is (`public-site-binding.ts`): a unit's handler can
 * set any context variable, and `identityFor(c).invite` takes its caller from here. It is no
 * `auth`: nothing in the kit that asks for a signed-in person finds one on a site host.
 */
import type { MembershipRole } from '@rocketflare/kit-contracts/org/tenants'
import { type PersonActor, personActor } from '../../../permissions/internal/actor'
import type { AppContext } from '../../types'

export interface PublicSiteVisitor {
  readonly userId: string
  /** The organisation the host is bound to. */
  readonly tenantId: string
  readonly email: string
  readonly name: string
  /** An external role, as the app registered it. */
  readonly role: string
  /** What the plugin that offers the role answered for them (`ServerPlugin.personAttributes`). */
  readonly attrs: Readonly<Record<string, unknown>>
}

const visitors = new WeakMap<object, PublicSiteVisitor>()

/** The public-sites middleware's alone to call. */
export function bindPublicSiteVisitor(c: AppContext, visitor: PublicSiteVisitor): void {
  visitors.set(c, visitor)
}

/** The visitor this dispatch answers; undefined for anybody else, and everywhere but a site host. */
export function publicSiteVisitorOf(c: AppContext): PublicSiteVisitor | undefined {
  return visitors.get(c)
}

/** The person an invitation, or an ended membership, is recorded as. No request context carries it. */
export function visitorActor({ userId, tenantId, role }: PublicSiteVisitor): PersonActor {
  // The app registered the role: the resolver asks before it answers.
  const held = role as MembershipRole
  return personActor('session', { userId, tenantId, role: held, groupIds: [] })
}

const profileNonces = new WeakMap<object, string>()

/**
 * `register` was called while answering this request: the middleware puts the nonce in the browser's
 * cookie once the router has answered, whatever kind of response that is.
 */
export function rememberProfileNonce(c: AppContext, nonce: string): void {
  profileNonces.set(c, nonce)
}

export function profileNonceOf(c: AppContext): string | undefined {
  return profileNonces.get(c)
}

const signedOut = new WeakSet<object>()

/** The visitor's session ended while answering this request: the middleware clears their cookie too. */
export function rememberSignedOut(c: AppContext): void {
  signedOut.add(c)
}

export function wasSignedOut(c: AppContext): boolean {
  return signedOut.has(c)
}
