/**
 * A plugin's upload target (`ServerPlugin.uploadTargets`): a kind of file people upload STRAIGHT
 * to one of the plugin's R2 buckets. The host owns the whole flow — `POST /api/uploads`, the
 * presigned `PUT`, `POST /api/uploads/:id/confirm`, the expiry and the nightly prune. It checks the
 * target's declared `permission` first, as the core targets check `create File`, then calls the
 * target at two points:
 *
 * - `prepare` runs before any byte is stored. Throw here for everything else that would refuse the
 *   upload (a site the caller cannot edit, a bad `fields`): the client gets the error and never a
 *   URL. Answer the object key and the `state` `confirm` will need. A key of your own must sit
 *   under `tenants/<tenantId>/<pluginId>/` and contain the `uploadId`; the host refuses any other
 *   (500 `upload_key_invalid`), because the expiry and the prune delete the key it records.
 * - `confirm` runs once the object has arrived and its size and `Content-Type` match what was
 *   declared. Write your rows and answer the response body. If it throws, the host deletes the
 *   object; read a few bytes (`bucket.get(key, { range })`) here to sniff a type, never the whole.
 *
 * The host enforces `permission` (403), `maxBytes` (413), `contentTypes` (415), an empty file
 * (400), the key rule above and that nothing is stored at the key yet (409 `upload_key_exists`);
 * the store enforces the signed type, length and single write.
 */

import type { Actions, Subjects } from '@rocketflare/kit-contracts/registry/permissions'
import type { RegisteredObjectBucket } from '@rocketflare/kit-contracts/registry/registry'
import type { z } from 'zod'
import type { AccessScope } from './access'
import type { RequestCtx } from './http'
import type { Database, PluginBindings, StorageService } from './types'

/**
 * A document a unit stores itself — bytes it holds (a mailbox attachment, a generated PDF), or an
 * object a `confirm` already has at its key — as the kit's own `files` row: the row
 * `/api/files/:id` serves, the kit's purge and deletion cover, and a unit's table points at
 * (`files` in `./schema-symbols`). `storeUploadedFile(ctx.db, ctx.storage(), input)` puts the bytes
 * under `tenants/<tenantId>/<scope>/<uuid>-<filename>` (the filename sanitised) and writes the row;
 * `recordStoredFile` writes the row for an object already stored under the tenant's prefix (it
 * throws for any other key). If the row cannot be written the object is deleted, so a failure
 * leaves neither. Scope `uploads` reads, downloads and deletes as any upload does.
 */
export {
  type RecordStoredFileInput,
  recordStoredFile,
  type StoreUploadInput,
  storeUploadedFile,
} from '@rocketflare/kit-core/files/internal/storage'
export type { FileRow } from '@rocketflare/kit-core/files/internal/tables/files'

export interface PluginUploadPrepareInput<F = unknown> {
  /** The upload's id — unique, so a key built from it never collides. */
  uploadId: string
  /** The client's filename, sanitised to one safe path segment. */
  filename: string
  /** The declared `Content-Type`, lowercased, parameters dropped. */
  contentType: string
  size: number
  /** `fields`, parsed by the target's schema. */
  fields: F
}

export interface PluginUploadPrepared {
  /**
   * Defaults to `tenants/<tenantId>/<pluginId>/<uploadId>-<filename>`. Your own must start with
   * `tenants/<tenantId>/<pluginId>/` and contain `uploadId`, in plain path segments.
   */
  key?: string
  /** A canonical type to sign instead of the declared one (the client is told to send it). */
  contentType?: string
  /** JSON carried to `confirm` — never trust the client for it there. */
  state?: Record<string, unknown>
}

export interface PluginConfirmedUpload {
  uploadId: string
  key: string
  filename: string
  contentType: string
  size: number
  state: Record<string, unknown>
  /**
   * The target's store (`platform.bucket(binding)`: the `FILES` store `ctx.storage()` reads, or the
   * plugin's own bucket) — the object is in it, at `key`. Read and delete through this.
   */
  storage: StorageService
  /**
   * @deprecated Use `storage`: read the object through it. The same bucket as the runtime's raw binding (a
   * Cloudflare `R2Bucket`, as the app registers it: `KitRegistry['objectBucket']`, `src/env.ts`),
   * kept so a `confirm` written against it keeps compiling and working; a host on another runtime
   * has no such object.
   */
  bucket: RegisteredObjectBucket
}

/** A unit target's `owner` (kit-core's `FileOwner`, with the app's database). */
export interface PluginFileOwner {
  /**
   * May this reader open the record the file belongs to? `false` answers the same 404 as no file
   * at all; an orphan (the record gone, the row left) must answer `false`.
   */
  canRead(db: Database, scope: AccessScope, fileId: string): Promise<boolean>
  /** A direct delete is a 409 with this message and code. */
  deleteRefusal: { message: string; code: string }
}

export interface PluginUploadTarget<F = unknown> {
  /** `<pluginId>.<name>` — what the client sends as `target`. */
  id: string
  /**
   * Omitted: the kit's `FILES` bucket, the one `ctx.storage()` reads (so `tenant.purge` covers it).
   * A bucket of the plugin's own: its R2 binding (declared in BOTH tomls) and the bucket's S3 name
   * — the binding cannot tell the Worker its own name, so the plugin reads it from a var of its own.
   */
  bucket?: {
    binding: string
    name: (env: PluginBindings) => string | undefined
  }
  /**
   * What the caller must be allowed to do to upload here, checked by the host before `prepare` —
   * exactly as the core targets check `create File` / `create Document` (403 otherwise). Required:
   * an upload is a write, so no target is open to every member by omission. One of your own
   * subjects (granted by `ServerPlugin.grants`) or a core one.
   */
  permission: { action: Actions; subject: Subjects }
  /** The largest file accepted, in bytes. */
  maxBytes: number
  /** Accepted types (exact, lowercase); omitted = any type. */
  contentTypes?: readonly string[]
  /** Validates the request's `fields`; omitted = `fields` must be absent or empty. */
  fields?: z.ZodType<F>
  /**
   * Set when the files this target stores belong to a record of the unit's own (a domain's
   * attachments), as kit-core's `documents` target's do. `confirm` then records each file's `files`
   * row with `scope: <this target's id>` (`recordStoredFile`), and the kit's file service asks this
   * owner about such a row. A reader `canRead` refuses gets the same 404 as no file, on
   * `GET /api/files/:id` and `DELETE /api/files/:id` alike. A reader it admits is served on GET,
   * and gets a 409 with `deleteRefusal` on DELETE (delete the owning record, through the unit's
   * own route, instead). `canRead` answering `false` for everyone leaves the unit's own route as
   * the only way to the bytes.
   */
  owner?: PluginFileOwner
  /**
   * Called before the upload URL is signed, after the permission check: choose the object key,
   * the type to sign and the `state` carried to `confirm`. Omitted: the default key, no state.
   */
  prepare?(ctx: RequestCtx, input: PluginUploadPrepareInput<F>): Promise<PluginUploadPrepared>
  /**
   * Called once the bytes are stored: record what the file is for and answer the client, whose
   * response is `body` with `status` (201 when omitted).
   */
  confirm(
    ctx: RequestCtx,
    upload: PluginConfirmedUpload
  ): Promise<{ status?: 200 | 201; body: unknown }>
}
