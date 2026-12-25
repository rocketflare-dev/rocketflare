/** A platform that reads: its store refuses a write, and its queue and run engine refuse everything. */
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
