/**
 * What kit-core reads from a unit — the kit's own, an installed plugin or an app domain — and the
 * one list the app's host hands every entry point (`kit.units`, `src/kit.ts`). The kit's own
 * code arrives as units too (`kind: 'kit'`): the jobs and cron tasks of each kit package
 * (kit-core's, kit-ai's three — the AI base, chat and knowledge — kit-agents' and kit-mcp's
 * `unit.ts`), so the dispatch tables are derived from the list instead of naming
 * the packages above kit-core.
 *
 * Nothing here holds or reads an app's list: a dispatcher is GIVEN the units, at call time.
 * The kit units are not the app's to govern: a lookup of "which unit owns this job / task" answers
 * `undefined` for one (`ownerUnitId`), so the kill switch never applies to the kit, exactly as it
 * never applied to core.
 */
import type { DomainAccess } from '@rocketflare/kit-contracts/org/domain-grants'
import type { JobEnvelope } from '@rocketflare/kit-contracts/registry/jobs'
import type { EffectiveRole } from '@rocketflare/kit-contracts/registry/permissions'
import type { RegisteredBindings } from '@rocketflare/kit-contracts/registry/registry'
import type { CoreConfig } from '../config'
import type { AppConfig } from '../config/registry'
import type { Database } from '../db/client'
import type { EmailHandler } from '../email/internal/inbound'
import type { EventSubscriber } from '../events/internal/subscribers'
import type { EventHandler } from '../events/internal/types'
import type { UploadTarget } from '../files/upload-targets'
import type { HomeSections } from '../home/home'
import type { PublicSitesDeclaration } from '../http/middleware/internal/public-types'
import type { NativeSignInApp } from '../identity/sign-in/native-apps'
import type { JobContext } from '../jobs/internal/consumer'
import type { ScheduledTask } from '../jobs/internal/scheduled'
import type { Logger } from '../observability/logger'
import type { Tenant } from '../org/tables/tenants'
import type { RoleGrant } from '../permissions/internal/abilities'
import type { VisibilityResource } from '../permissions/internal/access'
import type { Actor } from '../permissions/internal/actor'
import type { RoleMatrix } from '../permissions/roles'
import type { Platform } from '../platform/types'
import type { Realtime } from '../realtime/internal/realtime'
import type { SearchList } from '../search/search'
import { KIT_UNIT_IDS } from './internal/kit-unit-ids'
import { KIT_HOURLY_CRON } from './kit-hourly-cron'

/** `kit` for the kit's own units; a plugin and an app domain are the units an app governs. */
export type CoreUnitKind = 'kit' | 'plugin' | 'domain'

/**
 * One handler in a unit's table. The job parameter is `never` because the table is keyed by
 * string: each unit checks its handlers against the job types IT declares where it declares them,
 * and the dispatch pairs a parsed envelope with the handler for its `type`.
 */
export type UnitJobHandler = (job: never, ctx: JobContext) => Promise<void>

/**
 * What a unit's `onTenantCreated` is handed after the features: the app's units, so a unit that
 * keeps a registry other units fill (`extensions(ctx, key)`) reads it for the new organisation —
 * the analytics plugin seeds every contributed dashboard template.
 */
export interface TenantCreatedContext {
  /** The app's units, the list the hooks run over (`kit.units`). */
  readonly units: readonly CoreUnit[]
}

/** What a unit's `onTenantSuspended` is handed besides the database and the tenant. */
export interface TenantSuspendedContext {
  /** The request's platform (the kit's agents end idle runs on its `runs`). */
  readonly platform: Platform
  /** Where a cancelled run's nudge goes; `undefined` nudges nobody. */
  readonly realtime: Realtime | undefined
  readonly logger: Pick<Logger, 'warn'>
  /** The app's units, the list the hooks run over (its role matrix, `roleMatrixOf(units)`). */
  readonly units: readonly CoreUnit[]
}

/**
 * What a best-effort hook run after a commit is handed, so it may queue work (an email, a job) and
 * log: `onTenantStatusChanged` and `afterMembershipEnded`.
 */
export interface AfterCommitContext {
  /**
   * The request's platform, re-stamped for the hook's own unit (`afterCommitFor`): a job it queues
   * carries the unit's system actor, never the person who acted, so the consumer does not refuse
   * it in an organisation that person is not a member of.
   */
  readonly platform: Platform
  readonly config: CoreConfig
  readonly logger: Pick<Logger, 'warn' | 'error'>
}

/**
 * What a unit's `beforeMembershipEnded` is handed: the pieces it needs to do work the membership
 * cannot be ended without (revoke a person's credentials at an outside service), which a
 * transaction hook is otherwise not given.
 */
export interface BeforeMembershipEndedContext {
  readonly config: CoreConfig
  readonly logger: Pick<Logger, 'warn' | 'error'>
  /** Every unit (`kit.units`). */
  readonly units: readonly CoreUnit[]
  /** Who ended the membership, as the operation's own actor. */
  readonly actor: Actor
}

/** A person's membership ended (`tenantId`), or they were blocked everywhere (no `tenantId`). */
export interface MembershipEnded {
  readonly userId: string
  /** The organisation they left; absent for a block, which ends every membership's access. */
  readonly tenantId?: string
  /** `member_removed`: any one membership ended (removed, left, synced away, a `support` row). */
  readonly reason: 'member_removed' | 'blocked'
  /** Who did it, when a person did (a member removed by an admin); absent for a provider's sync. */
  readonly actorUserId?: string
}

/** An external person used the link this unit had the kit send them (`identityFor`). */
export interface ExternalMemberAdmitted {
  readonly tenantId: string
  readonly userId: string
  /** Lower case, and proved: the link was opened from its mailbox. */
  readonly email: string
  /** The role they hold now: the one asked for, or the external role they already had. */
  readonly role: string
  readonly via: 'registration' | 'invitation'
  /** False when an invited person was already a member: nothing about the membership changed. */
  readonly joined: boolean
  /** What `invite` answered, and who called it. Absent on a registration. */
  readonly invitationId?: string
  readonly invitedByUserId?: string
  /**
   * What was passed to `register`, when the browser that registered is the one that used the link;
   * absent otherwise. UNTRUSTED all the same: parse it, and escape it wherever it is shown.
   */
  readonly profile?: Readonly<Record<string, unknown>>
}

/** Whose attributes a unit is asked for: a visitor of a public site ({@link PersonAttributes}). */
export interface ExternalPerson {
  readonly tenantId: string
  readonly userId: string
  readonly email: string
  /** The external role the unit offers and they hold. */
  readonly role: string
}

/** What a plugin knows of an external person that its pages and queries scope by. */
export type PersonAttributes = (
  /** `db` is limited to the organisation where row-level security is on; name the tenant anyway. */
  ctx: { readonly db: Database; readonly config: AppConfig; readonly logger: Pick<Logger, 'warn'> },
  person: ExternalPerson
) => Promise<Readonly<Record<string, unknown>>>

/**
 * A unit's deliberate "this organisation is not deleted", returned from `onTenantDeleting`: the
 * delete answers 409 `tenant_deletion_refused` with `refuse` as its message. A domain rule, not a
 * fault, so no override reaches it.
 */
export interface TenantDeletionRefusal {
  readonly refuse: string
}

/**
 * What a unit does when something happens to an organisation or a person, in three kinds.
 *
 * **Best-effort, after the fact** — `onTenantCreated`, `onTenantDeleted`, `onTenantStatusChanged`,
 * `onUnitToggled`, `afterMembershipEnded`: run after the change has committed, unit by unit in list
 * order, each in its own try/catch, a failure logged (or, for `onTenantCreated`, swallowed) and
 * never undoing the change. `onTenantStatusChanged` and `afterMembershipEnded` are handed an
 * {@link AfterCommitContext}, so they may queue work, as their own unit.
 *
 * **Part of the operation** — `onTenantSuspended`, `onMembershipEnded`: work the operation is not
 * complete without (the kit's agents end idle runs, its MCP server revokes connections; a domain
 * ends a per-person grant). Each runs at a fixed point inside it, unit by unit in list order (the
 * kit's units first), and a throw fails the operation: `onMembershipEnded` inside the caller's
 * transaction (a throw rolls it back), `onExternalMemberAdmitted` the same but for the one unit that
 * asked for the person, `onTenantSuspended` after the status write and before the
 * activity row and every `onTenantStatusChanged`.
 *
 * **Asked before** — `onTenantDeleting`: awaited by both delete routes before the cascade, with the
 * organisation's rows still there, unit by unit in list order, each under a time limit
 * (`TENANT_DELETING_HOOK_TIMEOUT_MS`). The run stops at the first unit that objects: a
 * {@link TenantDeletionRefusal} is 409 `tenant_deletion_refused`, final; a throw or a timeout is 409
 * `tenant_deletion_hook_failed`, which a global admin's forced delete skips. A later unit may still
 * stop a delete an earlier one prepared for, so the hook is idempotent and does nothing that cannot
 * be taken back (that is `onTenantDeleted`'s).
 */
export interface UnitHooks {
  onTenantCreated?(
    db: Database,
    tenant: Tenant,
    userId: string,
    features: readonly string[],
    host: TenantCreatedContext
  ): Promise<void>
  onTenantDeleting?(
    db: Database,
    tenant: Tenant,
    env: RegisteredBindings
    // biome-ignore lint/suspicious/noConfusingVoidType: a hook with nothing to refuse returns nothing
  ): Promise<TenantDeletionRefusal | void>
  onTenantDeleted?(db: Database, tenantId: string, env: RegisteredBindings): Promise<void>
  onTenantStatusChanged?(
    db: Database,
    tenantId: string,
    status: 'active' | 'suspended',
    env: RegisteredBindings,
    /**
     * Handed by every kit caller; absent only when an app's own call to `setTenantSuspendedAs`
     * passes no `cfg`.
     */
    after?: AfterCommitContext
  ): Promise<void>
  onUnitToggled?(
    db: Database,
    tenantId: string,
    enabled: boolean,
    env: RegisteredBindings
  ): Promise<void>
  /** The organisation was suspended (`setTenantSuspended`); not called on reactivation. */
  onTenantSuspended?(db: Database, tenantId: string, ctx: TenantSuspendedContext): Promise<void>
  /**
   * BEFORE the transaction that removes a membership, handed the database and not a `tx`: the
   * last point where the person's own rows still exist (the delete cascades them, a person's
   * integration connections and their credentials with them), and a point where network calls do
   * not hold a transaction open. Part of the operation, like `onMembershipEnded`: no try/catch, so
   * do only work that cannot fail (best effort, under a short timeout), and nothing a rollback of
   * the removal would need undone. Called by every operation that deletes a membership, once per
   * membership: a member removed or leaving, a provider's sync or event, a `support` row ending
   * (leaving support, a global-admin revocation). Never for a block, which deletes no
   * membership; and never when the caller gives no `after`.
   */
  beforeMembershipEnded?(
    tx: Database,
    event: MembershipEnded,
    ctx: BeforeMembershipEndedContext
  ): Promise<void>
  /**
   * Inside the transaction that uses the person's link and writes their membership, for the unit
   * that offers the role alone (`identity/sign-in/site-redemption.ts`). A throw rolls all
   * of it back, and the link still works. `tx` is limited to the organisation, as a request's handle
   * is; where row-level security is off (`TENANT_SCOPE_MODE`) nothing limits it but the hook's own
   * queries, so name `event.tenantId` in each. Not called for an invited member who holds another
   * plugin's role.
   */
  onExternalMemberAdmitted?(tx: Database, event: ExternalMemberAdmitted): Promise<void>
  /** `tx` is the transaction that removed the membership or set the block. */
  onMembershipEnded?(tx: Database, event: MembershipEnded): Promise<void>
  /**
   * After the transaction that ended memberships or set a block has committed: a member's removal
   * or leaving (`removeMember`), an admin's block, a provider's block and a provider's sync that
   * removes memberships. Never for a `support` row ending (`endSupportMemberships`, leaving
   * support). Called once per act with every ending it made (a provider's sync may end several),
   * never with none.
   */
  afterMembershipEnded?(
    db: Database,
    endings: readonly MembershipEnded[],
    after: AfterCommitContext
  ): Promise<void>
}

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
  /**
   * A kit unit only: the expression the kit's hourly tasks run on when the app moved it
   * (`createKitAgentsUnit(…, { sweepCron })` sets it). Every kit unit's task keyed
   * `KIT_HOURLY_CRON` then runs there, so an app that replaced the hourly trigger in its tomls
   * moves them all: `checkedUnits` rewrites those keys when it joins the list, so `kit.units`
   * shows what the dispatcher runs. Ignored on a plugin or a domain.
   */
  readonly kitHourlyCron?: string
  /** Inbound email handlers, matched on the recipient's local part (`email/internal/inbound.ts`). */
  readonly emailHandlers?: readonly EmailHandler[]
  /**
   * Per-role CASL rules over the unit's own subjects, run by `buildAbility` after the core matrix
   * in unit order — additive only. A governed unit's run on the person's role IN that unit (a
   * domain grant may raise it); a kit unit's always on the tenant role.
   */
  readonly grants?: Partial<Record<EffectiveRole, RoleGrant>>
  /**
   * The tenant role matrix (`permissions/roles.ts`), the app's `kit.roles`: carried by kit-core's
   * unit alone (`createKitCoreUnit`), so `buildAbility` reads it from the unit list every caller
   * already passes. Any other unit carrying one is refused.
   */
  readonly roles?: RoleMatrix<string>
  /** A governed unit's default access mode (`tenant` when absent); a kit unit has none. */
  readonly access?: DomainAccess
  /** The governed units this one reaches through their `public.ts` (shown beside a grant). */
  readonly dependsOn?: readonly string[]
  /**
   * Feature keys the unit's own config switches on for the deployment, unioned with
   * `FEATURES_ENABLED` (`features/internal/resolve.ts`). Pure: it runs on every request's auth
   * path.
   */
  readonly deploymentFeatures?: (config: AppConfig) => readonly string[]
  /** The parts of the signed-in Home this unit answers (`home/home.ts`). */
  readonly homeSections?: HomeSections
  /** The things this unit can find by name, for the search box (`search/search.ts`). */
  readonly searchLists?: readonly SearchList[]
  /**
   * Upload targets in the kit's own shape (`files/upload-targets.ts`): the kit's units'
   * targets. A plugin's or domain's `uploadTargets` declaration is adapted to the same shape where
   * the targets are listed.
   */
  readonly uploadTargetHandlers?: readonly UploadTarget[]
  /** What the unit does when an organisation or a person changes ({@link UnitHooks}). */
  readonly hooks?: UnitHooks
  /**
   * Subscriptions to declared events, one queued delivery each (`handler:<unit id>:<name>`,
   * `events/internal/subscribers.ts`).
   */
  readonly eventHandlers?: readonly EventHandler[]
  /**
   * Subscribers the unit derives rather than declares (the kit's agents: one per agent trigger),
   * listed after every unit's `eventHandlers`. Read on each emit and delivery, and handed every
   * unit, for a subscriber derived from what the others declare (an integration's outbound webhooks).
   */
  eventSubscribers?(units: readonly CoreUnit[]): readonly EventSubscriber[]
  /**
   * Resources the unit lets an organisation restrict to groups, beside the kit's documents
   * (`permissions/internal/access.ts`, `visibilityResources(units)`).
   */
  readonly visibilityResources?: readonly VisibilityResource[]
  /**
   * The unit's tables whose platform rows (a null tenant) every organisation may read: each one
   * carries `platformReadable(table)` beside its tenant isolation. Readable by every tenant is a
   * design decision, so it is declared here as well as in the schema, and the app's RLS coverage
   * test holds the live policies to exactly what its composed units declare.
   */
  readonly platformReadTables?: readonly string[]
  /**
   * Path prefixes outside the app's own the unit owns (`http/api-prefixes.ts`): an unmatched
   * path under one is a JSON 404, never the app shell.
   */
  readonly apiPrefixes?: readonly string[]
  /** Public sites the unit serves on hosts it claims (`middleware/public-sites.ts`). */
  readonly publicSites?: PublicSitesDeclaration
  /** Native apps that may sign in through the browser (`identity/sign-in/native-apps.ts`). */
  readonly nativeSignIn?: readonly NativeSignInApp[]
  /** By external role the unit offers: what a public site's visitor carries (`visitor.attrs`). */
  readonly personAttributes?: Readonly<Record<string, PersonAttributes>>
}

/** The ids of the kit's own units. */
export { KIT_UNIT_IDS }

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
  return withKitHourlyCron(list as readonly T[])
}

/**
 * The list with every kit unit's `KIT_HOURLY_CRON` tasks keyed by the expression a kit unit moved
 * the hourly tasks to (`kitHourlyCron`, the agents' `sweepCron`), appended to any the unit already
 * runs there: `kit.units[].scheduledTasks` then says what the dispatcher runs. A unit it changes
 * is a copy; the list is returned as it is when nothing moved.
 */
function withKitHourlyCron<T>(list: readonly T[]): readonly T[] {
  const units = list as unknown as readonly CoreUnit[]
  const hourly = units.find(u => u.kind === 'kit' && u.kitHourlyCron)?.kitHourlyCron
  if (!hourly || hourly === KIT_HOURLY_CRON) return list
  return units.map(unit => {
    const moved = unit.scheduledTasks?.[KIT_HOURLY_CRON]
    if (unit.kind !== 'kit' || !unit.scheduledTasks || !moved) return unit
    const { [KIT_HOURLY_CRON]: _, ...rest } = unit.scheduledTasks
    return { ...unit, scheduledTasks: { ...rest, [hourly]: [...(rest[hourly] ?? []), ...moved] } }
  }) as unknown as readonly T[]
}
