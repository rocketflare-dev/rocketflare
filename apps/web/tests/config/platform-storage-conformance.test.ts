/**
 * The storage conformance suite (`@testkit/conformance/platform/storage`) over the kit's two
 * implementations: the Cloudflare one — `platform.storage` and `platform.bucket()` as the app
 * builds them over the R2 binding fake, signing with an R2 key pair — and the in-memory store the
 * test kit hands tests (`MemoryStorage`), which has no `bucket()` of its own. Another runtime runs
 * the same suite with its own implementation.
 */

import type { StorageService } from '@rocketflare/kit-core/platform/types'
import { MemoryStorage } from '@rocketflare/kit-core/testing/internal/storage'
import { cloudflarePlatform } from '@rocketflare/kit-platform-cloudflare/platform'
import {
  createTestEnv,
  MemoryR2Bucket,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { describeStorage, type StorageImplementation } from '@testkit/conformance/platform/storage'
import { loadConfig } from '@/config'

/** The R2 key pair and the files bucket's S3 name: what makes `FILES` presign. */
const SIGNING = {
  R2_ACCOUNT_ID: 'acct123',
  R2_ACCESS_KEY_ID: 'AKIDEXAMPLE',
  R2_SECRET_ACCESS_KEY: 'secret',
  FILES_BUCKET_NAME: 'rf-files',
}

function platformOver(overrides: Record<string, unknown> = {}) {
  const env = createTestEnv(overrides)
  return cloudflarePlatform(env, loadConfig(env))
}

const cloudflare: StorageImplementation = {
  name: 'Cloudflare R2',
  create: () => platformOver().storage as StorageService,
  createSigning: () => platformOver(SIGNING).storage as StorageService,
  createBuckets: () => ({
    bucket: platformOver({ MEDIA: new MemoryR2Bucket() }).bucket,
    bound: ['FILES', 'MEDIA'],
    unbound: 'UNBOUND_BUCKET',
  }),
}

const memory: StorageImplementation = {
  name: 'in-memory store',
  create: () => new MemoryStorage(),
  createSigning: () => new MemoryStorage({ presign: true }),
}

describeStorage(cloudflare)
describeStorage(memory)
