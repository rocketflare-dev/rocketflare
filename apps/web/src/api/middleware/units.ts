/**
 * `c.set('units', units)`: the app's unit list (`host.units` in `src/host.ts`, mounted in
 * `api/index.ts` beside `platformMiddleware`). Kit code on a request reads it as `unitsOf(c)` —
 * the grants `buildAbility` runs, the features units switch on, who may open which unit, the Home
 * parts, the upload targets — never by importing an app registry.
 *
 * The list handed in is the host's live view: holding it reads nothing, so mounting this at import
 * time reads no unit list (`units/live-list.ts`).
 */
import { createMiddleware } from 'hono/factory'
import type { AppContext, AppEnv } from '../types'
import type { CoreUnit } from '../units'

export function unitsMiddleware(units: readonly CoreUnit[]) {
  return createMiddleware<AppEnv>(async (c, next) => {
    c.set('units', units)
    await next()
  })
}

/** Thrown by {@link unitsOf} on a router mounted without {@link unitsMiddleware}. */
export class UnitsNotMountedError extends Error {
  constructor() {
    super(
      'unitsOf(c): no unit list on this request. Mount unitsMiddleware(host.units) before any ' +
        'route that authenticates, lists units or reads their grants.'
    )
    this.name = 'UnitsNotMountedError'
  }
}

/**
 * The request's unit list. A router mounted without the middleware throws rather than answering
 * an empty list: an empty list would silently drop every unit's grants and close every unit.
 */
export function unitsOf(c: AppContext): readonly CoreUnit[] {
  const units = c.get('units')
  if (!units) throw new UnitsNotMountedError()
  return units
}
