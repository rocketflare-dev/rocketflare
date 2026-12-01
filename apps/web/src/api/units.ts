/**
 * What kit-core reads from a unit — the kit's own, an installed plugin or an app domain — and the
 * one list the app's host hands every entry point (`host.units`, `src/host.ts`). The kit's own
 * code arrives as units too (`kind: 'kit'`): the jobs and cron tasks of each kit package
 * (`api/kit-unit.ts`, `services/ai/kit-unit.ts`, `services/agents/kit-unit.ts`,
 * `services/mcp/kit-unit.ts`), so the dispatch tables are derived from the list instead of naming
 * the packages above kit-core.
 *
 * Nothing here holds or reads an app's list: a dispatcher is GIVEN the units, at call time.
 * The kit units are not the app's to govern: a lookup of "which unit owns this job / task" answers
 * `undefined` for one (`ownerUnitId`), so the kill switch never applies to the kit, exactly as it
 * never applied to core.
 */
import type { DomainAccess } from '@rocketflare/shared/domain-grants'
import type { JobEnvelope } from '@rocketflare/shared/jobs'
import type { EffectiveRole } from '@rocketflare/shared/permissions'
import type { AppConfig } from '../config'
import type { Database } from '../db/client'
import type { RoleGrant } from '../permissions/abilities'
import type { EmailHandler } from './email'
import type { JobContext } from './queues/jobs'
import type { ScheduledTask } from './scheduled'
import type { HomeSections } from './services/home'
import type { UploadTarget } from './services/uploads/targets'

/** `kit` for the kit's own units; a plugin and an app domain are the units an app governs. */
export type CoreUnitKind = 'kit' | 'plugin' | 'domain'

/**
 * One handler in a unit's table. The job parameter is `never` because the table is keyed by
 * string: each unit checks its handlers against the job types IT declares where it declares them,
 * and the dispatch pairs a parsed envelope with the handler for its `type`.
 */
export type UnitJobHandler = (job: never, ctx: JobContext) => Promise<void>

/** The slots kit-core's dispatch reads. A plugin's or domain's `ServerUnit` is assignable to it. */
export interface CoreUnit {
  readonly id: string
  readonly kind: CoreUnitKind
  /** `type` → handler for the job types this unit declares. */
  readonly jobHandlers?: Readonly<Record<string, UnitJobHandler>>
  /**
   * Called when one of this unit's jobs is acknowledged without running because its tenant is not
   * active (suspended or deleted), so the unit can leave its own state retryable.
   */
  onJobDropped?(db: Database, job: JobEnvelope): Promise<void>
  /** Cron expression → tasks, run after the tasks of the units before this one. */
  readonly scheduledTasks?: Readonly<Record<string, readonly ScheduledTask[]>>
  /** Inbound email handlers, matched on the recipient's local part (`api/email.ts`). */
  readonly emailHandlers?: readonly EmailHandler[]
  /**
   * Per-role CASL rules over the unit's own subjects, run by `buildAbility` after the core matrix
   * in unit order — additive only. A governed unit's run on the person's role IN that unit (a
   * domain grant may raise it); a kit unit's always on the tenant role.
   */
  readonly grants?: Partial<Record<EffectiveRole, RoleGrant>>
  /** A governed unit's default access mode (`tenant` when absent); a kit unit has none. */
  readonly access?: DomainAccess
  /** The governed units this one reaches through their `public.ts` (shown beside a grant). */
  readonly dependsOn?: readonly string[]
  /**
   * Feature keys the unit's own config switches on for the deployment, unioned with
   * `FEATURES_ENABLED` (`permissions/features.ts`). Pure: it runs on every request's auth path.
   */
  readonly deploymentFeatures?: (config: AppConfig) => readonly string[]
  /** The parts of the signed-in Home this unit answers (`services/home.ts`). */
  readonly homeSections?: HomeSections
  /**
   * Upload targets in the kit's own shape (`services/uploads/targets.ts`): the kit's units'
   * targets. A plugin's or domain's `uploadTargets` declaration is adapted to the same shape where
   * the targets are listed.
   */
  readonly uploadTargetHandlers?: readonly UploadTarget[]
}

/** The ids of the kit's own units. */
export const KIT_UNIT_IDS = Object.freeze({
  core: 'kit:core',
  ai: 'kit:ai',
  agents: 'kit:agents',
  mcp: 'kit:mcp',
} as const)

/**
 * Whether a unit is one an app governs (domain settings, grants, budgets, the inventory). Every
 * list an admin sees, and every list a grant, an access mode or a switch may name, filters on it:
 * the kit's own units are never grantable, never turned off and never listed.
 */
export function isGovernedUnit<U extends CoreUnit>(
  unit: U
): unit is U & { readonly kind: 'plugin' | 'domain' } {
  return unit.kind !== 'kit'
}

/**
 * The id the kill switch and the other per-unit rules key on: the unit's own id for a plugin or a
 * domain, `undefined` for the kit's (which nothing turns off).
 */
export function ownerUnitId(unit: CoreUnit | undefined): string | undefined {
  return unit && isGovernedUnit(unit) ? unit.id : undefined
}

/**
 * A unit missing from the list — `undefined` where a unit should be. The symptom of an import
 * cycle: a module imported a plugin or domain entry (or the kit unit file) while the barrel that
 * lists it was still evaluating, so the barrel captured the binding before it was set.
 */
export class UnitListError extends Error {
  constructor(
    readonly source: string,
    /** The entry's index, or `null` when the whole list was unset. */
    readonly position: number | null
  ) {
    super(
      `${position === null ? source : `${source}[${position}]`} is undefined. The unit list is read before that entry finished ` +
        'importing: a module on the import path imports a plugin or domain entry (or the barrel) ' +
        'before the barrel itself, so the barrel captured the binding while it was still unset. ' +
        'Import the plugin through its barrel, or move the import out of the cycle.'
    )
    this.name = 'UnitListError'
  }
}

/**
 * Every entry of `list` defined, else a {@link UnitListError} naming `source` and the position.
 * Called wherever a unit list is joined, so the cycle is reported where it is, once, instead of as
 * "Cannot read properties of undefined" in whichever registry reads the list first.
 */
export function checkedUnits<T>(source: string, list: readonly (T | undefined)[]): readonly T[] {
  if (list === undefined) throw new UnitListError(source, null)
  list.forEach((unit, position) => {
    if (unit === undefined || unit === null) throw new UnitListError(source, position)
  })
  return list as readonly T[]
}
