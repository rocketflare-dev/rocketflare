/**
 * `c.set('units', units)`: the app's unit list (`kit.units` in `src/kit.ts`, mounted in
 * `api/index.ts` beside `platformMiddleware`). Kit code on a request reads it as `unitsOf(c)` —
 * the grants `buildAbility` runs, the features units switch on, who may open which unit, the Home
 * parts, the upload targets — never by importing an app registry.
 *
 * The list handed in is the app's, read on each request.
 */

import type { RegisteredRole } from '@rocketflare/kit-contracts/registry/registry'
import {
  CONFINABLE_KIT_PREFIXES,
  type RoleContracts,
} from '@rocketflare/kit-contracts/registry/roles'
import { createMiddleware } from 'hono/factory'
import { roleMatrixIfAny, roleMatrixOf } from '../../permissions/internal/abilities'
import { type RoleMatrix, roleContractsOf } from '../../permissions/roles'
import type { CoreUnit } from '../../units/units'
import type { OutsideMountUnit } from '../outside-mounts'
import type { AppContext, AppEnv } from '../types'

export function unitsMiddleware(units: readonly CoreUnit[]) {
  // On the first request, not here: the list may be live, read nothing at import.
  let checked = false
  return createMiddleware<AppEnv>(async (c, next) => {
    if (!checked) {
      assertConfinedPrefixes(units)
      checked = true
    }
    c.set('units', units)
    await next()
  })
}

/** Whether `path` is `prefix` or beneath it, by whole segments, ignoring case. */
const under = (path: string, prefix: string) => {
  const a = path.toLowerCase()
  const b = prefix.toLowerCase()
  return a === b || a.startsWith(`${b}/`)
}

/**
 * Every problem with the confined roles' prefixes (`AddedRole.confinedTo`) over `units`: each must
 * sit under an app unit's own `/api/<id>` or one of its outside mounts, or under one of the kit's
 * per-person routes (`CONFINABLE_KIT_PREFIXES`: the inbox, the person's profile) — never another
 * kit route such as `/api/keys` or `/api/members`, nor a path no unit answers. Checked here, where
 * the unit list is whole (mounts and outside mounts are server-side, so `buildKitContracts` cannot
 * see them).
 */
function confinedPrefixProblems(units: readonly CoreUnit[]): string[] {
  const { definitions } = roleContractsOf(roleMatrixIfAny(units))
  const claims = [
    ...CONFINABLE_KIT_PREFIXES,
    ...units
      .filter(u => u.kind !== 'kit')
      .flatMap(u => [
        `/api/${u.id}`,
        ...((u as OutsideMountUnit).outsideMounts ?? []).map(m => String(m.path ?? '')),
      ]),
  ]
  const out: string[] = []
  for (const [role, contract] of Object.entries(definitions)) {
    for (const prefix of contract?.confinedTo ?? []) {
      if (!claims.some(claim => claim !== '' && under(prefix, claim))) {
        out.push(
          `${role}: confinedTo prefix ${prefix} is under no app unit's /api/<id> or outside mount, nor a kit per-person route (${CONFINABLE_KIT_PREFIXES.join(', ')})`
        )
      }
    }
  }
  return out
}

function assertConfinedPrefixes(units: readonly CoreUnit[]): void {
  const problems = confinedPrefixProblems(units)
  if (problems.length > 0) {
    throw new Error(
      `confined roles refused:\n  ${problems.join('\n  ')}\n` +
        "A confined role reaches only an app unit's own routes (its /api/<id> or an outside mount) and the kit's per-person ones (CONFINABLE_KIT_PREFIXES)."
    )
  }
}

/** Thrown by {@link unitsOf} on a router mounted without {@link unitsMiddleware}. */
export class UnitsNotMountedError extends Error {
  constructor() {
    super(
      'unitsOf(c): no unit list on this request. Mount unitsMiddleware(kit.units) before any ' +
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

/** The app's role matrix on this request: kit-core's unit's, read from the request's unit list. */
export function requestRoles(c: AppContext): RoleMatrix<string> {
  return roleMatrixOf(unitsOf(c))
}

/**
 * The app's role contracts on this request — labels, ranks, the roles a request may give — as the
 * request's role matrix carries them (`withAppRoles`), so a route validates against exactly the
 * roles its abilities are compiled from.
 */
export function requestRoleContracts(c: AppContext): RoleContracts<RegisteredRole> {
  return roleContractsOf(requestRoles(c)) as RoleContracts<RegisteredRole>
}
