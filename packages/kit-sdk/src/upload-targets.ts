/**
 * A plugin's (or a domain's) declared upload target, adapted to the kit's own `UploadTarget`
 * (`@rocketflare/kit-core/files/upload-targets`): its permission checked before `prepare` and again
 * before `confirm`, its
 * `RequestCtx`, its `fields` schema, its key rule, and `confirm` handed the stored object's store.
 * The kit's upload service and target list see only the adapted shape; the app applies this where
 * it assembles its units (`src/units/server.ts`), so nothing below the SDK imports the plugin API.
 *
 * `confirm`'s deprecated `bucket` is the runtime's own bucket object, which this file cannot name
 * how to reach: the app hands in the resolver (`RawUploadBucket`), the Cloudflare one in
 * `@rocketflare/kit-platform-cloudflare/storage`.
 */

import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { asAppDatabase } from '@rocketflare/kit-core/db/client'
import { tenantStoragePrefix } from '@rocketflare/kit-core/files/internal/storage'
import {
  FILES_BINDING,
  orOctetStream,
  pluginUploadKeyIssue,
  type UploadTarget,
} from '@rocketflare/kit-core/files/upload-targets'
import { ApiError, ValidationError } from '@rocketflare/kit-core/http/errors'
import { guardPermission } from '@rocketflare/kit-core/http/middleware/internal/permissions'
import type { AppContext } from '@rocketflare/kit-core/http/types'
import { DomainUnavailableError } from '@rocketflare/kit-core/org/internal/domain-switch'
import type { ZodType } from 'zod'
import type { PluginBindings } from './types'
import type { PluginConfirmedUpload, PluginUploadTarget } from './uploads'

/** The runtime's raw bucket under a binding — `PluginConfirmedUpload.bucket`. */
type RawUploadBucket = (env: PluginBindings, binding: string) => PluginConfirmedUpload['bucket']

/**
 * The upload routes are the kit's (`/api/uploads`), mounted under no unit: before a target's own
 * code runs, the request becomes its unit's, as a unit's mount makes it — stamped (so the
 * `RequestCtx` reads the unit's role and `startAgentRun` checks the unit's `dependsOn` edge) and
 * behind the unit's door (404 `domain_unavailable` for a person it is not open to here).
 */
function enterUnit(c: AppContext, unitId: string): void {
  c.set('unitId', unitId)
  const auth = c.get('auth')
  if (auth?.tenantId && !auth.domains.includes(unitId)) throw new DomainUnavailableError(unitId)
}

/** A plugin's declaration, adapted: its permission, its `RequestCtx`, its schema, its key rule. */
export function adaptPluginUploadTarget(
  pluginId: string,
  declared: PluginUploadTarget,
  rawBucket: RawUploadBucket
): UploadTarget {
  const binding = declared.bucket?.binding ?? FILES_BINDING
  const fieldsSchema: ZodType | undefined = declared.fields
  const owner = declared.owner
  return {
    id: declared.id,
    // The declared owner, handed the app's database as every unit callback is.
    ...(owner && {
      owner: {
        canRead: (db, scope, fileId) => owner.canRead(asAppDatabase(db), scope, fileId),
        deleteRefusal: owner.deleteRefusal,
      },
    }),
    binding,
    bucketName: c =>
      declared.bucket ? declared.bucket.name(c.env) : c.get('config').FILES_BUCKET_NAME,
    maxBytes: declared.maxBytes,
    async prepare(c, input) {
      enterUnit(c, pluginId)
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
      const { requestCtx } = await import('./http')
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
      enterUnit(c, pluginId)
      // Asked again at confirm: the permission may have gone since prepare.
      guardPermission(c, declared.permission.action, declared.permission.subject)
      const { requestCtx } = await import('./http')
      const answer = await declared.confirm(requestCtx(c), {
        uploadId: upload.uploadId,
        key: upload.key,
        filename: upload.filename,
        contentType: upload.contentType,
        size: upload.size,
        state: upload.state,
        storage: upload.storage,
        bucket: rawBucket(c.env, upload.binding),
      })
      return { status: answer.status ?? 201, body: answer.body }
    },
  }
}
