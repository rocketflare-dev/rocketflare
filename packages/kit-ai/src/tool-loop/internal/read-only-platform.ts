/** A platform and bindings that read: the store refuses a write; the queue, the run engine and every binding refuse everything. */
import type { StorageService } from '@rocketflare/kit-core/files/internal/storage'
import { EMPTY_PLATFORM, type Platform } from '@rocketflare/kit-core/platform/types'
import { ReadOnlyConnectionError } from './tool-person'

const refuse = async (): Promise<never> => {
  throw new ReadOnlyConnectionError()
}

/** A store that reads. */
function readOnlyStorage(store: StorageService | null): StorageService | null {
  return (
    store && {
      get: key => store.get(key),
      head: key => store.head(key),
      list: prefix => store.list(prefix),
      listPage: (prefix, options) => store.listPage(prefix, options),
      put: refuse,
      delete: refuse,
      deleteMany: refuse,
    }
  )
}

/** What reading needs of a platform; the queue and the run engine refuse, the rest is absent. */
export function readOnlyPlatform(platform: Platform): Platform {
  return {
    ...EMPTY_PLATFORM,
    ai: platform.ai,
    converter: platform.converter,
    rateLimiter: platform.rateLimiter,
    versionId: platform.versionId,
    storage: readOnlyStorage(platform.storage),
    bucket: (binding, s3Name) => readOnlyStorage(platform.bucket(binding, s3Name)),
    jobs: platform.jobs && {
      contracts: platform.jobs.contracts,
      send: refuse,
      sendBatch: refuse,
    },
    runs: platform.runs && { create: refuse, get: refuse },
  }
}

const refuseNow = (): never => {
  throw new ReadOnlyConnectionError()
}

/** Stands in for one binding: it may be held and tested, and any use of it refuses. */
const NO_BINDING = new Proxy(() => {}, {
  get: (_, key) => (typeof key === 'string' ? refuseNow() : undefined),
  set: refuseNow,
  apply: refuseNow,
  construct: refuseNow,
})

/**
 * `env` with its plain values, and every live binding (a bucket, a queue, a database) refusing when it
 * is used: the kit cannot tell a read of one from a write. Refused then and not when it is named,
 * since a unit's builder may take one from `ctx.env` while it builds its list.
 */
export function readOnlyBindings<Env extends object | undefined>(env: Env): Env {
  return (
    env &&
    new Proxy(env, {
      get: (from, key) => {
        const value: unknown = Reflect.get(from, key)
        const live = typeof value === 'function' || (typeof value === 'object' && value !== null)
        return live ? NO_BINDING : value
      },
      set: refuseNow,
    })
  )
}
