/**
 * What is Cloudflare's alone in the storage members of the platform seam, without a database. The
 * capability's rules (round trip, copies, overwrite, `ifAbsent`, delete, paging, presign, named
 * stores) are the conformance suite's (`platform-storage-conformance.test.ts`), run on Cloudflare
 * and on the in-memory store. Here:
 *
 * - the builder (and the app's `kit.platform`) yields `storage` over `FILES` whenever it is bound,
 *   `bucket(binding)` over any bound bucket, and `null` for either without one;
 * - `presignPut` exists exactly when the R2 key pair AND the bucket's S3 name are set — else the
 *   upload service falls back to the Worker's own URL — and signs byte for byte what the upload
 *   service signed before the platform held it: `PUT`, the account's R2 origin, `/<bucket>/<key>`,
 *   region `auto`, the expiry, and `content-length;content-type;host;if-none-match` (a golden URL
 *   at a fixed instant);
 * - `put(…, { ifAbsent: true })` is ONE conditional write (R2's `onlyIf`), never a check then a
 *   write, and a plain put carries no condition; an object written without a type reads as
 *   `application/octet-stream`;
 * - a guard that the neutral files name no R2 type, read no bucket binding and import nothing
 *   from `platform/cloudflare/`.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { StorageObjectExistsError } from '@rocketflare/kit-core/platform/types'
import { MemoryStorage } from '@rocketflare/kit-core/testing/internal/storage'
import { fileOf } from '@rocketflare/kit-tools/repository/kit-files'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadConfig } from '@/config'
import { kit } from '@/kit'
import { cloudflarePlatform } from '../../src/platform'
import { cloudflareBucket, cloudflareStorage, createR2Storage } from '../../src/storage'
import { createTestEnv, MemoryR2Bucket, stubs } from '../../src/testing/internal/bindings'

const SIGNING = {
  R2_ACCOUNT_ID: 'acct123',
  R2_ACCESS_KEY_ID: 'AKIDEXAMPLE',
  R2_SECRET_ACCESS_KEY: 'secret',
  FILES_BUCKET_NAME: 'rf-files',
}
const KEY = 'tenants/11111111-1111-4111-8111-111111111111/uploads/u1-Q3_report.txt'
const T0 = Date.UTC(2026, 11, 1, 12, 0, 0)
/**
 * What the upload service's own `presignUrl` call (before the platform held it) produced for these
 * inputs at T0 — computed from that code, not from this implementation.
 */
const GOLDEN_URL =
  'https://acct123.r2.cloudflarestorage.com/rf-files/tenants/11111111-1111-4111-8111-111111111111/uploads/u1-Q3_report.txt' +
  '?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIDEXAMPLE%2F20261201%2Fauto%2Fs3%2Faws4_request' +
  '&X-Amz-Date=20261201T120000Z&X-Amz-Expires=600' +
  '&X-Amz-SignedHeaders=content-length%3Bcontent-type%3Bhost%3Bif-none-match' +
  '&X-Amz-Signature=3ef4f1f46a58e29b75f3ab5c8e3d8cee037b6d27d75a11474133dda9f184fba5'

afterEach(() => vi.useRealTimers())

describe('Cloudflare: the platform builder', () => {
  it('yields the FILES store, and any bound bucket by name, whenever they are bound', async () => {
    const media = new MemoryR2Bucket()
    const env = createTestEnv({ MEDIA: media as unknown as R2Bucket })
    for (const platform of [
      cloudflarePlatform(env, loadConfig(env)),
      kit.platform(env, loadConfig(env)),
    ]) {
      expect(platform.storage).not.toBeNull()
      expect(platform.bucket('FILES')).not.toBeNull()
      expect(platform.bucket('MEDIA')).not.toBeNull()
    }
    const platform = cloudflarePlatform(env, loadConfig(env))
    await platform.storage?.put('a', 'x', { contentType: 'text/plain' })
    await platform.bucket('MEDIA')?.put('b', 'y', { contentType: 'text/plain' })
    expect([...stubs(env).files.objects.keys()]).toEqual(['a'])
    expect([...media.objects.keys()]).toEqual(['b'])
  })

  it('yields null without the binding: each caller answers as it did (503, ack, left behind)', () => {
    const env = createTestEnv({ FILES: undefined })
    const platform = cloudflarePlatform(env, loadConfig(env))
    expect(platform.storage).toBeNull()
    expect(platform.bucket('FILES')).toBeNull()
    expect(platform.bucket('UNBOUND_BUCKET', 'some-name')).toBeNull()
  })

  it('presigns only with the key pair AND the bucket’s S3 name', () => {
    const plain = createTestEnv()
    expect(cloudflareStorage(plain, loadConfig(plain))?.presignPut).toBeUndefined()
    const noName = createTestEnv({ ...SIGNING, FILES_BUCKET_NAME: undefined })
    expect(cloudflareStorage(noName, loadConfig(noName))?.presignPut).toBeUndefined()
    const noSecret = createTestEnv({ ...SIGNING, R2_SECRET_ACCESS_KEY: undefined })
    expect(cloudflareStorage(noSecret, loadConfig(noSecret))?.presignPut).toBeUndefined()
    const signing = createTestEnv(SIGNING)
    const cfg = loadConfig(signing)
    expect(cloudflareStorage(signing, cfg)?.presignPut).toBeTypeOf('function')
    // A named bucket signs under the S3 name it is given, never FILES_BUCKET_NAME.
    expect(cloudflareBucket(signing, cfg, 'FILES')?.presignPut).toBeUndefined()
    expect(cloudflareBucket(signing, cfg, 'FILES', 'other')?.presignPut).toBeTypeOf('function')
  })
})

describe('Cloudflare: the R2 presigned PUT', () => {
  it('signs exactly the request the upload service always signed (golden, at a fixed instant)', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(T0)
    const env = createTestEnv(SIGNING)
    const storage = cloudflareStorage(env, loadConfig(env))
    const signed = await storage?.presignPut?.(KEY, {
      contentType: 'text/plain',
      contentLength: 12,
      expiresInSeconds: 600,
    })
    expect(signed).toEqual({
      url: GOLDEN_URL,
      headers: { 'Content-Type': 'text/plain', 'If-None-Match': '*' },
      expiresAt: new Date(T0 + 600_000),
    })
    const url = new URL(signed?.url ?? '')
    expect(url.origin).toBe('https://acct123.r2.cloudflarestorage.com')
    expect(url.pathname).toBe(`/rf-files/${KEY}`)
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
      'X-Amz-Credential': 'AKIDEXAMPLE/20261201/auto/s3/aws4_request',
      'X-Amz-Date': '20261201T120000Z',
      'X-Amz-Expires': '600',
      'X-Amz-SignedHeaders': 'content-length;content-type;host;if-none-match',
    })
    expect(url.search).not.toContain('secret')
  })

  it('signs for the jurisdiction’s endpoint under DATA_JURISDICTION, a plugin’s bucket too', async () => {
    const env = createTestEnv({ ...SIGNING, DATA_JURISDICTION: 'eu' })
    const cfg = loadConfig(env)
    const options = { contentType: 'text/plain', contentLength: 12, expiresInSeconds: 600 }
    const files = new URL(
      (await cloudflareStorage(env, cfg)?.presignPut?.(KEY, options))?.url ?? ''
    )
    expect(files.origin).toBe('https://acct123.eu.r2.cloudflarestorage.com')
    expect(files.pathname).toBe(`/rf-files/${KEY}`)
    // The host is signed: a URL moved to the default endpoint would not verify.
    expect(files.searchParams.get('X-Amz-SignedHeaders')).toContain('host')
    const other = await cloudflareBucket(env, cfg, 'FILES', 'other')?.presignPut?.(KEY, options)
    expect(new URL(other?.url ?? '').origin).toBe('https://acct123.eu.r2.cloudflarestorage.com')
  })
})

describe('Cloudflare: the R2 conditional write', () => {
  it('ifAbsent is one conditional put each, never a check then a write', async () => {
    const bucket = new MemoryR2Bucket()
    const storage = createR2Storage(bucket as unknown as R2Bucket)
    const put = vi.spyOn(bucket, 'put')
    await storage.put('k', 'first', { contentType: 'text/plain', ifAbsent: true })
    await expect(
      storage.put('k', 'second', { contentType: 'text/plain', ifAbsent: true })
    ).rejects.toBeInstanceOf(StorageObjectExistsError)
    expect(put).toHaveBeenCalledTimes(2)
    expect(put.mock.calls[0]?.[2]).toMatchObject({ onlyIf: { etagDoesNotMatch: '*' } })
  })

  it('a plain put carries no condition', async () => {
    const bucket = new MemoryR2Bucket()
    const put = vi.spyOn(bucket, 'put')
    await createR2Storage(bucket as unknown as R2Bucket).put('k', 'a', {
      contentType: 'text/plain',
    })
    expect(put.mock.calls[0]?.[2]).not.toHaveProperty('onlyIf')
  })

  it('reads an object written without a type as application/octet-stream', async () => {
    const bucket = new MemoryR2Bucket()
    await bucket.put('raw', 'x')
    const storage = createR2Storage(bucket as unknown as R2Bucket)
    expect((await storage.head('raw'))?.contentType).toBe('application/octet-stream')
  })
})

describe('the in-memory store', () => {
  it('signs only when asked to, so a test reaches the Worker upload fallback by default', () => {
    expect(new MemoryStorage().presignPut).toBeUndefined()
    expect(new MemoryStorage({ presign: true }).presignPut).toBeTypeOf('function')
  })
})

describe('the neutral side names no R2', () => {
  // These hold the upload policy and its callers; only `src/platform/cloudflare/` may know it is
  // R2. The upload service's nightly prune reaches its buckets through the cron's platform too.
  const NEUTRAL = [
    'kit-core/platform/types',
    'kit-core/files/internal/storage',
    'kit-core/files/uploads',
    'kit-core/files/upload-targets',
    'apps/web/src/api/routes/files.ts',
    'apps/web/src/api/routes/ai-documents.ts',
    'apps/web/src/api/routes/uploads.ts',
    'kit-core/org/tenant-purge',
    'kit-ai/knowledge/documents/document-convert',
  ]
  /** A kit key's or an app path's text (`packages/kit-tools/src/repository/kit-files.mjs`), wherever the file is. */
  const source = (file: string) =>
    readFileSync(fileURLToPath(new URL(`../../../../${fileOf(file)}`, import.meta.url)), 'utf8')

  it.each(NEUTRAL)('%s', file => {
    const text = source(file)
    expect(text).not.toMatch(/\bR2(Bucket|Object|Objects|ObjectBody|Conditional)\b/)
    expect(text).not.toMatch(/\.FILES\b/)
    expect(text).not.toMatch(/\bcreateR2Storage\b|\bpresignUrl\b|\bonlyIf\b/)
    expect(text).not.toMatch(/from '[^']*(platform\/cloudflare|kit-platform-cloudflare)(\/|')/)
    // No binding read by name and no runtime env type: a store comes from the platform.
    expect(text).not.toMatch(/\bCloudflare\.Env\b|\benv\[/)
  })

  it('the R2 implementation loads outside the Workers runtime', () => {
    // `pnpm seed` and the plugin API reach `cloudflarePlatform` under Node.
    for (const file of [
      'kit-platform-cloudflare/storage',
      'kit-platform-cloudflare/internal/sigv4',
    ]) {
      expect(source(file)).not.toMatch(/from 'cloudflare:workers'/)
    }
  })
})
