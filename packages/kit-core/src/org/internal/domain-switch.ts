/**
 * The kill switch, read on its own: whether a unit is turned off for an organisation
 * (`domain_settings.enabled = false`). A LEAF — drizzle, the schema and the error classes, never
 * the unit list — because `@rocketflare/kit-sdk/auth` re-exports `requireUnitOn` and is evaluated before the
 * units are (a static import of `units/server` from here would run every unit's module while the
 * plugin API is half-built). Who may open a unit is `domain-settings.ts`, which re-exports these.
 */

import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { CORE_UNIT_ID } from '@rocketflare/kit-contracts/org/domain-grants'
import { and, eq, type SQL } from 'drizzle-orm'
import type { Database, KitDatabase } from '../../db/client'
import { forgetForRequest, rememberForRequest } from '../../db/internal/request-memo'
import { NotFoundError } from '../../http/errors'
import { domainSettings } from '../tables/domain-settings'

/** The units turned off for this organisation (installed or not). */
export async function unitsOff(db: KitDatabase, tenantId: string): Promise<Set<string>> {
  const rows = await db
    .select({ domain: domainSettings.domain })
    .from(domainSettings)
    .where(and(eq(domainSettings.tenantId, tenantId), eq(domainSettings.enabled, false)))
  return new Set(rows.map(r => r.domain))
}

/** The request-memo key of one unit's switch in one organisation (`db/internal/request-memo.ts`). */
const switchKey = (tenantId: string, unitId = '') => `unit-off:${tenantId}:${unitId}`

/**
 * Whether `unitId` is turned off for this organisation. `core` never is. Read once per request
 * and unit: on the request's client (and `withTenantScope`'s transaction on it) the answer is
 * remembered until the request ends or the switch is written (`forgetUnitSwitches`); on any other
 * client it is read every time.
 */
export async function isUnitOff(
  db: KitDatabase,
  tenantId: string,
  unitId: string
): Promise<boolean> {
  if (unitId === CORE_UNIT_ID) return false
  return rememberForRequest(db, switchKey(tenantId, unitId), async () => {
    const [row] = await db
      .select({ enabled: domainSettings.enabled })
      .from(domainSettings)
      .where(and(eq(domainSettings.tenantId, tenantId), eq(domainSettings.domain, unitId)))
    return row?.enabled === false
  })
}

/** Forget what this request remembered of the organisation's switches: called by every write. */
export function forgetUnitSwitches(db: object, tenantId: string): void {
  forgetForRequest(db, switchKey(tenantId))
}

/** The organisations where `unitId` is turned off — what a unit's cron task skips. */
export async function tenantsWithUnitOff(db: KitDatabase, unitId: string): Promise<Set<string>> {
  const rows = await db
    .select({ tenantId: domainSettings.tenantId })
    .from(domainSettings)
    .where(and(eq(domainSettings.domain, unitId), eq(domainSettings.enabled, false)))
  return new Set(rows.map(r => r.tenantId))
}

/** 404 `domain_unavailable` — the one answer for "not yours" and "off", so neither is told apart. */
export class DomainUnavailableError extends NotFoundError {
  constructor(unitId: string) {
    super('Not found', ERROR_CODES.domainUnavailable, { domain: unitId })
    this.name = 'DomainUnavailableError'
  }
}

/**
 * Refuse unless `unitId` is on for the caller's organisation. The first line of every function a
 * unit publishes to other units (a domain's `public.ts`, a plugin's published entry): a call from
 * another unit is not gated by this unit's grants — the caller's own door decided — but a unit
 * that is OFF runs no code, whoever calls it.
 */
export async function requireUnitOn(
  caller: { db: KitDatabase; tenantId: string },
  unitId: string
): Promise<void> {
  if (await isUnitOff(caller.db, caller.tenantId, unitId)) throw new DomainUnavailableError(unitId)
}

/** What a public function's first argument must carry: the caller's handle and organisation. */
export interface PublicCaller {
  db: Database
  tenantId: string
}

/** Where `definePublic` records the unit a function belongs to (read by the config test). */
const PUBLIC_UNIT = Symbol.for('rocketflare.publicUnit')

/**
 * Wrap a function a unit publishes to other units (every function a domain's `public.ts` exports):
 * the wrapper refuses with 404 `domain_unavailable` while `unitId` is off for the caller's
 * organisation, then runs `fn` unchanged. The first argument is the CALLER's context — its `db`
 * and `tenantId` name the organisation — so the owner's rules inside `fn` still answer on the
 * caller's ability. The boundary check fails a `public.ts` function export that is not one.
 *
 * The result is always async, because the switch is a read. A generic `fn` loses its type
 * parameters through the wrapper; give such a function concrete types, or keep it in the shared
 * contracts if it needs no tenant at all.
 */
export function definePublic<A extends [PublicCaller, ...unknown[]], R>(
  unitId: string,
  fn: (...args: A) => R | Promise<R>
): (...args: A) => Promise<Awaited<R>> {
  const wrapped = async (...args: A): Promise<Awaited<R>> => {
    await requireUnitOn(args[0], unitId)
    return await fn(...args)
  }
  Object.defineProperty(wrapped, PUBLIC_UNIT, { value: unitId })
  Object.defineProperty(wrapped, 'name', { value: fn.name || 'public' })
  return wrapped
}

/**
 * Tag a pure SQL builder a unit publishes to other units (`(…) => SQL`: a fragment over the unit's
 * own tables that the caller puts in a query it runs). It runs nothing, so there is nothing for the
 * kill switch to refuse, and it must stay SYNC to be usable inside a `where`: the result is `fn`
 * with the same signature, tagged for `unitId` as `definePublic` tags its wrapper, so the app's
 * publish check (`publicUnitOf`) reads every function of a `public.ts` as its unit's.
 */
export function definePublicSql<A extends unknown[]>(
  unitId: string,
  fn: (...args: A) => SQL
): (...args: A) => SQL {
  const tagged = (...args: A): SQL => fn(...args)
  Object.defineProperty(tagged, PUBLIC_UNIT, { value: unitId })
  Object.defineProperty(tagged, 'name', { value: fn.name || 'publicSql' })
  return tagged
}

/** The unit `definePublic` wrapped `fn` for, or undefined for any other value. */
export function publicUnitOf(fn: unknown): string | undefined {
  if (typeof fn !== 'function') return undefined
  return (fn as unknown as Record<symbol, string | undefined>)[PUBLIC_UNIT]
}
