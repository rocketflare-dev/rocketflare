/**
 * kit-ai's upload target: `documents`, a knowledge document. `prepare` checks the type, the fields
 * and the visibility, and answers every 503 (no embeddings, no conversion) before the client is
 * handed a URL; `confirm` asks the permission and the visibility again, then ingests the stored
 * bytes. The shared flow — presign, the Worker's upload
 * URL, expiry, the key rule — is `@rocketflare/kit-core/files/uploads`.
 */
import {
  type DocumentUploadType,
  type IngestDocumentResponse,
  resolveDocumentUploadType,
  uploadDocumentFieldsSchema,
} from '@rocketflare/kit-contracts/ai/embeddings'
import { MAX_UPLOAD_BYTES } from '@rocketflare/kit-contracts/files'
import { recordActivityAs } from '@rocketflare/kit-core/activity/activity'
import type { KitDatabase } from '@rocketflare/kit-core/db/client'
import { buildStorageKey } from '@rocketflare/kit-core/files/internal/storage'
import {
  FILES_BINDING,
  type FileOwner,
  filesBucketName,
  type UploadTarget,
} from '@rocketflare/kit-core/files/upload-targets'
import {
  ApiError,
  ServiceUnavailableError,
  ValidationError,
} from '@rocketflare/kit-core/http/errors'
import { hostOf } from '@rocketflare/kit-core/http/middleware/host'
import { guardPermission } from '@rocketflare/kit-core/http/middleware/internal/permissions'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import {
  type AccessScope,
  accessScopeOf,
  grantsOn,
  resolveRequestedVisibility,
} from '@rocketflare/kit-core/permissions/internal/access'
import { and, eq } from 'drizzle-orm'
import { resolveEmbeddings } from '../../../models/internal/resolve'
import { documents } from '../../tables/documents'
import { documentVisibility, visibleDocuments } from '../document-visibility'
import { ConversionNotConfiguredError, ingestFile, toDocument, writtenAtOf } from '../ingest'
import { canConvert } from './convert'

interface DocumentUploadState extends Record<string, unknown> {
  type: DocumentUploadType
  title?: string
  source?: string
  writtenOn?: string
  visibility: 'tenant' | 'groups'
  groupIds: string[]
}

/**
 * May this reader open the document this stored original belongs to? A `documents`-scope file
 * always has one; an orphan (the document was deleted but the row survived a failure) reads as
 * NOT visible, which is the safe direction.
 */
async function canReadOwningDocument(
  db: KitDatabase,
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

/**
 * A `documents`-scope file is the ORIGINAL behind a knowledge document: kit-core's file service
 * (`@rocketflare/kit-core/files/files`) serves it only to a reader of the document and refuses
 * to delete it on its own.
 */
const documentFileOwner: FileOwner = {
  canRead: canReadOwningDocument,
  deleteRefusal: {
    message: 'This file is the original of a knowledge document; delete the document instead',
    code: 'owned_by_document',
  },
}

/** The `documents` target, carried on kit-ai's knowledge unit (`../../unit.ts`). */
export const documentsUploadTarget: UploadTarget = {
  id: 'documents',
  owner: documentFileOwner,
  binding: FILES_BINDING,
  bucketName: filesBucketName,
  maxBytes: MAX_UPLOAD_BYTES,
  async prepare(c, input) {
    const { db, cfg, auth } = withAuthAndDb(c)
    guardPermission(c, 'create', 'Document')
    const type = resolveDocumentUploadType(input.filename, input.contentType)
    if (!type) {
      throw new ApiError(
        415,
        'Unsupported document type: upload a PDF, Word, Excel, OpenDocument, HTML, XML, CSV, JSON, Markdown or text file',
        'unsupported_media_type',
        { contentType: input.contentType || null, filename: input.filename }
      )
    }
    const fields = uploadDocumentFieldsSchema.safeParse(input.fields)
    if (!fields.success) throw new ValidationError(fields.error.issues, 'Invalid fields')
    const access = await resolveRequestedVisibility(db, accessScopeOf(auth), fields.data)
    // Everything that can 503 is checked HERE, before the client is handed a URL.
    await resolveEmbeddings(db, cfg, platformOf(c), input.tenantId)
    if (type.kind === 'convert' && !canConvert(platformOf(c))) throw conversionNotConfigured()
    const key = buildStorageKey({
      tenantId: input.tenantId,
      scope: 'documents',
      name: input.filename,
      id: input.uploadId,
    })
    const state: DocumentUploadState = {
      type,
      title: fields.data.title,
      source: fields.data.source,
      writtenOn: fields.data.writtenOn,
      visibility: access.visibility,
      groupIds: [...access.groupIds],
    }
    return { key, contentType: type.contentType, state }
  },
  async confirm(c, upload) {
    const { db, tenantId, user, auth, cfg, defer, tracer } = withAuthAndDb(c)
    // Asked again here, as of now: the upload window is long enough for a role or a group
    // membership to change between prepare and the document's creation.
    guardPermission(c, 'create', 'Document')
    const state = upload.state as DocumentUploadState
    const access = await resolveRequestedVisibility(db, accessScopeOf(auth), {
      visibility: state.visibility,
      groupIds: state.groupIds,
    })
    let result: Awaited<ReturnType<typeof ingestFile>>
    try {
      result = await ingestFile(
        db,
        cfg,
        platformOf(c),
        {
          tenantId,
          userId: user.id,
          file: {
            key: upload.key,
            size: upload.size,
            read: async () => {
              const object = await upload.storage.get(upload.key)
              if (!object) throw new Error(`uploads: ${upload.key} vanished before it was read`)
              return new Response(object.body).blob()
            },
          },
          filename: upload.filename,
          type: state.type,
          title: state.title,
          source: state.source,
          writtenAt: writtenAtOf(state.writtenOn),
          visibility: access.visibility,
          groupIds: [...access.groupIds],
        },
        {
          ...hostOf(c),
          jobs: platformOf(c).jobs,
          storage: upload.storage,
          tracer,
          logger: c.get('logger'),
        }
      )
    } catch (err) {
      if (err instanceof ConversionNotConfiguredError) throw conversionNotConfigured()
      throw err
    }
    const { document, mode, deduplicated } = result
    if (!deduplicated) {
      defer(() =>
        recordActivityAs(
          db,
          {
            tenantId,
            userId: user.id,
            type: 'document.ingested',
            subjectType: 'Document',
            subjectId: document.id,
            metadata: {
              mode,
              status: document.status,
              chunkCount: document.chunkCount,
              contentType: document.contentType,
              sizeBytes: document.sizeBytes,
              fileId: document.fileId,
              visibility: document.visibility,
            },
          },
          auth.actor
        )
      )
    }
    const groups =
      (await grantsOn(db, documentVisibility, tenantId, [document.id])).get(document.id) ?? []
    const body: IngestDocumentResponse = { ...toDocument(document, groups), deduplicated }
    return { status: deduplicated ? 200 : 201, body }
  },
}

function conversionNotConfigured() {
  return new ServiceUnavailableError(
    'Document conversion is not configured on this server; upload text, Markdown, CSV or JSON instead',
    'conversion_not_configured'
  )
}
