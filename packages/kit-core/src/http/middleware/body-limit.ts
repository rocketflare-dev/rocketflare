/**
 * Request body caps. Cloudflare already caps bodies at 100–500 MB; 1 MB of JSON is plenty for
 * every route and protects the DB/LLM paths. **No core route takes a file**: uploads go through
 * `/api/uploads` (`files/uploads.ts`), straight to storage when the R2 key pair is set. Without it,
 * the file comes to the Worker's own `PUT /api/upload-content/:id`, whose cap is picked per request:
 * the largest target's `maxBytes` in `development`, `MAX_WORKER_UPLOAD_BYTES` (10 MB) deployed —
 * the route then holds the body to the exact declared length.
 *
 * A plugin's public mount may declare its own `bodyLimitBytes` (≤ the app's
 * `PUBLIC_BODY_MAX_BYTES`, 10 MiB by default), which REPLACES the 1 MB cap beneath its prefix. A plugin's file goes to an upload target
 * (`ServerPlugin.uploadTargets`), never in a request body of its own.
 *
 * Hono's `bodyLimit` counts bytes whatever the content type, so a cap covers JSON, form-encoded
 * and `application/scim+json` alike. Over-limit → 413 in the shared envelope.
 */

import type { Context, MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'

export const MAX_JSON_BODY_BYTES = 1024 * 1024

/**
 * The default host ceiling on a public body (a mount's `bodyLimitBytes`, a public site form's):
 * a SCIM bulk request or a signed SAML POST, not a file. The app sets its own as
 * `PUBLIC_BODY_MAX_BYTES` (`src/config.ts`, or the var), read per request by `publicBodyCeiling`.
 */
export const MAX_PUBLIC_MOUNT_BODY_BYTES = 10 * 1024 * 1024

/** The request's ceiling on a public body: the app's `PUBLIC_BODY_MAX_BYTES`, else the default. */
export function publicBodyCeiling(c: Context): number {
  const config = c.get('config') as { PUBLIC_BODY_MAX_BYTES?: number } | undefined
  return config?.PUBLIC_BODY_MAX_BYTES ?? MAX_PUBLIC_MOUNT_BODY_BYTES
}

const tooLarge = (c: Context) =>
  c.json({ error: 'Request body too large', statusCode: 413, code: 'payload_too_large' }, 413)

export const jsonBodyLimit = bodyLimit({ maxSize: MAX_JSON_BODY_BYTES, onError: tooLarge })

/** `pathname` is `prefix` or beneath it — `/api/hooks/a` never claims `/api/hooks/ab`. */
export function isUnderPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`)
}

/** A prefix that replaces the JSON cap with its own — a public mount's `bodyLimitBytes`. */
export interface BodyLimitOverride {
  prefix: string
  maxBytes: number
}

/** The Worker's upload URL: its prefix and, per request, the largest body it may take. */
export interface WorkerUploadLimit {
  prefix: string
  maxBytes: (c: Context) => number
}

export interface ApiBodyLimitOptions {
  overrides?: readonly BodyLimitOverride[]
  workerUpload?: WorkerUploadLimit
}

/**
 * The `/api/*` body cap (middleware step 5), first match wins: beneath the Worker upload prefix,
 * its per-request cap; beneath an override prefix, its own cap — the longest matching prefix wins,
 * clamped to the app's ceiling (`publicBodyCeiling`); everything else `jsonBodyLimit`.
 */
export function apiBodyLimit(options: ApiBodyLimitOptions = {}): MiddlewareHandler {
  const { overrides = [], workerUpload } = options
  const limits = [...overrides].sort((a, b) => b.prefix.length - a.prefix.length)
  return (c, next) => {
    const path = c.req.path
    if (workerUpload && isUnderPrefix(path, workerUpload.prefix)) {
      const maxSize = Math.max(0, workerUpload.maxBytes(c))
      return bodyLimit({ maxSize, onError: tooLarge })(c, next)
    }
    const own = limits.find(l => isUnderPrefix(path, l.prefix))
    if (!own) return jsonBodyLimit(c, next)
    const maxSize = Math.min(Math.max(0, own.maxBytes), publicBodyCeiling(c))
    return bodyLimit({ maxSize, onError: tooLarge })(c, next)
  }
}
