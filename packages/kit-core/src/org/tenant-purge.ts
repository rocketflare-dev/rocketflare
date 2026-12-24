/**
 * `tenant.purge`: delete what a deleted tenant left OUTSIDE Postgres.
 *
 * Inside Postgres the FK cascade from `tenantRef()` is the whole cleanup, and it is complete. It
 * reaches nothing else, though — R2 objects under `tenants/<tenantId>/` sat there for the life of
 * the bucket — so this job is the other half, and it is a QUEUE message rather than best-effort
 * work in the delete route for the same reason `agent_run_effects` exists: a durable record with
 * at-least-once delivery beats a `waitUntil` that an isolate can drop on the floor.
 *
 * The tenant row is gone before the first delivery, so everything the purge needs is in the
 * payload; there is nothing left to look up.
 *
 * **Idempotent**: a second delivery lists an empty prefix and deletes nothing, and every plugin
 * hook promises the same, so a retry is free and a half-finished run resumes rather than restarts.
 */
import type { JobOf } from '@rocketflare/kit-contracts/registry/jobs'
import { purgeTenantObjects } from '../files/internal/storage'
import type { JobContext } from '../jobs/internal/consumer'
import { bumpPublicSiteSwitches } from './internal/public-site-switch'
import { runTenantDeletedHooks } from './internal/tenant-creation'

export async function handleTenantPurge(
  job: JobOf<'tenant.purge'>,
  ctx: JobContext
): Promise<void> {
  const { tenantId, tenantSlug } = job.payload

  // Plugins FIRST, and the order is a decision. A hook can never throw out of here (each is
  // try/caught), while the R2 purge below can and is then retried — so running storage first would
  // let a transient R2 outage delay every plugin's cleanup, and after `max_retries` skip it
  // entirely. Both halves are idempotent, so a retry re-running the hooks costs nothing.
  await runTenantDeletedHooks(ctx.db, tenantId, ctx.units, ctx.env, ctx.logger)

  // Both are tried on every delivery, so an outage of one never costs the other its retries.
  const outcomes = await Promise.allSettled([
    // The public pages an edge still holds: nothing on a cache hit asks whether the tenant exists.
    bumpPublicSiteSwitches(ctx.platform.publicSiteSwitches, ctx.units),
    purgeStorage(ctx, tenantId, tenantSlug),
  ])
  for (const outcome of outcomes) if (outcome.status === 'rejected') throw outcome.reason
}

async function purgeStorage(ctx: JobContext, tenantId: string, tenantSlug?: string): Promise<void> {
  const storage = ctx.platform.storage
  if (!storage) {
    // Permanent, so ACK rather than throw: no R2 binding means no objects were ever written, and
    // no number of retries can conjure one. Deliberately the opposite of `document.convert`, which
    // throws on a missing `FILES` — there the bytes exist and are unreachable, which is data loss;
    // here their absence IS the answer.
    ctx.logger.warn(
      { tenantId, tenantSlug },
      'tenant.purge: no FILES binding, no stored objects to delete'
    )
    return
  }

  // A thrown R2 error is RETRYABLE and is allowed to propagate: the alternative is a tenant's
  // files living on in the bucket for ever because one list call timed out.
  const deleted = await purgeTenantObjects(storage, tenantId)
  ctx.logger.info({ tenantId, tenantSlug, deleted }, 'tenant.purge: storage purged')
}
