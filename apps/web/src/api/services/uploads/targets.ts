/**
 * Upload targets: what each kind of upload checks before a byte is stored (`prepare`) and what it
 * writes once the bytes have arrived (`confirm`). The kit's three are carried on its units —
 * `avatars` and `uploads` on kit-core's (here), `documents` on kit-ai's
 * (`services/ai/upload-target.ts`) — and every installed plugin's or domain's `uploadTargets` is
 * adapted to the same shape.
 *
 * `uploadTargets(units)` is a FUNCTION over the unit list it is handed, read per call: nothing
 * here reads a unit list at import.
 */
import { ERROR_CODES } from '@rocketflare/shared/errors'
import {
  AVATAR_MIME_TYPES,
  type FileScope,
  filePath,
  isAvatarMimeType,
  MAX_UPLOAD_BYTES,
} from '@rocketflare/shared/files'
import { eq } from 'drizzle-orm'
import type { ZodType } from 'zod'
import { users } from '../../../db/schema'
import type { PluginUploadTarget } from '../../../plugins/api/uploads'
import { guardPermission } from '../../middleware/permissions'
import type { AppContext } from '../../types'
import type { CoreUnit } from '../../units'
import { ApiError, ValidationError } from '../../utils/core/errors'
import { withAuthAndDb } from '../../utils/routes/route-helpers'
import { recordActivity } from '../activity'
import {
  buildStorageKey,
  deleteStoredFile,
  recordStoredFile,
  type StorageService,
  tenantStoragePrefix,
  toStoredFile,
} from '../storage'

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

export interface UploadTarget {
  id: string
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
const orOctetStream = (type: string) => type || 'application/octet-stream'

// ---- avatars, uploads: a `files` row -----------------------------------------------------------

/** kit-core's targets, carried on its unit (`api/kit-unit.ts`). */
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
      const { db, tenantId, user, defer } = withAuthAndDb(c)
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
        recordActivity(db, {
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
        })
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

/** A plugin's declaration, adapted: its permission, its `RequestCtx`, its schema, its key rule. */
export function adaptPluginUploadTarget(
  pluginId: string,
  declared: PluginUploadTarget
): UploadTarget {
  const binding = declared.bucket?.binding ?? FILES_BINDING
  const fieldsSchema: ZodType | undefined = declared.fields
  return {
    id: declared.id,
    binding,
    bucketName: c =>
      declared.bucket ? declared.bucket.name(c.env) : c.get('config').FILES_BUCKET_NAME,
    maxBytes: declared.maxBytes,
    async prepare(c, input) {
      guardPermission(c, declared.permission.action, declared.permission.subject)
      const contentType = orOctetStream(input.contentType)
      if (declared.contentTypes && !declared.contentTypes.includes(contentType)) {
        throw new ApiError(
          415,
          'This type of file is not accepted here',
          'unsupported_media_type',
          {
            allowed: declared.contentTypes,
          }
        )
      }
      let fields: unknown = input.fields
      if (fieldsSchema) {
        const parsed = fieldsSchema.safeParse(input.fields)
        if (!parsed.success) throw new ValidationError(parsed.error.issues, 'Invalid fields')
        fields = parsed.data
      } else if (Object.keys(input.fields).length > 0) {
        throw new ValidationError([], 'This upload target takes no fields')
      }
      const { requestCtx } = await import('../../../plugins/api/http')
      const prepared = declared.prepare
        ? await declared.prepare(requestCtx(c), {
            uploadId: input.uploadId,
            filename: input.filename,
            contentType,
            size: input.size,
            fields,
          })
        : {}
      const key =
        prepared.key ??
        `${tenantStoragePrefix(input.tenantId)}${pluginId}/${input.uploadId}-${input.filename}`
      const issue = pluginUploadKeyIssue(key, {
        tenantId: input.tenantId,
        pluginId,
        uploadId: input.uploadId,
      })
      if (issue) {
        throw new ApiError(
          500,
          `Upload target ${declared.id} answered a storage key that ${issue}`,
          ERROR_CODES.uploadKeyInvalid
        )
      }
      return {
        key,
        contentType: prepared.contentType ?? contentType,
        state: prepared.state,
      }
    },
    async confirm(c, upload) {
      const { pluginUploadBucket, requestCtx } = await import('../../../plugins/api/http')
      const answer = await declared.confirm(requestCtx(c), {
        uploadId: upload.uploadId,
        key: upload.key,
        filename: upload.filename,
        contentType: upload.contentType,
        size: upload.size,
        state: upload.state,
        bucket: pluginUploadBucket(c.env, upload.binding),
      })
      return { status: answer.status ?? 201, body: answer.body }
    },
  }
}

/**
 * A unit as the target list reads it: the kit's targets already in the kit's shape
 * (`uploadTargetHandlers`), a plugin's or domain's as it declared them (`uploadTargets`).
 */
export type UploadTargetUnit = CoreUnit & {
  readonly uploadTargets?: readonly PluginUploadTarget[]
}

/**
 * Every target by id, in unit order (`units`, the app's `host.units`: the kit's `avatars`,
 * `uploads` and `documents` first), each plugin's or domain's adapted. A later target with an id
 * already taken replaces it. For the 400 `unknown_upload_target` details and the config test.
 */
export function uploadTargets(units: readonly UploadTargetUnit[]): Map<string, UploadTarget> {
  const out = new Map<string, UploadTarget>()
  for (const unit of units) {
    for (const target of unit.uploadTargetHandlers ?? []) out.set(target.id, target)
    for (const declared of unit.uploadTargets ?? []) {
      out.set(declared.id, adaptPluginUploadTarget(unit.id, declared))
    }
  }
  return out
}
