/**
 * The CONFORMANCE suite for the storage capability (`Platform.storage`, `Platform.bucket()`, a
 * `StorageService`): one body, run against every implementation a runtime hands in
 * (`StorageImplementation`) — the Cloudflare one over its R2 binding fake, the in-memory store the
 * test kit hands tests, and any other runtime's. It imports no runtime and no app.
 *
 * The contract, each rule one sentence. PROMISED rules are asserted below (their ids head the
 * tests); the rest are a runtime's detail, tested where that runtime is.
 *
 * - S1 PROMISED: `put` then `get` gives back the same bytes (any byte value, an empty body too) as
 *   a one-shot stream, with the content type verbatim and the metadata given.
 * - S2 PROMISED: `put` answers the object's meta — `key`, `size` (the byte length), `contentType`,
 *   a quoted `etag`, `uploaded` (the time of the write) and `metadata` (`{}` when none) — and
 *   `head` and `get` answer the same meta until the object changes.
 * - S3 PROMISED: every `StorageBody` form stores its bytes: a string as UTF-8, an `ArrayBuffer`,
 *   a view (only its own window of the buffer), a `Blob`.
 * - S4 PROMISED: the store keeps its own copy: changing the buffer or the metadata object handed
 *   to `put`, or any meta or body it answered, changes nothing stored.
 * - S5 PROMISED: a missing key is `null` from `get` and from `head`.
 * - S6 PROMISED: a plain `put` onto an existing key replaces it whole — bytes, type and metadata
 *   (never merged) — and new bytes answer a new `etag` (the file route's 304 compares it).
 * - S7 PROMISED: `put(…, { ifAbsent: true })` writes a missing key, and on an existing one rejects
 *   with `StorageObjectExistsError` (its `key` the key) and leaves the object as it was.
 * - S8 PROMISED: `delete` removes an object, and deleting a missing key resolves; `deleteMany`
 *   removes every key given, skips missing ones, resolves for `[]`, and takes 1 000 keys in one
 *   call.
 * - S9 PROMISED: `listPage(prefix)` answers only keys starting with the prefix (a plain string
 *   prefix, not a path), at most `limit` per page, a `cursor` while more remain and none on the
 *   last page, a page empty only when nothing is left, and every object exactly once across the
 *   pages, its meta as `head` answers it; mixed-case keys included.
 * - S10 PROMISED: deleting a page's objects before asking for the next page loses nothing after
 *   them (the tenant purge pages and deletes as it goes).
 * - S11 PROMISED: `list(prefix)` answers the same objects as walking every page; `''` lists all.
 * - S12 PROMISED, when the store signs (`presignPut` present): it answers an absolute URL, the
 *   headers the client must send — exactly `Content-Type` (as given) and `If-None-Match: *`, never
 *   `Content-Length` — and `expiresAt` the given seconds from now; another key, type, length or
 *   expiry is another URL; it writes nothing.
 * - S13 PROMISED, where the runtime names stores (`bucket()`, kit-only): a bound name answers a
 *   store, the same objects on every call; two names are two stores; an unbound name is `null`.
 * - PROMISED, NOT CHECKED HERE: a presigned URL refuses another type, another length, a second
 *   write and a late one. Only the live store that serves the URL can show it.
 * - NOT PROMISED: listing order (R2 lists by key; a caller sorts what it needs), the default
 *   page size, the cursor's form, the `etag`'s form beyond its quotes, the same `etag` for the same
 *   bytes rewritten, `deleteMany` beyond 1 000 keys (the caller's limit), a size limit on `put`
 *   (the upload service enforces its own).
 *
 * Cloudflare details (`packages/kit-platform-cloudflare/tests/config/platform-storage.test.ts`, "Cloudflare: …"): `storage` is the
 * `FILES` binding and `bucket(binding)` any bound R2 bucket, `null` without it; `presignPut`
 * exists only with the R2 key pair AND the bucket's S3 name, and is SigV4 over R2's S3 API (a
 * golden URL); `ifAbsent` is ONE conditional R2 write (`onlyIf: { etagDoesNotMatch: '*' }`), never
 * a check then a write, and a plain put carries no condition; an object written without a type
 * reads as `application/octet-stream`; the neutral files name no R2.
 */

import {
  StorageObjectExistsError,
  type StorageService,
  type StoredObjectMeta,
} from '@rocketflare/kit-core/platform/types'
import { expect, it } from 'vitest'
import { conformance } from '../index'

/** The named stores a runtime's `bucket()` answers (kit-only). */
export interface StorageBuckets {
  bucket(binding: string): StorageService | null
  /** Two names bound to two stores. */
  readonly bound: readonly [string, string]
  /** A name bound to nothing. */
  readonly unbound: string
}

/** What a runtime hands the storage suite. */
export interface StorageImplementation {
  /** The runtime's name, in the suite's title. */
  readonly name: string
  /** A fresh, empty store. */
  create(): StorageService
  /** A fresh, empty store that presigns `PUT`s; absent when this runtime cannot sign. */
  createSigning?(): StorageService
  /** A fresh platform's named stores; absent when this runtime has no `bucket()`. */
  createBuckets?(): StorageBuckets
}

const TEXT = { contentType: 'text/plain; charset=utf-8' }

async function bytesOf(body: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(body).arrayBuffer())
}

async function read(storage: StorageService, key: string): Promise<string | null> {
  const object = await storage.get(key)
  return object ? new TextDecoder().decode(await bytesOf(object.body)) : null
}

/** Every key of every page, and the pages, walking `listPage` with `limit`. */
async function walk(storage: StorageService, prefix: string, limit: number) {
  const pages: { objects: StoredObjectMeta[]; cursor?: string }[] = []
  let cursor: string | undefined
  do {
    const page = await storage.listPage(prefix, { cursor, limit })
    pages.push(page)
    cursor = page.cursor
  } while (cursor && pages.length < 1000)
  return { pages, keys: pages.flatMap(p => p.objects.map(o => o.key)) }
}

const meta = (m: StoredObjectMeta | null | undefined) =>
  m && {
    key: m.key,
    size: m.size,
    contentType: m.contentType,
    etag: m.etag,
    uploaded: m.uploaded.getTime(),
    metadata: m.metadata,
  }

export const describeStorage = conformance(
  'platform:storage',
  (implementation: StorageImplementation) => `storage: ${implementation.name}`,
  implementation => {
    const create = () => implementation.create()

    it('S1 gives back the bytes, the type and the metadata it was given', async () => {
      const storage = create()
      const bytes = new Uint8Array(256).map((_, i) => i)
      await storage.put('s1/all-bytes', bytes, {
        contentType: 'application/x-probe; v=1',
        metadata: { tenant: 't-1', origin: 'probe' },
      })
      const object = await storage.get('s1/all-bytes')
      expect(object).toMatchObject({
        contentType: 'application/x-probe; v=1',
        metadata: { tenant: 't-1', origin: 'probe' },
      })
      expect(await bytesOf(object?.body as ReadableStream<Uint8Array>)).toEqual(bytes)

      await storage.put('s1/empty', new Uint8Array(0), TEXT)
      const empty = await storage.get('s1/empty')
      expect(empty?.size).toBe(0)
      expect(await bytesOf(empty?.body as ReadableStream<Uint8Array>)).toEqual(new Uint8Array(0))
    })

    it('S2 answers the object’s meta from put, head and get alike', async () => {
      const storage = create()
      const before = Date.now()
      const put = await storage.put('s2/k', 'héllo', TEXT)
      const after = Date.now()
      expect(put).toMatchObject({ key: 's2/k', size: 6, contentType: TEXT.contentType })
      expect(put.metadata).toEqual({})
      expect(put.etag).toMatch(/^".+"$/)
      expect(put.uploaded).toBeInstanceOf(Date)
      expect(put.uploaded.getTime()).toBeGreaterThanOrEqual(before - 1000)
      expect(put.uploaded.getTime()).toBeLessThanOrEqual(after + 1000)
      expect(meta(await storage.head('s2/k'))).toEqual(meta(put))
      expect(meta(await storage.get('s2/k'))).toEqual(meta(put))
    })

    it('S3 stores every body form as its bytes', async () => {
      const storage = create()
      const buffer = new Uint8Array([9, 9, 1, 2, 3, 9, 9]).buffer
      await storage.put('s3/string', 'aé', TEXT)
      await storage.put('s3/buffer', new Uint8Array([1, 2, 3]).buffer, TEXT)
      await storage.put('s3/view', new Uint8Array(buffer, 2, 3), TEXT)
      await storage.put('s3/data-view', new DataView(buffer, 2, 3), TEXT)
      await storage.put('s3/blob', new Blob([new Uint8Array([1, 2, 3])]), TEXT)
      const got = async (key: string) => [
        ...(await bytesOf((await storage.get(key))?.body as ReadableStream<Uint8Array>)),
      ]
      expect(await got('s3/string')).toEqual([0x61, 0xc3, 0xa9])
      for (const key of ['s3/buffer', 's3/view', 's3/data-view', 's3/blob']) {
        expect(await got(key)).toEqual([1, 2, 3])
        expect((await storage.head(key))?.size).toBe(3)
      }
    })

    it('S4 keeps its own copy of what it was given and what it answered', async () => {
      const storage = create()
      const source = new Uint8Array([1, 2, 3])
      const metadata = { tenant: 't-1' }
      const put = await storage.put('s4/k', source, { ...TEXT, metadata })
      source[0] = 42
      metadata.tenant = 'changed'
      put.metadata.tenant = 'changed'
      const head = await storage.head('s4/k')
      if (head) head.metadata.tenant = 'changed'
      const first = await storage.get('s4/k')
      const firstBytes = await bytesOf(first?.body as ReadableStream<Uint8Array>)
      firstBytes[1] = 42
      const object = await storage.get('s4/k')
      expect(object?.metadata).toEqual({ tenant: 't-1' })
      expect([...(await bytesOf(object?.body as ReadableStream<Uint8Array>))]).toEqual([1, 2, 3])
    })

    it('S5 answers null for a missing key', async () => {
      const storage = create()
      expect(await storage.get('s5/missing')).toBeNull()
      expect(await storage.head('s5/missing')).toBeNull()
    })

    it('S6 replaces an object whole on a plain put, with a new etag', async () => {
      const storage = create()
      const first = await storage.put('s6/k', 'aaaa', {
        contentType: 'text/plain',
        metadata: { a: '1', b: '2' },
      })
      const second = await storage.put('s6/k', 'bbbb', {
        contentType: 'text/markdown',
        metadata: { c: '3' },
      })
      const third = await storage.put('s6/k', 'cccc', { contentType: 'text/markdown' })
      expect(await read(storage, 's6/k')).toBe('cccc')
      expect(await storage.head('s6/k')).toMatchObject({
        contentType: 'text/markdown',
        metadata: {},
      })
      expect(second.metadata).toEqual({ c: '3' })
      expect(new Set([first.etag, second.etag, third.etag]).size).toBe(3)
      expect((await storage.head('s6/k'))?.etag).toBe(third.etag)
    })

    it('S7 writes a missing key with ifAbsent, and refuses an existing one untouched', async () => {
      const storage = create()
      const first = await storage.put('s7/k', 'first', { ...TEXT, ifAbsent: true })
      const refused = await storage
        .put('s7/k', 'second', { contentType: 'text/html', metadata: { x: '1' }, ifAbsent: true })
        .catch((error: unknown) => error)
      expect(refused).toBeInstanceOf(StorageObjectExistsError)
      expect((refused as StorageObjectExistsError).key).toBe('s7/k')
      expect(await read(storage, 's7/k')).toBe('first')
      expect(meta(await storage.head('s7/k'))).toEqual(meta(first))
    })

    it('S8 deletes one, many and missing keys without complaint', async () => {
      const storage = create()
      await storage.put('s8/a', 'a', TEXT)
      await storage.delete('s8/a')
      expect(await storage.head('s8/a')).toBeNull()
      await storage.delete('s8/a')
      await storage.delete('s8/never')

      const keys = Array.from({ length: 1000 }, (_, i) => `s8/many/${String(i).padStart(4, '0')}`)
      await Promise.all(keys.map(key => storage.put(key, 'x', TEXT)))
      await storage.put('s8/kept', 'k', TEXT)
      await storage.deleteMany([])
      await storage.deleteMany(keys)
      await storage.deleteMany(['s8/never', 's8/many/0001'])
      expect((await storage.list('s8/')).map(o => o.key)).toEqual(['s8/kept'])
    })

    it('S9 pages a prefix: only its keys, each once, a cursor until the last page', async () => {
      const storage = create()
      const inside = ['p/1', 'p/10', 'p/1/x', 'p/B', 'p/a', 'p/Z1', 'p/z', 'p/_', 'p/ä']
      for (const key of [...inside, 'p1', 'q/1', 'P/1']) await storage.put(key, key, TEXT)
      for (const limit of [1, 2, 4, 1000]) {
        const { pages, keys } = await walk(storage, 'p/', limit)
        expect([...keys].sort()).toEqual([...inside].sort())
        for (const page of pages) expect(page.objects.length).toBeLessThanOrEqual(limit)
        expect(pages.at(-1)?.cursor).toBeUndefined()
        for (const page of pages.slice(0, -1)) {
          expect(page.cursor).toBeTypeOf('string')
          expect(page.objects.length).toBeGreaterThan(0)
        }
      }
      expect((await walk(storage, 'p/1', 1000)).keys.sort()).toEqual(['p/1', 'p/1/x', 'p/10'])
      expect((await storage.listPage('nothing/')).objects).toEqual([])
      const [listed] = (await storage.listPage('p/a')).objects
      expect(meta(listed)).toEqual(meta(await storage.head('p/a')))
    })

    it('S10 loses nothing when a page is deleted before the next is asked for', async () => {
      const storage = create()
      const keys = Array.from({ length: 7 }, (_, i) => `t/${i}${i % 2 ? 'A' : 'b'}`)
      for (const key of keys) await storage.put(key, 'x', TEXT)
      const seen: string[] = []
      let cursor: string | undefined
      do {
        const page = await storage.listPage('t/', { cursor, limit: 2 })
        if (page.objects.length === 0) break
        seen.push(...page.objects.map(o => o.key))
        await storage.deleteMany(page.objects.map(o => o.key))
        cursor = page.cursor
      } while (cursor)
      expect(seen.sort()).toEqual([...keys].sort())
      expect(await storage.list('t/')).toEqual([])
    })

    it('S11 lists what walking the pages finds, and everything under the empty prefix', async () => {
      const storage = create()
      for (const key of ['l/a', 'l/B', 'l/c/d', 'm/e']) await storage.put(key, key, TEXT)
      const listed = (await storage.list('l/')).map(o => o.key).sort()
      expect(listed).toEqual((await walk(storage, 'l/', 1)).keys.sort())
      expect(listed).toEqual(['l/B', 'l/a', 'l/c/d'])
      expect((await storage.list('')).map(o => o.key).sort()).toEqual([...listed, 'm/e'])
    })

    if (implementation.createSigning) {
      const createSigning = implementation.createSigning.bind(implementation)

      it('S12 presigns a PUT: a URL, the headers to send, its expiry; writing nothing', async () => {
        const storage = createSigning()
        expect(storage.presignPut).toBeTypeOf('function')
        const sign = (key: string, contentType: string, contentLength: number, expires: number) =>
          storage.presignPut?.(key, { contentType, contentLength, expiresInSeconds: expires })
        const before = Date.now()
        const signed = await sign('s12/k', 'image/png', 12, 600)
        const after = Date.now()
        expect(() => new URL(signed?.url as string)).not.toThrow()
        expect(signed?.headers).toEqual({ 'Content-Type': 'image/png', 'If-None-Match': '*' })
        expect(signed?.expiresAt).toBeInstanceOf(Date)
        expect(signed?.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 600_000 - 1000)
        expect(signed?.expiresAt.getTime()).toBeLessThanOrEqual(after + 600_000 + 1000)
        const others = await Promise.all([
          sign('s12/other', 'image/png', 12, 600),
          sign('s12/k', 'image/jpeg', 12, 600),
          sign('s12/k', 'image/png', 13, 600),
          sign('s12/k', 'image/png', 12, 601),
        ])
        expect(new Set([signed, ...others].map(s => s?.url)).size).toBe(5)
        expect(await storage.head('s12/k')).toBeNull()
        expect(await storage.list('s12/')).toEqual([])
      })
    }

    if (implementation.createBuckets) {
      const createBuckets = implementation.createBuckets.bind(implementation)

      it('S13 names stores: one per bound name, the same on every call, null unbound', async () => {
        const { bucket, bound, unbound } = createBuckets()
        const [one, two] = bound
        await bucket(one)?.put('b/k', 'one', TEXT)
        await bucket(two)?.put('b/k', 'two', TEXT)
        expect(await read(bucket(one) as StorageService, 'b/k')).toBe('one')
        expect(await read(bucket(two) as StorageService, 'b/k')).toBe('two')
        await bucket(one)?.delete('b/k')
        expect(await bucket(one)?.head('b/k')).toBeNull()
        expect(await read(bucket(two) as StorageService, 'b/k')).toBe('two')
        expect(bucket(unbound)).toBeNull()
      })
    }
  }
)
