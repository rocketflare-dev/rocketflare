/**
 * kit-ai's upload target: `documents`, a knowledge document. `prepare` checks the type, the fields
 * and the visibility, and answers every 503 (no embeddings, no conversion) before the client is
 * handed a URL; `confirm` ingests the stored bytes. The shared flow — presign, the Worker's upload
 * URL, expiry, the key rule — is `services/uploads/`.
 */
import {
  type DocumentUploadType,
  type IngestDocumentResponse,
  resolveDocumentUploadType,
  uploadDocumentFieldsSchema,
} from '@rocketflare/shared/ai/embeddings'
import { MAX_UPLOAD_BYTES } from '@rocketflare/shared/files'
import { contractsOf } from '../../middleware/contracts'
import { guardPermission } from '../../middleware/permissions'
import { platformOf } from '../../middleware/platform'
import { unitsOf } from '../../middleware/units'
import { ApiError, ServiceUnavailableError, ValidationError } from '../../utils/core/errors'
import { withAuthAndDb } from '../../utils/routes/route-helpers'
import { accessScopeOf, grantsOn, resolveRequestedVisibility } from '../access'
import { recordActivity } from '../activity'
import { buildStorageKey } from '../storage'
import { FILES_BINDING, filesBucketName, type UploadTarget } from '../uploads/targets'
import { canConvert } from './convert'
import { documentVisibility } from './document-visibility'
import { ConversionNotConfiguredError, ingestFile, toDocument } from './ingest'
import { resolveEmbeddings } from './resolve'

interface DocumentUploadState extends Record<string, unknown> {
  type: DocumentUploadType
  title?: string
  source?: string
  visibility: 'tenant' | 'groups'
  groupIds: string[]
}

/** The `documents` target, carried on kit-ai's unit (`kit-unit.ts`). */
export const documentsUploadTarget: UploadTarget = {
  id: 'documents',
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
      visibility: access.visibility,
      groupIds: [...access.groupIds],
    }
    return { key, contentType: type.contentType, state }
  },
  async confirm(c, upload) {
    const { db, tenantId, user, cfg, defer, tracer } = withAuthAndDb(c)
    const state = upload.state as DocumentUploadState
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
          visibility: state.visibility,
          groupIds: state.groupIds,
        },
        {
          units: unitsOf(c),
          contracts: contractsOf(c),
          jobs: platformOf(c).jobs,
          storage: upload.storage,
          tracer,
        }
      )
    } catch (err) {
      if (err instanceof ConversionNotConfiguredError) throw conversionNotConfigured()
      throw err
    }
    const { document, mode, deduplicated } = result
    if (!deduplicated) {
      defer(() =>
        recordActivity(db, {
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
        })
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
