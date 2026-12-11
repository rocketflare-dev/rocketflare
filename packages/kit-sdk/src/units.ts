/**
 * `ctx.units` as a unit reads it: the cross-unit registries (`ServerPlugin.extensions`); and
 * `lazyHandler`, a unit's handler loaded on its first call.
 *
 * One unit offers a registry other units fill: the analytics plugin reads `extensions(ctx,
 * 'cubes')` and gets the cubes every other installed unit declared. The kit stays ignorant of what
 * anybody means by a cube, which is the point: `readonly unknown[]` at the boundary.
 *
 * **The owning unit narrows with zod and fails loudly.** An unparseable contribution must be an
 * error naming the unit (`extensionSources`), not a silently dropped entry: a cube that does not
 * appear is a dashboard that renders empty, and nothing anywhere says why.
 *
 * Read from the context's own unit list (`kit.units`, the kit's units, then the installed plugins
 * in barrel order, then the app's domains), at call time. Nothing here holds or imports a list.
 */

import type { PluginContext } from './types'

/**
 * A slot's handler whose module loads on its first call, so its body leaves the Worker's startup
 * graph: `jobHandlers: { [SYNC_JOB]: lazyHandler(() => import('./jobs/sync'), 'handleSync') }`.
 * The slot's keys and metadata stay eager; the function keeps its export's name and type.
 */
export {
  type AsyncExportName,
  lazyHandler,
} from '@rocketflare/kit-core/units/lazy-handler'

/** A unit as these functions read it: its id and, on a plugin or a domain, its contributions. */
interface ContributingUnit {
  readonly id: string
  readonly extensions?: Readonly<Record<string, readonly unknown[]>>
}

/** The unit's contributions under `key`; a kit unit has none. */
function contributionsOf(unit: object, key: string): readonly unknown[] {
  return (unit as ContributingUnit).extensions?.[key] ?? []
}

/** Everything every unit contributed under one `extensions` key, in unit order. */
export function extensions(ctx: Pick<PluginContext, 'units'>, key: string): readonly unknown[] {
  return ctx.units.flatMap(unit => contributionsOf(unit, key))
}

/** Which units contributed under a key: for the error message when one of them does not parse. */
export function extensionSources(
  ctx: Pick<PluginContext, 'units'>,
  key: string
): readonly string[] {
  return ctx.units.filter(unit => contributionsOf(unit, key).length > 0).map(unit => unit.id)
}
