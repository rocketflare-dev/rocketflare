/**
 * `storage()` — the one body behind every plugin context's method of that name.
 *
 * `RequestCtx`, the background contexts (`JobCtx`, `CronCtx`, `EmailCtx`, `PublicCtx`), `AgentCtx`
 * and `ToolCtx` all answer the same `StorageService` over the `FILES` bucket, so a plugin's own
 * service function that takes a `StorageService` is callable from any of them. Keys are the
 * plugin's to build, under `tenants/<tenantId>/<plugin id>/…`: the tenant prefix is what the
 * `tenant.purge` job deletes, so an object anywhere else outlives its organisation.
 *
 * A missing store is a 503 `storage_not_configured` — loud, because a silently absent bucket
 * loses bytes. The store is the context's `platform.storage`, built once by its invocation.
 */
import type { StorageService } from '@rocketflare/kit-core/files/internal/storage'
import { ServiceUnavailableError } from '@rocketflare/kit-core/http/errors'

/** The store, or the 503 when there is none. */
export function filesStorage(storage: StorageService | null): StorageService {
  if (!storage) {
    throw new ServiceUnavailableError('File storage is not configured', 'storage_not_configured')
  }
  return storage
}
