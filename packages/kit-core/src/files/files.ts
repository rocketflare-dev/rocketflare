/**
 * Reading and deleting a stored file as a person — everything the app's `/api/files` route
 * decides. The `files` row is the index and the ONLY thing the browser can name
 * (`/api/files/:id`); every lookup here carries the auth context's tenant, so a file uploaded in
 * one organisation is a 404 in another. Each entry point asserts `read File` from the
 * `auth.ability` it is handed before any query, then a raw id's shape, so 403 comes before 404:
 *
 * - **A file that belongs to a record inherits the record's visibility.** The upload target named
 *   by the row's `scope` says so through its `owner` (`upload-targets.ts`, `FileOwner`): kit-ai's
 *   `documents` target makes the original behind a knowledge document as visible as the document.
 *   A reader who cannot open the record gets the same 404 as for no file at all. A row whose scope
 *   no unit's target claims and that is not kit-core's own (`avatars`, `uploads`) is read as not
 *   visible, the safe side: it is what a `documents` original reads as once knowledge is removed.
 * - **A file of a governed unit's target is behind the unit's door**, as its upload is: a person
 *   the unit is closed to here (access mode, kill switch) gets the same 404, before its owner is
 *   asked and before delete's 409 or 403.
 * - **What may render on this origin is decided here, not by the caller**: images and PDFs
 *   (`INLINE_MIME_TYPES`) are `inline`, everything else an `attachment`, so a stored `text/html` or
 *   SVG can never execute; only a proven framable type (`isEmbeddableMimeType`, a PDF) asks for the
 *   relaxed framing headers (`embeddable`).
 * - **The browser asks every time** (`private, no-cache`, with an `ETag` a 304 answers): access to a
 *   file can end (its record, its unit, the membership), and a copy kept without asking would still
 *   open. An avatar is kept for an hour: the whole organisation sees it, on every page.
 * - Delete: a file with an owner is 409 with the owner's code (`owned_by_document`: delete the
 *   document instead); else its uploader or `delete File` (403).
 *
 * R2 is passed in as a `StorageService`, or null when the Worker has no `FILES` binding — a 503
 * `storage_not_configured` at the point the bytes are needed, after the lookups. The units are the
 * caller's list (`unitsOf(c)`), read per call.
 */
import { filePath, isEmbeddableMimeType, isInlineMimeType } from '@rocketflare/kit-contracts/files'
import { and, eq } from 'drizzle-orm'
import { recordActivityAs } from '../activity/activity'
import type { KitDatabase } from '../db/client'
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
} from '../http/errors'
import type { Defer } from '../http/route-helpers'
import type { AuthContext } from '../http/types'
import { users } from '../identity/tables/users'
import type { Logger } from '../observability/logger'
import { accessScopeOf } from '../permissions/internal/access'
import { assertCan, requireUuid } from '../permissions/internal/assert-can'
import { tenantInstance } from '../permissions/internal/subjects'
import { type CoreUnit, isGovernedUnit } from '../units/units'
import type { StorageService } from './internal/storage'
import { type FileRow, files } from './internal/tables/files'
import type { FileOwner } from './upload-targets'

/** Who acts, in which tenant, and the storage seam (null = no `FILES` binding). */
interface FileScope {
  db: KitDatabase
  /** The auth context's tenant, never the request's. */
  tenantId: string
  auth: AuthContext
  storage: StorageService | null
  /** The units the app runs (`unitsOf(c)`): their upload targets say who owns a file. */
  units: readonly CoreUnit[]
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

/** kit-core's own scopes: their files belong to no record. */
const OWN_SCOPES: ReadonlySet<string> = new Set(['avatars', 'uploads'])

/**
 * Who owns a row's file: the `owner` of the upload target named by its scope, `null` for one of
 * kit-core's own scopes, `'unclaimed'` for a scope no unit's target claims (its owner removed).
 * The target is looked up with the unit that declares it (a later unit's target of the same id
 * wins, as in `uploadTargets`): a file of a governed unit's target is behind that unit's door, so
 * a person the unit is closed to here (its access mode, its kill switch: not in `auth.domains`)
 * gets `'closed'`, read by both callers as no file at all.
 */
function ownerOf(
  units: readonly CoreUnit[],
  auth: AuthContext,
  scope: string
): FileOwner | null | 'unclaimed' | 'closed' {
  if (OWN_SCOPES.has(scope)) return null
  let found: { unit: CoreUnit; owner: FileOwner | undefined } | undefined
  for (const unit of units) {
    for (const target of unit.uploadTargetHandlers ?? []) {
      if (target.id === scope) found = { unit, owner: target.owner }
    }
  }
  if (!found) return 'unclaimed'
  if (isGovernedUnit(found.unit) && !auth.domains.includes(found.unit.id)) return 'closed'
  return found.owner ?? null
}

/**
 * `attachment`, naming the file. A header holds ASCII only, so another name also goes as `filename*`
 * (RFC 5987), which a browser prefers.
 */
function attachmentNamed(filename: string): string {
  const ascii = filename.replace(/[^ -~]/g, '_')
  const named = `attachment; filename="${ascii.replace(/["\\]/g, '')}"`
  if (ascii === filename) return named
  // A lone surrogate, which `encodeURIComponent` throws on, becomes U+FFFD.
  const wellFormed = new TextDecoder().decode(new TextEncoder().encode(filename))
  const encoded = encodeURIComponent(wellFormed).replace(
    /['()*]/g,
    c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  )
  return `${named}; filename*=UTF-8''${encoded}`
}

/** The headers a stored object is served with — the inline/attachment rule lives here. */
function fileResponseHeaders(
  row: Pick<FileRow, 'contentType' | 'filename' | 'scope'>,
  object: { etag: string; size: number }
): Pick<FileDownload, 'cacheHeaders' | 'headers'> {
  const cacheControl = row.scope === 'avatars' ? 'private, max-age=3600' : 'private, no-cache'
  const cacheHeaders = { 'Cache-Control': cacheControl, ETag: object.etag }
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
        : attachmentNamed(row.filename),
    },
  }
}

/**
 * Open a file for download (`GET /api/files/:id`): `read File`, the id, the tenant's row (404),
 * the owning record's visibility for a file that has one (the same 404), storage (503),
 * then the object — a row whose object is missing is logged and answers the same 404.
 */
export async function openFile(
  deps: FileScope & { logger: Pick<Logger, 'warn'> },
  fileId: string | undefined
): Promise<FileDownload> {
  const { db, tenantId, auth, storage, logger, units } = deps
  assertCan(auth.ability, 'read', 'File')
  const id = requireUuid(fileId, 'id')
  const row = await findTenantFile(db, tenantId, id)
  // A file that belongs to a record (the original behind a knowledge document) inherits that
  // record's visibility. Without this the restriction is one `/api/files/:id` away from being
  // nothing at all — the id is on the document card of anyone who ever could see it.
  const owner = ownerOf(units, auth, row.scope)
  if (
    owner === 'unclaimed' ||
    owner === 'closed' ||
    (owner && !(await owner.canRead(db, accessScopeOf(auth), row.id)))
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
 * Delete a file (`DELETE /api/files/:id`): `read File`, the id, the tenant's row (404), for a file
 * that belongs to a record the same 404 when its owner hides the record from this reader, else 409
 * (`owned_by_document`, or the owning target's code), then its uploader or `delete File` (403),
 * storage (503). The object and the row go; the caller's `avatarUrl` is cleared when it pointed
 * here. One `file.deleted` activity row through `defer`.
 */
export async function deleteFile(
  deps: FileScope & { defer: Defer },
  fileId: string | undefined
): Promise<void> {
  const { db, tenantId, auth, storage, defer, units } = deps
  assertCan(auth.ability, 'read', 'File')
  const id = requireUuid(fileId, 'id')
  const row = await findTenantFile(db, tenantId, id)
  // A file that belongs to a record (a knowledge-base original) goes with it: delete the record.
  // A reader the owner hides the record from gets the 404 `openFile` gives, never the 409 that
  // would confirm the file exists.
  const owner = ownerOf(units, auth, row.scope)
  // A file behind a unit's door this person may not pass: the same 404 as no file at all.
  if (owner === 'closed') throw new NotFoundError('File not found')
  if (owner && owner !== 'unclaimed') {
    if (!(await owner.canRead(db, accessScopeOf(auth), row.id))) {
      throw new NotFoundError('File not found')
    }
    throw new ConflictError(owner.deleteRefusal.message, owner.deleteRefusal.code)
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
