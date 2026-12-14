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
 *
 * The guard that the neutral files name no R2 type reads across the kit's tree:
 * `apps/web/tests/kit-only/platform/platform-storage-neutral.test.ts`.
 */

import { loadConfig } from '@kit-app/config'
import { kit } from '@kit-app/kit'
import { StorageObjectExistsError } from '@rocketflare/kit-core/platform/types'
import { MemoryStorage } from '@rocketflare/kit-core/testing/internal/storage'
import { afterEach, describe, expect, it, vi } from 'vitest'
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
