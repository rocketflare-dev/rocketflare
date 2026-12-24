/**
 * A unit's cron task, run once per organisation by the kit: `perTenantTask` lists the active
 * tenants (a suspended organisation runs nothing), leaves out every one where the task's unit is
 * turned off (Settings → Domains), and hands the
 * task each remaining `tenantId` in turn, with a `db` scoped to it. A LEAF — the schema and types only — because
 * `@rocketflare/kit-sdk/jobs` re-exports it and is evaluated before the unit list is.
 *
 * A unit's task that must see EVERY organisation (a cleanup that also clears an organisation
 * where it is off, a sweep whose one statement spans tenants) is a plain `{ name, run }` marked
 * `allTenants: true`, and gets `ctx.tenantsOff` to skip by hand where that is right.
 */
import { asc, eq } from 'drizzle-orm'
import { tenantDatabase } from '../../db/client'
import { tenants } from '../../org/tables/tenants'
import type { ScheduledTask, TaskContext } from './scheduled'

export interface TenantTaskContext extends TaskContext {
  /**
   * The organisation this call is for; never a suspended one, nor one where the task's unit or
   * feature is off.
   */
  tenantId: string
}

/**
 * A task the kit runs once per organisation where its unit is on (and its `feature`, when it names
 * one), oldest organisation first. One
 * organisation failing is logged and the rest still run; the task then reports `failed`.
 */
export function iterateTenants(
  name: string,
  forEachTenant: (ctx: TenantTaskContext) => Promise<void>,
  options: {
    feature?: string
    /**
     * The organisations that may have something to do, read in one query: only these (that are
     * also active organisations, in the same order) are handed to the task, so an organisation
     * with nothing to do costs nothing beyond that query. Absent, every active organisation.
     */
    candidates?: (ctx: TaskContext) => Promise<Iterable<string>>
  } = {}
): ScheduledTask {
  return {
    name,
    perTenant: true,
    ...(options.feature && { feature: options.feature }),
    async run(ctx) {
      const off = ctx.tenantsOff ?? new Set<string>()
      const wanted = options.candidates ? new Set(await options.candidates(ctx)) : null
      if (wanted?.size === 0) return
      const all = await ctx.db
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.status, 'active'))
        .orderBy(asc(tenants.createdAt), asc(tenants.id))
      const rows = wanted ? all.filter(r => wanted.has(r.id)) : all
      let failed = 0
      for (const { id } of rows) {
        if (off.has(id)) continue
        try {
          await forEachTenant({ ...ctx, tenantId: id, db: tenantDatabase(ctx.db, id) })
        } catch (err) {
          failed++
          ctx.logger.error({ err, tenantId: id }, `${name}: failed for one organisation`)
        }
      }
      if (failed > 0) throw new Error(`${name}: failed for ${failed} organisation(s)`)
    },
  }
}
