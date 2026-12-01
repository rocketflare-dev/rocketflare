/**
 * The storage members of the platform seam, without a database:
 *
 * - the Cloudflare builder (and the app's `host.platform`) yields `storage` over `FILES` whenever
 *   it is bound, `bucket(binding)` over any bound bucket, and `null` for either without one;
 * - `presignPut` exists exactly when the R2 key pair AND the bucket's S3 name are set — else the
 *   upload service falls back to the Worker's own URL — and signs byte for byte what the upload
 *   service signed before the platform held it: `PUT`, the account's R2 origin, `/<bucket>/<key>`,
 *   region `auto`, the expiry, and `content-length;content-type;host;if-none-match` (a golden URL
 *   at a fixed instant);
 * - `put(…, { ifAbsent: true })` is ONE conditional write (R2's `onlyIf`), refusing with
 *   `StorageObjectExistsError` and writing nothing;
 * - the neutral `MemoryStorage` keeps the same rules;
 * - a guard that the neutral files name no R2 type, read no bucket binding and import nothing
 *   from `platform/cloudflare/`.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadConfig } from '@/config'
import { host } from '@/host'
import { cloudflarePlatform } from '@/platform/cloudflare/platform'
import { cloudflareBucket, cloudflareStorage, createR2Storage } from '@/platform/cloudflare/storage'
import { StorageObjectExistsError } from '@/platform/types'
import { createTestEnv, MemoryR2Bucket, stubs } from '../mocks/bindings'
import { MemoryStorage } from '../mocks/storage'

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

describe('the platform builder', () => {
  it('yields the FILES store, and any bound bucket by name, whenever they are bound', async () => {
    const media = new MemoryR2Bucket()
    const env = createTestEnv({ MEDIA: media as unknown as R2Bucket })
    for (const platform of [
      cloudflarePlatform(env, loadConfig(env)),
      host.platform(env, loadConfig(env)),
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

describe('the R2 presigned PUT', () => {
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

  it('a different length, type or expiry is a different signature', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(T0)
    const env = createTestEnv(SIGNING)
    const storage = cloudflareStorage(env, loadConfig(env))
    const sign = (contentType: string, contentLength: number, expiresInSeconds: number) =>
      storage?.presignPut?.(KEY, { contentType, contentLength, expiresInSeconds })
    const urls = new Set(
      (
        await Promise.all([
          sign('text/plain', 12, 600),
          sign('text/plain', 13, 600),
          sign('text/html', 12, 600),
          sign('text/plain', 12, 601),
        ])
      ).map(s => s?.url)
    )
    expect(urls.size).toBe(4)
  })
})

describe('the R2 conditional write', () => {
  it('ifAbsent writes once and refuses a second write with StorageObjectExistsError', async () => {
    const bucket = new MemoryR2Bucket()
    const storage = createR2Storage(bucket as unknown as R2Bucket)
    const put = vi.spyOn(bucket, 'put')
    await storage.put('k', 'first', { contentType: 'text/plain', ifAbsent: true })
    await expect(
      storage.put('k', 'second', { contentType: 'text/plain', ifAbsent: true })
    ).rejects.toBeInstanceOf(StorageObjectExistsError)
    expect(new TextDecoder().decode(bucket.objects.get('k')?.body)).toBe('first')
    // One conditional put each — never a check-then-write.
    expect(put).toHaveBeenCalledTimes(2)
    expect(put.mock.calls[0]?.[2]).toMatchObject({ onlyIf: { etagDoesNotMatch: '*' } })
  })

  it('a plain put carries no condition and overwrites', async () => {
    const bucket = new MemoryR2Bucket()
    const storage = createR2Storage(bucket as unknown as R2Bucket)
    const put = vi.spyOn(bucket, 'put')
    await storage.put('k', 'a', { contentType: 'text/plain' })
    await storage.put('k', 'b', { contentType: 'text/plain' })
    expect(put.mock.calls[0]?.[2]).not.toHaveProperty('onlyIf')
    expect(new TextDecoder().decode(bucket.objects.get('k')?.body)).toBe('b')
  })
})

describe('the neutral in-memory store', () => {
  it('keeps the store’s rules: ifAbsent, idempotent delete, paged listing', async () => {
    const storage = new MemoryStorage()
    const plain = { contentType: 'text/plain' }
    await storage.put('p/1', 'a', { ...plain, ifAbsent: true })
    await expect(storage.put('p/1', 'b', { ...plain, ifAbsent: true })).rejects.toBeInstanceOf(
      StorageObjectExistsError
    )
    await storage.put('p/2', 'c', plain)
    await storage.put('q/1', 'd', plain)
    const first = await storage.listPage('p/', { limit: 1 })
    expect(first.objects.map(o => o.key)).toEqual(['p/1'])
    const second = await storage.listPage('p/', { limit: 1, cursor: first.cursor })
    expect(second).toMatchObject({ objects: [{ key: 'p/2' }], cursor: undefined })
    await storage.delete('missing')
    await storage.deleteMany(['p/1', 'p/2'])
    expect((await storage.list('')).map(o => o.key)).toEqual(['q/1'])
    expect(storage.presignPut).toBeUndefined()
    expect(new MemoryStorage({ presign: true }).presignPut).toBeTypeOf('function')
  })
})

describe('the neutral side names no R2', () => {
  // These hold the upload policy and its callers; only `src/platform/cloudflare/` may know it is
  // R2. `services/uploads/service.ts` is checked apart: its nightly prune is the one bucket read
  // left, until a cron task is handed a platform.
  const NEUTRAL = [
    'platform/types.ts',
    'api/services/storage.ts',
    'api/services/uploads/targets.ts',
    'api/routes/files.ts',
    'api/routes/ai-documents.ts',
    'api/routes/uploads.ts',
    'api/queues/handlers/tenant-purge.ts',
    'api/queues/handlers/document-convert.ts',
  ]
  const source = (file: string) =>
    readFileSync(fileURLToPath(new URL(`../../src/${file}`, import.meta.url)), 'utf8')

  it.each(NEUTRAL)('%s', file => {
    const text = source(file)
    expect(text).not.toMatch(/\bR2(Bucket|Object|Objects|ObjectBody|Conditional)\b/)
    expect(text).not.toMatch(/\.FILES\b/)
    expect(text).not.toMatch(/\bcreateR2Storage\b|\bpresignUrl\b/)
    expect(text).not.toMatch(/from '[^']*platform\/cloudflare\//)
  })

  it('the upload service signs and writes only through the store', () => {
    const text = source('api/services/uploads/service.ts')
    expect(text).not.toMatch(/\bcreateR2Storage\b|\bpresignUrl\b|\bonlyIf\b|\.FILES\b/)
    expect(text).not.toMatch(/from '[^']*platform\/cloudflare\//)
    // The prune's bucket read is the only R2 name left, inside `prunePendingUploads`.
    const prune = text.slice(text.indexOf('export async function prunePendingUploads'))
    expect(text.replace(prune, '')).not.toMatch(/\bR2Bucket\b/)
  })

  it('the R2 implementation loads outside the Workers runtime', () => {
    // `pnpm seed` and the plugin API reach `cloudflarePlatform` under Node.
    for (const file of ['platform/cloudflare/storage.ts', 'platform/cloudflare/sigv4.ts']) {
      expect(source(file)).not.toMatch(/from 'cloudflare:workers'/)
    }
  })
})
