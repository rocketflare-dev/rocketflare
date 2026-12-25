/**
 * Tenant creation — the single place an organisation comes into existence:
 * `createTenantForUser` is transactional (tenant + membership + settings row + activity) and is
 * called by `POST /api/tenants`, `onNoTenant` (open sign-up / single-tenant bootstrap), the
 * admin `new_org` approval and the seed script. `getSingleTenant` is the `TENANCY_MODE=single`
 * anchor: the first tenant row. `resolveOwnerTenant` picks the tenant that owns content served
 * without a signed-in member, in either tenancy mode.
 */

import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { MembershipRole, MembershipSource } from '@rocketflare/kit-contracts/org/tenants'
import { slugify } from '@rocketflare/kit-contracts/org/tenants'
import type { KitContractsSlice } from '@rocketflare/kit-contracts/registry/contracts'
import type { RegisteredBindings } from '@rocketflare/kit-contracts/registry/registry'
import { and, asc, eq, like, sql } from 'drizzle-orm'
import { recordActivityAs } from '../../activity/activity'
import type { CoreConfig } from '../../config'
import { randomToken } from '../../crypto/internal/ids'
import { asAppDatabase, asDatabaseOwner, type KitDatabase } from '../../db/client'
import { prefixPattern } from '../../db/internal/like'
import { newTenantFeatures } from '../../features/internal/features'
import { ConflictError, ForbiddenError } from '../../http/errors'
import { asCount } from '../../http/pagination'
import { markLetIn } from '../../identity/external-only'
import type { Logger } from '../../observability/logger'
import type { Actor } from '../../permissions/internal/actor'
import type { HostSlice } from '../../platform/host'
import {
  type Tenant,
  tenantCreationCounters,
  tenantSettings,
  tenants,
  tenantUsers,
  users,
} from '../../schema'
import { afterCommitFor } from '../../units/unit-hooks'
import type { AfterCommitContext, CoreUnit } from '../../units/units'

/** `slugify(name)`, with `-2`, `-3`… appended while the slug is taken. */
export async function uniqueSlug(db: KitDatabase, base: string, fallback = 'org'): Promise<string> {
  const root = slugify(base, fallback)
  const taken = new Set(
    (
      await db
        .select({ slug: tenants.slug })
        .from(tenants)
        .where(like(tenants.slug, prefixPattern(root)))
    ).map(r => r.slug)
  )
  if (!taken.has(root)) return root
  for (let i = 2; i < 1000; i++) {
    const candidate = `${root}-${i}`.slice(0, 63)
    if (!taken.has(candidate)) return candidate
  }
  return `${root}-${randomToken(4)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')}`
}

export interface CreateTenantForUserInput {
  name: string
  /** Explicit slug (must be free → 409 `slug_taken`), else derived from `name`. */
  slug?: string
  userId: string
  /**
   * Who creates it, what the `tenant.created` row is written as: the request's person
   * (`auth.actor`). `null` where none exists yet — a sign-in founding the person's first
   * organisation is issuing their first credential — or in a script (the seed).
   */
  actor: Actor | null | undefined
  role?: MembershipRole
  /** The founding membership's source (`manual` unless IdP-managed tenancy creates the tenant). */
  source?: MembershipSource
  /** The issuer's org id (`tenants.external_org_id`, IdP-managed tenancy). */
  externalOrgId?: string | null
  /** When the issuer last spoke about the tenant and this membership (`idp_synced_at`). */
  idpSyncedAt?: Date | null
  invitedByUserId?: string | null
  /**
   * The deployment's config: once the tenant has committed, its `onTenantCreated` hooks are handed
   * the features resolved for IT (`newTenantFeatures`), so a hook that seeds a feature's rows sees
   * exactly what the new organisation's first request will. `null` only for a script with no
   * deployment config (the seed): the hooks are then handed no features.
   */
  config: CoreConfig | null
  /**
   * The ceiling on organisations `userId` may own; the new one is refused with 403
   * `tenant_limit_reached` at it. Counted under a lock on the user row, so simultaneous creations
   * cannot pass it. The same number bounds the organisations `userId` may CREATE per UTC day
   * (`tenant_creation_counters`), deleted ones included. Omitted, there is no ceiling and nothing
   * is counted (sign-up, the admin paths, IdP-managed tenancy).
   */
  maxOwnedTenants?: number
  /** Every unit (`kit.units`): their `onTenantCreated` hooks run once the tenant has committed. */
  units: readonly CoreUnit[]
  /** The app's contracts (`kit.contracts`): the new tenant's features resolve over their registry. */
  contracts: KitContractsSlice<'features'>
}

function tenantLimitReached(): ForbiddenError {
  return new ForbiddenError(
    'You have reached the limit of organisations you can own',
    ERROR_CODES.tenantLimitReached
  )
}

/**
 * 403 `tenant_limit_reached` when `userId` already owns `max` organisations — the check every path
 * that GIVES someone ownership makes (creating one, a promotion to owner, accepting an owner
 * invitation). Takes a lock on the user row, so simultaneous grants cannot pass the ceiling; call
 * it inside the transaction that writes the owner row. A global admin is exempt. It counts across
 * organisations, so it steps past row-level security (`asDatabaseOwner`).
 */
export async function assertMayOwnAnother(tx: KitDatabase, userId: string, max: number) {
  const owned = await asDatabaseOwner(tx, async everywhere => {
    const [user] = await everywhere
      .select({ isGlobalAdmin: users.isGlobalAdmin })
      .from(users)
      .where(eq(users.id, userId))
      .for('update')
    if (!user || user.isGlobalAdmin) return null
    const [row] = await everywhere
      .select({ count: sql`count(*)` })
      .from(tenantUsers)
      .where(and(eq(tenantUsers.userId, userId), eq(tenantUsers.role, 'owner')))
    return asCount(row?.count)
  })
  if (owned !== null && owned >= max) throw tenantLimitReached()
}

/**
 * Count one creation against today (UTC), or refuse it at `max` with the same 403. The counter has
 * no foreign key to `tenants`, so deleting an organisation does not give the day's creation back:
 * one person creates at most `max` organisations a day, however many they delete.
 */
async function chargeTenantCreation(tx: KitDatabase, userId: string, max: number) {
  const [counted] = await tx
    .insert(tenantCreationCounters)
    .values({ userId, created: 1 })
    .onConflictDoUpdate({
      target: [tenantCreationCounters.userId, tenantCreationCounters.day],
      set: { created: sql`${tenantCreationCounters.created} + 1` },
      setWhere: sql`${tenantCreationCounters.created} < ${max}`,
    })
    .returning({ created: tenantCreationCounters.created })
  if (!counted) throw tenantLimitReached()
}

/** Nightly prune: counters from before yesterday can no longer limit anything. */
export async function pruneTenantCreationCounters(db: KitDatabase): Promise<number> {
  const rows = await db
    .delete(tenantCreationCounters)
    .where(sql`${tenantCreationCounters.day} < (now() at time zone 'utc')::date - 1`)
    .returning({ userId: tenantCreationCounters.userId })
  return rows.length
}

export async function createTenantForUser(
  db: KitDatabase,
  input: CreateTenantForUserInput
): Promise<Tenant> {
  const slug = input.slug ?? (await uniqueSlug(db, input.name))
  if (input.slug) {
    const clash = await db.query.tenants.findFirst({ where: eq(tenants.slug, slug) })
    if (clash) throw new ConflictError('That slug is already taken', 'slug_taken')
  }
  const role = input.role ?? 'owner'
  const tenant = await db.transaction(async tx => {
    if (input.maxOwnedTenants !== undefined) {
      await assertMayOwnAnother(tx, input.userId, input.maxOwnedTenants)
      await chargeTenantCreation(tx, input.userId, input.maxOwnedTenants)
    }
    const [tenant] = await tx
      .insert(tenants)
      .values({
        name: input.name,
        slug,
        externalOrgId: input.externalOrgId ?? null,
        idpSyncedAt: input.idpSyncedAt ?? null,
      })
      .returning()
    if (!tenant) throw new Error('createTenantForUser: insert returned no row')
    await tx.insert(tenantUsers).values({
      tenantId: tenant.id,
      userId: input.userId,
      role,
      source: input.source ?? 'manual',
      idpSyncedAt: input.idpSyncedAt ?? null,
      invitedByUserId: input.invitedByUserId ?? null,
    })
    await markLetIn(tx, input.userId)
    await tx.insert(tenantSettings).values({ tenantId: tenant.id }).onConflictDoNothing()
    await recordActivityAs(
      tx,
      {
        tenantId: tenant.id,
        userId: input.userId,
        type: 'tenant.created',
        subjectType: 'Tenant',
        subjectId: tenant.id,
        metadata: { name: tenant.name, slug: tenant.slug },
      },
      input.actor
    )
    return tenant
  })
  await onTenantCreated(db, input.config, input, tenant, input.userId)
  return tenant
}

/**
 * Post-commit hooks for a new organisation. Best-effort and OUTSIDE the transaction — nothing here
 * may break sign-up or invite accept.
 *
 * The kit's own units contribute none: every hook is a plugin's or a domain's, run in unit order,
 * each in its OWN try/catch, so one unit's bad hook costs neither the next its rows nor anybody a
 * sign-up. The contract each must keep:
 * post-commit, idempotent, and with a lazy repair path of its own (the
 * analytics plugin's is `ensureDefaultDashboards` on every `GET /api/analytics/pages`), because a
 * swallowed failure here is a tenant that quietly starts life half-seeded.
 */
async function onTenantCreated(
  db: KitDatabase,
  cfg: CoreConfig | null,
  host: HostSlice<'features'>,
  tenant: Tenant,
  userId: string
): Promise<void> {
  let features: readonly string[] = []
  try {
    if (cfg) features = await newTenantFeatures(db, cfg, host, tenant.id)
  } catch {
    // Best-effort like the hooks: a hook seeded with no features is repaired lazily, as ever.
  }
  for (const unit of host.units) {
    try {
      await unit.hooks?.onTenantCreated?.(asAppDatabase(db), tenant, userId, features, {
        units: host.units,
      })
    } catch {
      // Best-effort: the plugin owns its repair path.
    }
  }
}

/**
 * Post-delete hooks for an organisation that is gone (`tenant.purge`). The mirror of
 * `onTenantCreated` and the same contract — best-effort, idempotent, each plugin in its own
 * try/catch — with one difference that matters: this runs from a QUEUE consumer, so a failure here
 * is logged rather than swallowed silently, and the job still acks. A plugin whose hook throws must
 * not make the purge retry for ever, because every retry re-runs core's own deletion too.
 *
 * `units` is the job's (`kit.units`), in list order.
 */
export async function runTenantDeletedHooks(
  db: KitDatabase,
  tenantId: string,
  units: readonly CoreUnit[],
  env: RegisteredBindings,
  logger?: Logger
): Promise<void> {
  for (const unit of units) {
    try {
      await unit.hooks?.onTenantDeleted?.(asAppDatabase(db), tenantId, env)
    } catch (err) {
      logger?.warn(
        { err, tenantId, plugin: unit.id },
        'tenant.purge: plugin onTenantDeleted hook failed'
      )
    }
  }
}

/**
 * After a tenant's status changed (`setTenantSuspended`): every unit's `onTenantStatusChanged`, in
 * unit order, each in its own try/catch, a failure logged and swallowed — the status change has
 * committed and stands whatever a unit does. Each is handed `afterCommitFor(unit, after)`, its
 * platform stamping the unit; with no `after` (an app's own `setTenantSuspendedAs` call that passed
 * no `cfg`) the hooks still run, handed none.
 */
export async function runTenantStatusChangedHooks(
  db: KitDatabase,
  tenantId: string,
  status: 'active' | 'suspended',
  units: readonly CoreUnit[],
  env: RegisteredBindings,
  logger: Pick<Logger, 'warn'> | undefined,
  after?: AfterCommitContext
): Promise<void> {
  for (const unit of units) {
    const hook = unit.hooks?.onTenantStatusChanged
    if (!hook) continue
    try {
      const handed = after ? afterCommitFor(unit, after) : undefined
      await hook(asAppDatabase(db), tenantId, status, env, handed)
    } catch (err) {
      logger?.warn(
        { err, tenantId, status, plugin: unit.id },
        'tenant status: plugin onTenantStatusChanged hook failed'
      )
    }
  }
}

/**
 * `TENANCY_MODE=single`: the one tenant everybody joins — the oldest row. Read past row-level
 * security: an organisation that saw only itself would always look like the oldest.
 */
export async function getSingleTenant(db: KitDatabase): Promise<Tenant | null> {
  const [row] = await asDatabaseOwner(db, everywhere =>
    everywhere.select().from(tenants).orderBy(asc(tenants.createdAt)).limit(1)
  )
  return row ?? null
}

/**
 * The tenant that owns a public surface: the one tenant under `single`, the tenant named by
 * `ownerSlug` under `multi`. Null when there is none, or when it is not `active`, so a suspended
 * tenant's content stops being served in both modes.
 */
export async function resolveOwnerTenant(
  db: KitDatabase,
  config: Pick<CoreConfig, 'TENANCY_MODE'>
): Promise<Tenant | null>
/**
 * @deprecated Use resolvePublicSiteTenant: naming the owner by slug is deprecated, because a slug can be renamed and
 * taken by another organisation. Bind the host to a tenant id in its hosts var instead. The call
 * without a slug (`TENANCY_MODE=single`) is not deprecated.
 */
export async function resolveOwnerTenant(
  db: KitDatabase,
  config: Pick<CoreConfig, 'TENANCY_MODE'>,
  ownerSlug?: string
): Promise<Tenant | null>
export async function resolveOwnerTenant(
  db: KitDatabase,
  config: Pick<CoreConfig, 'TENANCY_MODE'>,
  ownerSlug?: string
): Promise<Tenant | null> {
  const tenant = await findOwnerTenant(db, config, ownerSlug)
  return tenant?.status === 'active' ? tenant : null
}

async function findOwnerTenant(
  db: KitDatabase,
  config: Pick<CoreConfig, 'TENANCY_MODE'>,
  ownerSlug?: string
): Promise<Tenant | null> {
  if (config.TENANCY_MODE === 'single') return getSingleTenant(db)
  if (!ownerSlug) return null
  const [row] = await asDatabaseOwner(db, everywhere =>
    everywhere.select().from(tenants).where(eq(tenants.slug, ownerSlug)).limit(1)
  )
  return row ?? null
}
