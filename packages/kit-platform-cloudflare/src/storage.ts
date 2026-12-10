/**
 * `StorageService` over R2: the kit's file store (`FILES`) and any other bucket by its binding
 * name (an upload target's, a plugin's own). The only file that reads `FILES` or a named bucket
 * for the kit; kit code holds `platform.storage` / `platform.bucket(binding, s3Name)` and never
 * sees an `R2Bucket`.
 *
 * Downloads stream through the Worker over the binding. Uploads go straight to the bucket when
 * the deployment can sign: `presignPut` is a SigV4 query-signed `PUT` over R2's S3 API (`./internal/sigv4`)
 * with `Content-Type`, `Content-Length` and `If-None-Match: *` in the signature — another type,
 * another length or a second write to the key is refused by R2 itself. It is present only with
 * the R2 key pair (`r2SigningCredentials`) AND the bucket's S3 name (the binding cannot tell the
 * Worker its own name); without either the caller uses the Worker's own upload URL, which writes
 * through `put(…, { ifAbsent: true })`. `wrangler dev` emulates the binding, never the S3 API.
 */

import { type CoreConfig, r2SigningCredentials } from '@rocketflare/kit-core/config'
import {
  type PresignedPut,
  type PresignPutOptions,
  StorageObjectExistsError,
  type StorageService,
  type StoredObjectMeta,
} from '@rocketflare/kit-core/platform/types'
import { presignUrl } from './internal/sigv4'

/** The bindings this file reads by name; any other bucket is read by `bucket(binding)`. */
export interface StorageBindings {
  FILES?: R2Bucket
}

/** What signing one bucket's `PUT` URLs needs. */
interface R2Signer {
  accountId: string
  accessKeyId: string
  secretAccessKey: string
  /** The bucket's S3 name: the URL's first path segment. */
  bucketName: string
  /**
   * The bucket's jurisdiction (`DATA_JURISDICTION`), when it was created in one: such a bucket
   * answers only on `<account>.<jurisdiction>.r2.cloudflarestorage.com`.
   */
  jurisdiction?: string
}

/** The S3 API origin a bucket answers on: the jurisdiction's own, when it has one. */
function r2S3Origin(accountId: string, jurisdiction?: string): string {
  return `https://${accountId}.${jurisdiction ? `${jurisdiction}.` : ''}r2.cloudflarestorage.com`
}

const DEFAULT_CONTENT_TYPE = 'application/octet-stream'

function toMeta(obj: R2Object): StoredObjectMeta {
  return {
    key: obj.key,
    size: obj.size,
    contentType: obj.httpMetadata?.contentType ?? DEFAULT_CONTENT_TYPE,
    etag: obj.httpEtag,
    uploaded: obj.uploaded,
    metadata: obj.customMetadata ?? {},
  }
}

/** A presigned `PUT` for one key: write-once, one type, one length. */
async function presignR2Put(
  signer: R2Signer,
  key: string,
  options: PresignPutOptions
): Promise<PresignedPut> {
  const headers = { 'Content-Type': options.contentType, 'If-None-Match': '*' }
  const url = await presignUrl({
    method: 'PUT',
    origin: r2S3Origin(signer.accountId, signer.jurisdiction),
    path: `/${signer.bucketName}/${key}`,
    region: 'auto',
    accessKeyId: signer.accessKeyId,
    secretAccessKey: signer.secretAccessKey,
    expiresIn: options.expiresInSeconds,
    headers: { ...headers, 'Content-Length': String(options.contentLength) },
  })
  return { url, headers, expiresAt: new Date(Date.now() + options.expiresInSeconds * 1000) }
}

/** The adapter over one bucket; with a signer it also presigns `PUT`s. */
export function createR2Storage(bucket: R2Bucket, signer: R2Signer | null = null): StorageService {
  const storage: StorageService = {
    async put(key, body, options) {
      const obj = await bucket.put(key, body, {
        httpMetadata: { contentType: options.contentType },
        customMetadata: options.metadata,
        // R2 answers `null` instead of writing when an object is there.
        ...(options.ifAbsent && { onlyIf: { etagDoesNotMatch: '*' } }),
      })
      if (!obj) {
        if (options.ifAbsent) throw new StorageObjectExistsError(key)
        throw new Error(`storage.put: R2 returned no object for ${key}`)
      }
      return toMeta(obj)
    },
    async get(key) {
      const obj = await bucket.get(key)
      if (!obj) return null
      return { ...toMeta(obj), body: obj.body }
    },
    async head(key) {
      const obj = await bucket.head(key)
      return obj ? toMeta(obj) : null
    },
    async delete(key) {
      await bucket.delete(key)
    },
    async deleteMany(keys) {
      if (keys.length === 0) return
      await bucket.delete([...keys])
    },
    async listPage(prefix, options) {
      const page = await bucket.list({ prefix, cursor: options?.cursor, limit: options?.limit })
      return {
        objects: page.objects.map(toMeta),
        cursor: page.truncated ? page.cursor : undefined,
      }
    },
    async list(prefix) {
      const out: StoredObjectMeta[] = []
      let cursor: string | undefined
      do {
        const page = await bucket.list({ prefix, cursor })
        for (const obj of page.objects) out.push(toMeta(obj))
        cursor = page.truncated ? page.cursor : undefined
      } while (cursor)
      return out
    },
  }
  if (signer) storage.presignPut = (key, options) => presignR2Put(signer, key, options)
  return storage
}

/** The signer for a bucket of this S3 name, or `null` without the key pair or the name. */
function r2Signer(config: CoreConfig, bucketName: string | undefined): R2Signer | null {
  const credentials = r2SigningCredentials(config)
  if (!credentials || !bucketName) return null
  // Provisioning creates every bucket in `DATA_JURISDICTION` (docs/DEPLOY.md § Data residency).
  const jurisdiction = config.DATA_JURISDICTION
  return { ...credentials, bucketName, ...(jurisdiction && { jurisdiction }) }
}

/**
 * A bucket by its binding name, as the env holds it — `undefined` when nothing is bound there.
 * The name is a binding the app declared (an upload target's, a plugin's), never client input.
 */
function r2BucketOf(env: object, binding: string): R2Bucket | undefined {
  return (env as Record<string, R2Bucket | undefined>)[binding]
}

/**
 * The raw bucket a plugin upload target's `confirm` is handed (`PluginConfirmedUpload.bucket`,
 * deprecated): the plugin API names the binding's own type there. Only called after the upload
 * service found a store under the same binding, so a missing one is a bug, not a configuration
 * state. The app hands it to the SDK's adapter where it builds its units (`src/units/server.ts`).
 */
export function r2UploadBucket(env: object, binding: string): R2Bucket {
  const bucket = r2BucketOf(env, binding)
  if (!bucket) throw new Error(`uploads: no bucket bound as ${binding}`)
  return bucket
}

/**
 * The store over the bucket bound as `binding`, or `null` when none is: each caller does what it
 * did without the binding (503 `storage_not_configured`, an ack, an object left behind). It
 * presigns when `s3Name` is given and the R2 key pair is set.
 */
export function cloudflareBucket(
  env: object,
  config: CoreConfig,
  binding: string,
  s3Name?: string
): StorageService | null {
  const bucket = r2BucketOf(env, binding)
  return bucket ? createR2Storage(bucket, r2Signer(config, s3Name)) : null
}

/** The kit's file store, `FILES` — presigning under `FILES_BUCKET_NAME` with the key pair. */
export function cloudflareStorage(env: StorageBindings, config: CoreConfig): StorageService | null {
  return cloudflareBucket(env, config, 'FILES', config.FILES_BUCKET_NAME)
}
