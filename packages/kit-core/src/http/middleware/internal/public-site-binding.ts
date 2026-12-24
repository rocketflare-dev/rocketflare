/**
 * The binding of the public site host a request arrived on. The public-sites middleware records it
 * from the deployment's config, on the request's context and on the one the site's router gets.
 *
 * A module-private map rather than a context variable: a unit's handler can set any variable, and
 * what reads this (registration, a visitor's session) takes the organisation from it.
 */
import type { PublicSiteBinding } from '../../internal/public-site-hosts'
import type { AppContext } from '../../types'

const bindings = new WeakMap<object, PublicSiteBinding>()

/** The public-sites middleware's alone to call. */
export function bindPublicSite(c: AppContext, binding: PublicSiteBinding): void {
  bindings.set(c, binding)
}

/** The binding of the host this request arrived on; undefined anywhere but on a public site host. */
export function publicSiteBindingOf(c: AppContext): PublicSiteBinding | undefined {
  return bindings.get(c)
}
