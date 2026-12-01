/**
 * `storage()` — the one body behind every plugin context's method of that name.
 *
 * `RequestCtx`, the background contexts (`JobCtx`, `CronCtx`, `EmailCtx`, `PublicCtx`), `AgentCtx`
 * and `ToolCtx` all answer the same `StorageService` over the `FILES` bucket, so a plugin's own
 * service function that takes a `StorageService` is callable from any of them. Keys are the
 * plugin's to build, under `tenants/<tenantId>/<plugin id>/…`: the tenant prefix is what the
 * `tenant.purge` job deletes, so an object anywhere else outlives its organisation.
 *
 * A missing binding is a 503 `storage_not_configured` — loud, because a silently absent bucket
 * loses bytes.
 *
 * A context built from a request or a core context that carries the platform hands in its
 * `platform.storage`. The others do not carry the platform yet, so their store is built from the
 * context's bindings here (`storageOf`) with the Cloudflare function — the same store the
 * request's platform holds. When every plugin context carries the platform, `storageOf` goes.
 */
import type { StorageService } from '../../api/services/storage'
import { ServiceUnavailableError } from '../../api/utils/core/errors'
import { cloudflareStorage, r2BucketOf } from '../../platform/cloudflare/storage'
import type { PluginContext } from './types'

/** The store, or the 503 when there is none. */
export function filesStorage(storage: StorageService | null): StorageService {
  if (!storage) {
    throw new ServiceUnavailableError('File storage is not configured', 'storage_not_configured')
  }
  return storage
}

/** The `FILES` store for a context's bindings; `null` without the binding. */
export function storageOf(ctx: Pick<PluginContext, 'env' | 'config'>): StorageService | null {
  return cloudflareStorage(ctx.env, ctx.config)
}

/**
 * The raw bucket a plugin upload target's `confirm` is handed (`PluginConfirmedUpload.bucket`):
 * the plugin API names the binding's own type there. Only called after the upload service found a
 * store under the same binding, so a missing one is a bug, not a configuration state.
 */
export function pluginUploadBucket(env: object, binding: string) {
  const bucket = r2BucketOf(env, binding)
  if (!bucket) throw new Error(`uploads: no bucket bound as ${binding}`)
  return bucket
}
