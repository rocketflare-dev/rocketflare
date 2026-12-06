/**
 * A unit's cron task, run once per organisation by the kit: `perTenantTask` lists the tenants,
 * leaves out every one where the task's unit is turned off (Settings → Domains), and hands the
 * task each remaining `tenantId` in turn. A LEAF — the schema and types only — because
 * `@rocketflare/kit-sdk/jobs` re-exports it and is evaluated before the unit list is.
 *
 * A unit's task that must see EVERY organisation (a cleanup that also clears an organisation
 * where it is off, a sweep whose one statement spans tenants) is a plain `{ name, run }` marked
 * `allTenants: true`, and gets `ctx.tenantsOff` to skip by hand where that is right.
 */
import { asc } from 'drizzle-orm'
import { tenants } from '../../org/tables/tenants'
import type { ScheduledTask, TaskContext } from './scheduled'

export interface TenantTaskContext extends TaskContext {
  /** The organisation this call is for; never one where the task's unit or feature is off. */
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
  options: { feature?: string } = {}
): ScheduledTask {
  return {
    name,
    perTenant: true,
    ...(options.feature && { feature: options.feature }),
    async run(ctx) {
      const off = ctx.tenantsOff ?? new Set<string>()
      const rows = await ctx.db
        .select({ id: tenants.id })
        .from(tenants)
        .orderBy(asc(tenants.createdAt), asc(tenants.id))
      let failed = 0
      for (const { id } of rows) {
        if (off.has(id)) continue
        try {
          await forEachTenant({ ...ctx, tenantId: id })
        } catch (err) {
          failed++
          ctx.logger.error({ err, tenantId: id }, `${name}: failed for one organisation`)
        }
      }
      if (failed > 0) throw new Error(`${name}: failed for ${failed} organisation(s)`)
    },
  }
}
