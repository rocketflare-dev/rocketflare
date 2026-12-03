/**
 * `/api/files`: download / delete over the `StorageService` seam (an upload is `/api/uploads`,
 * straight to storage — targets `avatars`, `uploads`, `documents`). Objects live in R2 under a
 * tenant prefix; the `files` row is the index and the ONLY thing the browser can name. Thin: each
 * handler calls ONE service in `services/ai/files.ts` with the caller's `auth` and the storage
 * seam, and applies its answer. Every check — `read File`, the id's shape, the tenant predicate
 * (a file uploaded in one organisation is a 404 in another; known gap: the person's `avatarUrl` is
 * global, the object is not), a `documents`-scope object inheriting its document's visibility,
 * who may delete, and which content types render inline or may be framed — is made there.
 *
 * Bytes stream through the Worker with `Cache-Control: private`. A PDF opts into being FRAMED
 * (`c.set('embeddable', true)` → `SAMEORIGIN` + `frame-ancestors 'self'`, see
 * `middleware/security-headers.ts`) BEFORE the 304 return, so a revalidation from inside the
 * viewer's `<object>` carries the relaxed framing headers too.
 */

import { deleteFile, openFile } from '@rocketflare/kit-ai/knowledge/documents/files'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'

export const filesRouter = createRouter()

// ---- GET /api/files/:id ----------------------------------------------------------------

filesRouter.get('/:id', async c => {
  const { db, tenantId, auth, logger } = withAuthAndDb(c)
  const storage = platformOf(c).storage
  const file = await openFile({ db, tenantId, auth, storage, logger }, c.req.param('id'))
  if (file.embeddable) c.set('embeddable', true)
  if (c.req.header('If-None-Match') === file.etag) {
    await file.body.cancel().catch(() => {})
    return c.body(null, 304, file.cacheHeaders)
  }
  return c.body(file.body, 200, file.headers)
})

// ---- DELETE /api/files/:id -------------------------------------------------------------

filesRouter.delete('/:id', async c => {
  const { db, tenantId, auth, defer } = withAuthAndDb(c)
  const storage = platformOf(c).storage
  await deleteFile({ db, tenantId, auth, storage, defer }, c.req.param('id'))
  return c.body(null, 204)
})
