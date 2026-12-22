/**
 * The units' hooks that are PART of an operation (`UnitHooks` in `units/units.ts`): run at a fixed
 * point inside it, unit by unit in list order, with no try/catch — a throw fails the operation, as
 * it would if the work were written inline (`onTenantDeleting` turns its throw into a 409 a global
 * admin may force past). This is how kit-core's org services reach the work of
 * the packages above it (the agents' runs, the MCP server's connections) without importing them:
 * the unit that owns the work declares it, and the service calls the units it is given.
 */

import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { RegisteredBindings } from '@rocketflare/kit-contracts/registry/registry'
import type { KitDatabase } from '../db/client'
import { asAppDatabase } from '../db/client'
import { ConflictError } from '../http/errors'
import { platformReplacingStampAs } from '../jobs/internal/job-actor'
import type { Logger } from '../observability/logger'
import type { Tenant } from '../org/tables/tenants'
import type { Actor } from '../permissions/internal/actor'
import { systemActor } from '../permissions/internal/system-actor'
import type {
  AfterCommitContext,
  BeforeMembershipEndedContext,
  CoreUnit,
  MembershipEnded,
  TenantDeletionRefusal,
  TenantSuspendedContext,
} from './units'

/** After the status write of a suspension, before its activity row and status hooks. */
export async function runTenantSuspendedHooks(
  db: KitDatabase,
  tenantId: string,
  units: readonly CoreUnit[],
  ctx: Omit<TenantSuspendedContext, 'units'>
): Promise<void> {
  const handed = { ...ctx, units }
  for (const unit of units) {
    await unit.hooks?.onTenantSuspended?.(asAppDatabase(db), tenantId, handed)
  }
}

/**
 * What {@link runBeforeMembershipEndedHooks} hands each unit besides the event: the request's
 * `after` (config, logger; absent, no hook runs) and who ended the membership (absent: a
 * provider's sync, each unit then runs as its own system actor).
 */
export interface BeforeMembershipEndedInput {
  readonly after: AfterCommitContext | undefined
  readonly units: readonly CoreUnit[]
  readonly actor?: Actor
}

/**
 * BEFORE the transaction that ends a membership, handed the database (never a `tx`): every unit's
 * `beforeMembershipEnded`, in list order, no try/catch. The hook is where a person's credentials
 * are revoked at an outside service, so it makes network calls, and a transaction is never held
 * open across one; the delete (and the hook's own cascade) comes after it, in the operation's
 * transaction. No `after`, no calls.
 */
export async function runBeforeMembershipEndedHooks(
  db: KitDatabase,
  event: MembershipEnded,
  input: BeforeMembershipEndedInput
): Promise<void> {
  const { after, units } = input
  if (!after) return
  for (const unit of units) {
    const ctx: BeforeMembershipEndedContext = {
      config: after.config,
      logger: after.logger,
      units,
      actor: input.actor ?? systemActor(unit.id),
    }
    await unit.hooks?.beforeMembershipEnded?.(asAppDatabase(db), event, ctx)
  }
}

/** Inside the transaction that removed a membership or set a block: a throw rolls it back. */
export async function runMembershipEndedHooks(
  tx: KitDatabase,
  units: readonly CoreUnit[],
  event: MembershipEnded
): Promise<void> {
  for (const unit of units) await unit.hooks?.onMembershipEnded?.(asAppDatabase(tx), event)
}

/**
 * `after` as one unit's after-commit hook receives it: its platform's `jobs` stamps the unit's
 * system actor in place of the request's person, so what the hook queues into an organisation
 * that person is not a member of is not refused `enqueuer_lost_access`. The activity rows the act
 * wrote still name the person.
 */
export function afterCommitFor(
  unit: Pick<CoreUnit, 'id'>,
  after: AfterCommitContext
): AfterCommitContext {
  return { ...after, platform: platformReplacingStampAs(after.platform, systemActor(unit.id)) }
}

/**
 * NOT part of the operation, unlike the hooks above: after the transaction that ended the
 * memberships has committed, every unit's `afterMembershipEnded` once with every ending the act
 * made, unit by unit in list order, each as its own unit (`afterCommitFor`) and in its own
 * try/catch, a failure logged and swallowed. The memberships stay ended whatever a unit does. No
 * endings, no calls; no `after` (an app's own call that passed none), no calls.
 */
export async function runAfterMembershipEndedHooks(
  db: KitDatabase,
  units: readonly CoreUnit[],
  endings: readonly MembershipEnded[],
  after: AfterCommitContext | undefined
): Promise<void> {
  if (!after || endings.length === 0) return
  for (const unit of units) {
    const hook = unit.hooks?.afterMembershipEnded
    if (!hook) continue
    try {
      await hook(asAppDatabase(db), endings, afterCommitFor(unit, after))
    } catch (err) {
      after.logger.warn(
        { err, userIds: endings.map(e => e.userId), plugin: unit.id },
        'membership ended: unit afterMembershipEnded hook failed'
      )
    }
  }
}

/** How long one unit's `onTenantDeleting` may take before it counts as failed. */
export const TENANT_DELETING_HOOK_TIMEOUT_MS = 10_000

export interface TenantDeletingHooksOptions {
  /** A global admin's override: skip a unit whose hook threw or timed out. Never a refusal. */
  readonly force?: boolean
  readonly logger?: Pick<Logger, 'warn'>
  /** Tests only: the time limit per hook. */
  readonly timeoutMs?: number
}

/** `work`, or a rejection once `timeoutMs` has passed. The work is abandoned, not cancelled. */
async function withinTimeout<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const expiry = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${timeoutMs} ms`)), timeoutMs)
  })
  try {
    return await Promise.race([work, expiry])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Before the cascade, with the organisation's rows intact: every unit's `onTenantDeleting`, in
 * list order, each under {@link TENANT_DELETING_HOOK_TIMEOUT_MS}, stopping at the first unit that
 * objects. A refusal is 409 `tenant_deletion_refused` with the unit's reason, forced or not; a
 * throw or a timeout is 409 `tenant_deletion_hook_failed` naming the unit (never its error text),
 * unless `force`, which logs it and goes on. Answers the units a forced run skipped.
 */
export async function runTenantDeletingHooks(
  db: KitDatabase,
  tenant: Tenant,
  units: readonly CoreUnit[],
  env: RegisteredBindings,
  options: TenantDeletingHooksOptions = {}
): Promise<{ skippedUnits: string[] }> {
  const timeoutMs = options.timeoutMs ?? TENANT_DELETING_HOOK_TIMEOUT_MS
  const skippedUnits: string[] = []
  for (const unit of units) {
    const hook = unit.hooks?.onTenantDeleting
    if (!hook) continue
    // biome-ignore lint/suspicious/noConfusingVoidType: the hook's own answer: a refusal or nothing
    let answer: TenantDeletionRefusal | void
    try {
      answer = await withinTimeout(hook(asAppDatabase(db), tenant, env), timeoutMs)
    } catch (err) {
      options.logger?.warn(
        { err, tenantId: tenant.id, plugin: unit.id, forced: options.force === true },
        'tenant delete: unit onTenantDeleting hook failed'
      )
      if (!options.force) {
        throw new ConflictError(
          `The organisation was not deleted: ${unit.id} could not prepare for it.`,
          ERROR_CODES.tenantDeletionHookFailed,
          { unit: unit.id }
        )
      }
      skippedUnits.push(unit.id)
      continue
    }
    if (answer) {
      throw new ConflictError(
        answer.refuse || `${unit.id} does not allow this organisation to be deleted.`,
        ERROR_CODES.tenantDeletionRefused,
        { unit: unit.id }
      )
    }
  }
  return { skippedUnits }
}
