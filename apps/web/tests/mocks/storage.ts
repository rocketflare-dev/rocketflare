/**
 * A neutral `StorageService` (`src/platform/types.ts`) held in memory — the fake for tests of
 * platform-neutral code handed `platform.storage` (the tenant purge, the `files` row helpers, a
 * plugin service taking a store), which never needs an R2 bucket. It keeps the store's rules: an
 * `ifAbsent` write onto an existing key throws `StorageObjectExistsError` and writes nothing, a
 * delete of a missing key is not an error, `listPage` pages in key order with a cursor. With
 * `{ presign: true }` it also answers `presignPut`, recording each call, with a URL nobody serves.
 */
import {
  type PresignedPut,
  type PresignPutOptions,
  type StorageBody,
  type StorageListPage,
  StorageObjectExistsError,
  type StorageService,
  type StoredObject,
  type StoredObjectMeta,
} from '@/platform/types'

interface Entry {
  bytes: Uint8Array
  meta: StoredObjectMeta
}

async function bytesOf(body: StorageBody): Promise<Uint8Array> {
  if (typeof body === 'string') return new TextEncoder().encode(body)
  if (body instanceof ArrayBuffer) return new Uint8Array(body.slice(0))
  if (ArrayBuffer.isView(body)) {
    return new Uint8Array(body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength))
  }
  return new Uint8Array(await body.arrayBuffer())
}

export class MemoryStorage implements StorageService {
  readonly objects = new Map<string, Entry>()
  readonly presigned: { key: string; options: PresignPutOptions }[] = []
  presignPut?: (key: string, options: PresignPutOptions) => Promise<PresignedPut>

  constructor(options: { presign?: boolean } = {}) {
    if (options.presign) {
      this.presignPut = async (key, opts) => {
        this.presigned.push({ key, options: opts })
        return {
          url: `https://storage.invalid/${encodeURI(key)}`,
          headers: { 'Content-Type': opts.contentType, 'If-None-Match': '*' },
          expiresAt: new Date(Date.now() + opts.expiresInSeconds * 1000),
        }
      }
    }
  }

  async put(
    key: string,
    body: StorageBody,
    options: { contentType: string; metadata?: Record<string, string>; ifAbsent?: boolean }
  ): Promise<StoredObjectMeta> {
    const bytes = await bytesOf(body)
    // Checked after the body is in, at the write itself, as a real store does.
    if (options.ifAbsent && this.objects.has(key)) throw new StorageObjectExistsError(key)
    const meta: StoredObjectMeta = {
      key,
      size: bytes.byteLength,
      contentType: options.contentType,
      etag: `"${key.length}-${bytes.byteLength}-${this.objects.size}"`,
      uploaded: new Date(),
      metadata: { ...(options.metadata ?? {}) },
    }
    this.objects.set(key, { bytes, meta })
    return { ...meta }
  }

  async get(key: string): Promise<StoredObject | null> {
    const entry = this.objects.get(key)
    if (!entry) return null
    return { ...entry.meta, body: new Response(entry.bytes.slice()).body as ReadableStream }
  }

  async head(key: string): Promise<StoredObjectMeta | null> {
    const entry = this.objects.get(key)
    return entry ? { ...entry.meta } : null
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(key)
  }

  async deleteMany(keys: readonly string[]): Promise<void> {
    for (const key of keys) this.objects.delete(key)
  }

  async listPage(
    prefix: string,
    options: { cursor?: string; limit?: number } = {}
  ): Promise<StorageListPage> {
    const keys = [...this.objects.keys()].filter(k => k.startsWith(prefix)).sort()
    const start = options.cursor ? keys.findIndex(k => k > (options.cursor as string)) : 0
    const from = start < 0 ? keys.length : start
    const limit = options.limit ?? 1000
    const page = keys.slice(from, from + limit)
    const more = from + limit < keys.length
    return {
      objects: page.map(k => ({ ...(this.objects.get(k) as Entry).meta })),
      cursor: more ? page.at(-1) : undefined,
    }
  }

  async list(prefix: string): Promise<StoredObjectMeta[]> {
    const out: StoredObjectMeta[] = []
    let cursor: string | undefined
    do {
      const page = await this.listPage(prefix, { cursor })
      out.push(...page.objects)
      cursor = page.cursor
    } while (cursor)
    return out
  }
}
