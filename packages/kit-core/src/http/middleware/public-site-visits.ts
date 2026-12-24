/**
 * Who a public site's request is from: the visitor a session cookie names, asked once per request
 * and only by an answer that depends on them (`./public-sites.ts` decides which). Loaded on the
 * first request that carries the cookie.
 *
 * Every condition is checked each time, because the session row proves none of them: the host's
 * organisation is active and the person still a member of it, neither blocked nor a global admin
 * (`resolveSiteSession`); their role is external in this app; and a plugin that offers it is on.
 */
import { asAppConfig } from '../../config/registry'
import { asAppDatabase, type DatabaseHandle, ownerDatabase, tenantDatabase } from '../../db/client'
import { beginRequestMemo } from '../../db/internal/request-memo'
import { touchDue, touchSession } from '../../identity/sessions/internal/sessions'
import { resolveSiteSession } from '../../identity/sessions/internal/site-sessions'
import { unitsOffering } from '../../identity/sign-in/internal/site-access'
import { type DeferredWork, trackDeferred } from '../../platform/internal/deferred'
import type { PublicSiteBinding } from '../internal/public-site-hosts'
import type { AppContext } from '../types'
import type { PublicSiteVisitor } from './internal/public-site-visitor'
import { unitsOf } from './units'

/**
 * A visitor and what answers them. The same request may have rendered the page for nobody, and that
 * render may still be running: a body it streams, a copy it defers. So the visit has a database client
 * of its own, whose invocation cache (`rememberForRequest`) the other render cannot read, and its own
 * record of the work deferred on it.
 */
export interface PublicSiteVisit {
  readonly visitor: PublicSiteVisitor
  /** The owner's handle, on the visit's own client. */
  readonly handle: DatabaseHandle
  readonly deferred: DeferredWork
  /** Ends the client once the visit's deferred work has settled; the request waits for it. */
  close(): Promise<void>
}

/** The visit, or null for anybody the site must answer as anonymous. A failed read throws. */
export async function openPublicSiteVisit(
  c: AppContext,
  binding: PublicSiteBinding,
  token: string
): Promise<PublicSiteVisit | null> {
  const open = c.get('openDatabase')
  if (!open) throw new Error('no database opener (databaseMiddleware not mounted)')
  const handle = open()
  beginRequestMemo(handle.db)
  const deferred = trackDeferred(c.get('deferred') ?? null)
  const close = () => deferred.closeWhenSettled(handle.close)
  let visitor: PublicSiteVisitor | null = null
  try {
    visitor = await resolveVisitor(c, binding, token, handle.db, deferred)
  } finally {
    if (!visitor) await close()
  }
  return visitor && { visitor, handle, deferred, close }
}

async function resolveVisitor(
  c: AppContext,
  binding: PublicSiteBinding,
  token: string,
  db: DatabaseHandle['db'],
  deferred: DeferredWork
): Promise<PublicSiteVisitor | null> {
  const logger = c.get('logger')
  const session = await resolveSiteSession(db, token, binding)
  if (!session) return null
  const { tenantId, userId, email, name, role } = session
  const offering = unitsOffering(unitsOf(c), role).filter(
    unit => !session.unitsOff.includes(unit.id)
  )
  if (offering.length === 0) return null

  const person = { tenantId, userId, email, role }
  const ctx = {
    db: asAppDatabase(tenantDatabase(db, tenantId)),
    config: asAppConfig(c.get('config')),
    logger,
  }
  // No catch: a page scoped by attributes nobody could read must not be rendered without them.
  const loaded = await Promise.all(
    offering.map(unit =>
      unit.personAttributes && Object.hasOwn(unit.personAttributes, role)
        ? unit.personAttributes[role]?.(ctx, person)
        : undefined
    )
  )
  if (touchDue(session.lastSeenAt)) {
    deferred.waitUntil(
      touchSession(ownerDatabase(db), session.sessionId).catch((err: unknown) => {
        logger.warn({ err }, 'touch site session failed')
      })
    )
  }
  return Object.freeze({
    userId,
    tenantId,
    email,
    name,
    role,
    attrs: Object.freeze(Object.assign({}, ...loaded)),
  })
}
