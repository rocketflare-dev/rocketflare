/**
 * Upload targets: what each kind of upload checks before a byte is stored (`prepare`) and what it
 * writes once the bytes have arrived (`confirm`). The kit's three are carried on its units —
 * `avatars` and `uploads` on kit-core's (here), `documents` on kit-ai's
 * (`packages/kit-ai/src/knowledge/documents/internal/upload-target.ts`) — and every installed plugin's or
 * domain's `uploadTargets` is adapted to the same shape before it reaches the list
 * (`adaptPluginUploadTarget`, the plugin SDK's `@rocketflare/kit-sdk/upload-targets`, applied where
 * the app builds its units): this file sees only `UploadTarget`s.
 *
 * `uploadTargets(units)` is a FUNCTION over the unit list it is handed, read per call: nothing
 * here reads a unit list at import.
 */
import {
  AVATAR_MIME_TYPES,
  type FileScope,
  filePath,
  isAvatarMimeType,
  MAX_UPLOAD_BYTES,
} from '@rocketflare/kit-contracts/files'
import { eq } from 'drizzle-orm'
import { recordActivityAs } from '../activity/activity'
import type { KitDatabase } from '../db/client'
import { ApiError } from '../http/errors'
import { guardPermission } from '../http/middleware/internal/permissions'
import { withAuthAndDb } from '../http/route-helpers'
import type { AppContext } from '../http/types'
import type { AccessScope } from '../permissions/internal/access'
import { users } from '../schema'
import type { CoreUnit } from '../units/units'
import {
  buildStorageKey,
  deleteStoredFile,
  recordStoredFile,
  type StorageService,
  tenantStoragePrefix,
  toStoredFile,
} from './internal/storage'

export interface UploadPrepareInput {
  uploadId: string
  tenantId: string
  userId: string
  /** Sanitised. */
  filename: string
  /** Lowercased, parameters dropped; `''` when the client did not know. */
  contentType: string
  size: number
  fields: Record<string, unknown>
}

export interface PreparedUpload {
  key: string
  /** The type the client must send — the signature holds it to that. */
  contentType: string
  state?: Record<string, unknown>
}

export interface ConfirmedUpload {
  uploadId: string
  key: string
  filename: string
  contentType: string
  size: number
  state: Record<string, unknown>
  /** The binding the object is in — the row's, which `storage` was opened over. */
  binding: string
  storage: StorageService
}

/**
 * A target whose stored files belong to a record of its own (`documents`: the original behind a
 * knowledge document). The file service (`files.ts`) asks it, for a `files` row whose `scope` is
 * the target's id, whether a reader may open the file and refuses a direct delete; kit-core never
 * names the owner's table.
 */
export interface FileOwner {
  /**
   * May this reader open the record the file belongs to? `false` answers the same 404 as no file
   * at all. An orphan (the record is gone, the row survived) must answer `false`: the safe side.
   */
  canRead(db: KitDatabase, scope: AccessScope, fileId: string): Promise<boolean>
  /** A direct delete is a 409 with this message and code: delete the owning record instead. */
  deleteRefusal: { message: string; code: string }
}

export interface UploadTarget {
  id: string
  /** Set when the files this target stores belong to a record of the target's unit. */
  owner?: FileOwner
  /** The binding the bytes go to — `platform.bucket(binding, …)`. */
  binding: string
  /** The bucket's S3 name, for the presigned URL; undefined = not configured. */
  bucketName(c: AppContext): string | undefined
  maxBytes: number
  prepare(c: AppContext, input: UploadPrepareInput): Promise<PreparedUpload>
  confirm(c: AppContext, upload: ConfirmedUpload): Promise<{ status: 200 | 201; body: unknown }>
}

/** The binding the kit's own targets store into. */
export const FILES_BINDING = 'FILES'
/** The `FILES` bucket's S3 name, for a presigned URL. */
export const filesBucketName = (c: AppContext) => c.get('config').FILES_BUCKET_NAME

/** `''` / unknown → octet-stream, as the multipart route did with `file.type || …`. */
export const orOctetStream = (type: string) => type || 'application/octet-stream'

// ---- avatars, uploads: a `files` row -----------------------------------------------------------

/** kit-core's targets, carried on its unit (`unit.ts`). */
export function fileTarget(scope: Extract<FileScope, 'avatars' | 'uploads'>): UploadTarget {
  return {
    id: scope,
    binding: FILES_BINDING,
    bucketName: filesBucketName,
    maxBytes: MAX_UPLOAD_BYTES,
    async prepare(c, input) {
      guardPermission(c, 'create', 'File')
      const contentType = orOctetStream(input.contentType)
      if (scope === 'avatars' && !isAvatarMimeType(contentType)) {
        throw new ApiError(
          415,
          'Avatars must be a PNG, JPEG, GIF or WebP image',
          'unsupported_media_type',
          { allowed: AVATAR_MIME_TYPES }
        )
      }
      const key = buildStorageKey({
        tenantId: input.tenantId,
        scope,
        name: input.filename,
        id: input.uploadId,
      })
      return { key, contentType }
    },
    async confirm(c, upload) {
      // Asked again at confirm: the permission may have gone since prepare.
      guardPermission(c, 'create', 'File')
      const { db, tenantId, user, auth, defer } = withAuthAndDb(c)
      const row = await recordStoredFile(db, upload.storage, {
        tenantId,
        ownerUserId: user.id,
        scope,
        key: upload.key,
        filename: upload.filename,
        contentType: upload.contentType,
        sizeBytes: upload.size,
      })
      if (scope === 'avatars') {
        try {
          await db
            .update(users)
            .set({ avatarUrl: filePath(row.id) })
            .where(eq(users.id, user.id))
        } catch (err) {
          // Still no orphans: an avatar whose pointer could not be written is rolled back whole.
          await deleteStoredFile(db, upload.storage, row).catch(() => {})
          throw err
        }
      }
      defer(() =>
        recordActivityAs(
          db,
          {
            tenantId,
            userId: user.id,
            type: 'file.uploaded',
            subjectType: 'File',
            subjectId: row.id,
            metadata: {
              scope,
              contentType: row.contentType,
              sizeBytes: row.sizeBytes,
              filename: row.filename,
            },
          },
          auth.actor
        )
      )
      return { status: 201, body: toStoredFile(row) }
    },
  }
}

// ---- plugin targets ------------------------------------------------------------------------------

/**
 * A plugin key must sit under the plugin's own prefix and name the upload, in plain segments: the
 * failed confirm, the expiry and the prune all delete the key the row records, so a key that could
 * name another plugin's object, or an object that predates this upload, is never accepted.
 */
export function pluginUploadKeyIssue(
  key: string,
  input: { tenantId: string; pluginId: string; uploadId: string }
): string | null {
  const prefix = `${tenantStoragePrefix(input.tenantId)}${input.pluginId}/`
  if (!key.startsWith(prefix)) return `is not under ${prefix}`
  if (!key.includes(input.uploadId)) return 'does not contain the upload id'
  if (key.split('/').some(segment => segment === '' || segment === '.' || segment === '..')) {
    return 'has an empty, `.` or `..` segment'
  }
  return null
}

/**
 * Every target by id, in unit order (`units`, the app's `kit.units`: the kit's `avatars`,
 * `uploads` and `documents` first), each unit's `uploadTargetHandlers` — a plugin's or domain's
 * declared `uploadTargets` already adapted into them. A later target with an id already taken
 * replaces it. For the 400 `unknown_upload_target` details and the config test.
 */
export function uploadTargets(units: readonly CoreUnit[]): Map<string, UploadTarget> {
  const out = new Map<string, UploadTarget>()
  for (const unit of units) {
    for (const target of unit.uploadTargetHandlers ?? []) out.set(target.id, target)
  }
  return out
}
