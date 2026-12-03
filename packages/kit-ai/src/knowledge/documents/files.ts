/**
 * Reading and deleting a stored file as a person — everything `routes/files.ts` decides. The
 * `files` row is the index and the ONLY thing the browser can name (`/api/files/:id`); every lookup
 * here carries the auth context's tenant, so a file uploaded in one organisation is a 404 in
 * another. Each entry point asserts `read File` from the `auth.ability` it is handed before any
 * query, then a raw id's shape, so the 403-before-404 order is the route's old one:
 *
 * - **A `documents`-scope object inherits its document's visibility.** It is the ORIGINAL behind a
 *   knowledge document, and its id is on the document card of anyone who ever could see it; a
 *   reader who cannot open the owning document gets the same 404 as for no file at all.
 * - **What may render on this origin is decided here, not by the caller**: images and PDFs
 *   (`INLINE_MIME_TYPES`) are `inline`, everything else an `attachment`, so a stored `text/html` or
 *   SVG can never execute; only a proven framable type (`isEmbeddableMimeType`, a PDF) asks for the
 *   relaxed framing headers (`embeddable`).
 * - Delete: a `documents`-scope row is 409 `owned_by_document` (delete the document instead); else
 *   its uploader or `delete File` (403).
 *
 * R2 is passed in as a `StorageService`, or null when the Worker has no `FILES` binding — a 503
 * `storage_not_configured` at the point the bytes are needed, after the lookups.
 */
import { filePath, isEmbeddableMimeType, isInlineMimeType } from '@rocketflare/kit-contracts/files'
import { and, eq } from 'drizzle-orm'
import type { KitDatabase } from '@rocketflare/kit-core/db/client'
import { documents } from '../tables/documents'
import { type FileRow, files } from '@rocketflare/kit-core/files/internal/tables/files'
import type { AiKnowledgeDatabase } from '../internal/database'
import { users } from '@rocketflare/kit-core/identity/tables/users'
import { tenantInstance } from '@rocketflare/kit-core/permissions/internal/subjects'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import { assertCan, requireUuid } from '@rocketflare/kit-core/permissions/internal/assert-can'
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
} from '@rocketflare/kit-core/http/errors'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import type { Defer } from '@rocketflare/kit-core/http/route-helpers'
import { type AccessScope, accessScopeOf } from '@rocketflare/kit-core/permissions/internal/access'
import { recordActivityAs } from '@rocketflare/kit-core/activity/activity'
import type { StorageService } from '@rocketflare/kit-core/files/internal/storage'
import { visibleDocuments } from './document-visibility'

/** Who acts, in which tenant, and the storage seam (null = no `FILES` binding). */
interface FileScope {
  db: AiKnowledgeDatabase
  /** The auth context's tenant, never the request's. */
  tenantId: string
  auth: AuthContext
  storage: StorageService | null
}

/** What a download answers with; the route only applies it (and the conditional 304). */
interface FileDownload {
  /** The object's bytes — a one-shot stream; cancel it when answering 304. */
  body: ReadableStream<Uint8Array>
  /** Quoted, compared verbatim with `If-None-Match`. */
  etag: string
  /** The content type was PROVED framable: the route sets `embeddable` before any 304. */
  embeddable: boolean
  /** `Cache-Control` and `ETag` — all a 304 carries. */
  cacheHeaders: Record<string, string>
  /** The 200's headers: the cache headers plus type, length and the inline/attachment choice. */
  headers: Record<string, string>
}

/** The R2 seam or a 503 — a deployment without `FILES` fails loudly, not with a 500. */
function requireStorage(storage: StorageService | null): StorageService {
  if (!storage) {
    throw new ServiceUnavailableError('File storage is not configured', 'storage_not_configured')
  }
  return storage
}

/** The tenant's row, or 404. */
async function findTenantFile(db: KitDatabase, tenantId: string, id: string): Promise<FileRow> {
  const row = await db.query.files.findFirst({
    where: and(eq(files.id, id), eq(files.tenantId, tenantId)),
  })
  if (!row) throw new NotFoundError('File not found')
  return row
}

/**
 * May this reader open the document this object belongs to? A `documents`-scope object always has
 * one; an orphan (the document was deleted but the row survived a failure) reads as NOT visible,
 * which is the safe direction.
 */
async function canReadOwningDocument(
  db: AiKnowledgeDatabase,
  scope: AccessScope,
  fileId: string
): Promise<boolean> {
  const [row] = await db
    .select({ id: documents.id })
    .from(documents)
    .where(
      and(
        eq(documents.fileId, fileId),
        eq(documents.tenantId, scope.tenantId),
        visibleDocuments(scope)
      )
    )
    .limit(1)
  return Boolean(row)
}

/** The headers a stored object is served with — the inline/attachment rule lives here. */
function fileResponseHeaders(
  row: Pick<FileRow, 'contentType' | 'filename'>,
  object: { etag: string; size: number }
): Pick<FileDownload, 'cacheHeaders' | 'headers'> {
  const cacheHeaders = { 'Cache-Control': 'private, max-age=3600', ETag: object.etag }
  return {
    cacheHeaders,
    headers: {
      ...cacheHeaders,
      'Content-Type': row.contentType,
      'Content-Length': String(object.size),
      // Images and PDFs render inline; everything else downloads, so a stored `text/html` or SVG
      // can never execute script on this origin. A PDF is safe because the browser hands it to its
      // own viewer, which does not run the file's script in this document's context.
      'Content-Disposition': isInlineMimeType(row.contentType)
        ? 'inline'
        : `attachment; filename="${row.filename.replace(/"/g, '')}"`,
    },
  }
}

/**
 * Open a file for download (`GET /api/files/:id`): `read File`, the id, the tenant's row (404),
 * the owning document's visibility for a `documents`-scope object (the same 404), storage (503),
 * then the object — a row whose object is missing is logged and answers the same 404.
 */
export async function openFile(
  deps: FileScope & { logger: Pick<Logger, 'warn'> },
  fileId: string | undefined
): Promise<FileDownload> {
  const { db, tenantId, auth, storage, logger } = deps
  assertCan(auth.ability, 'read', 'File')
  const id = requireUuid(fileId, 'id')
  const row = await findTenantFile(db, tenantId, id)
  // A `documents`-scope object is the ORIGINAL behind a knowledge document, so it inherits
  // that document's visibility. Without this the restriction is one `/api/files/:id` away from
  // being nothing at all — the id is on the document card of anyone who ever could see it.
  if (
    row.scope === 'documents' &&
    !(await canReadOwningDocument(db, accessScopeOf(auth), row.id))
  ) {
    throw new NotFoundError('File not found')
  }
  const object = await requireStorage(storage).get(row.key)
  if (!object) {
    logger.warn({ fileId: row.id, key: row.key }, 'files: row exists but the object is missing')
    throw new NotFoundError('File not found')
  }
  return {
    body: object.body,
    etag: object.etag,
    embeddable: isEmbeddableMimeType(row.contentType),
    ...fileResponseHeaders(row, object),
  }
}

/**
 * Delete a file (`DELETE /api/files/:id`): `read File`, the id, the tenant's row (404), 409
 * `owned_by_document` for a knowledge-base original, then its uploader or `delete File` (403),
 * storage (503). The object and the row go; the caller's `avatarUrl` is cleared when it pointed
 * here. One `file.deleted` activity row through `defer`.
 */
export async function deleteFile(
  deps: FileScope & { defer: Defer },
  fileId: string | undefined
): Promise<void> {
  const { db, tenantId, auth, storage, defer } = deps
  assertCan(auth.ability, 'read', 'File')
  const id = requireUuid(fileId, 'id')
  const row = await findTenantFile(db, tenantId, id)
  // A knowledge-base original belongs to its `documents` row: delete the document instead.
  if (row.scope === 'documents') {
    throw new ConflictError(
      'This file is the original of a knowledge document; delete the document instead',
      'owned_by_document'
    )
  }
  // `delete` on THIS file: by default its uploader, or a role holding `delete File` (admin+).
  const user = auth.user
  if (!auth.ability.can('delete', tenantInstance('File', row, auth.tenantId))) {
    throw new ForbiddenError('You can only delete your own files')
  }

  await requireStorage(storage).delete(row.key)
  await db.delete(files).where(and(eq(files.id, row.id), eq(files.tenantId, tenantId)))
  if (user.avatarUrl === filePath(row.id)) {
    await db.update(users).set({ avatarUrl: null }).where(eq(users.id, user.id))
  }
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: user.id,
        type: 'file.deleted',
        subjectType: 'File',
        subjectId: row.id,
        metadata: { scope: row.scope, ownerUserId: row.ownerUserId },
      },
      auth.actor
    )
  )
}
