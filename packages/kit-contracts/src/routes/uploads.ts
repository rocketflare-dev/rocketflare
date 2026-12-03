/**
 * `/api/uploads` — a file straight to storage (`route:uploads`): ask for a URL, `PUT` the bytes to
 * it, then confirm.
 *
 * The URL a ticket answers is its own credential, so a caller sends the `PUT` to it as answered,
 * with exactly the answered headers and no cookie, and never builds it. With object storage's key
 * pair configured it is a presigned URL on another origin; without one (development, or a Worker
 * without the pair, up to 10 MB) it is the Worker's own stand-in, {@link uploadContentRoute}, whose
 * contract the suite holds a deployment's fallback to.
 */
import { z } from 'zod'
import { createUploadRequestSchema, createUploadResponseSchema } from '../uploads'
import { defineRoute } from './contract'

const NO_SUCH_UPLOAD = {
  status: 404,
  code: 'not_found',
  when: 'the organisation has no pending upload with the id',
}

/** `POST /api/uploads` → 201: the URL to `PUT` the bytes to, after every check the target makes. */
export const createUploadRoute = defineRoute({
  id: 'uploads.create',
  method: 'POST',
  path: '/api/uploads',
  body: createUploadRequestSchema,
  response: createUploadResponseSchema,
  status: [201],
  errors: [
    { status: 400, code: 'unknown_upload_target', when: 'no unit declares the target' },
    {
      status: 413,
      code: 'payload_too_large',
      when: 'the declared size is over the target’s limit, or over the Worker’s when it stores the bytes itself (`details.directUploads: false`)',
    },
  ],
})

/**
 * `POST /api/uploads/:id/confirm`: the stored object handed to its target, whose answer this is —
 * each target's own shape (a document, an avatar's file), parsed by the caller with the target's
 * schema, so the contract's own is any JSON.
 */
export const confirmUploadRoute = defineRoute({
  id: 'uploads.confirm',
  method: 'POST',
  path: '/api/uploads/:id/confirm',
  response: z.unknown(),
  status: [200, 201],
  errors: [
    NO_SUCH_UPLOAD,
    { status: 400, code: 'upload_missing', when: 'nothing has been stored at the URL yet' },
  ],
})

/**
 * `PUT /api/upload-content/:id?token`: the Worker's own stand-in for a presigned URL, handed out
 * when object storage's key pair is not configured. Public: the token is the credential, as a
 * signature is on a presigned URL. The body is the file's bytes with the ticket's headers; the
 * object is written once.
 */
export const uploadContentRoute = defineRoute({
  id: 'uploads.content',
  method: 'PUT',
  path: '/api/upload-content/:id',
  auth: 'public',
  query: z.object({ token: z.string() }),
  encoding: 'binary',
  response: null,
  errors: [
    {
      status: 403,
      code: 'forbidden',
      when: 'the token is not the upload’s, the URL was used, or the headers are not the signed ones',
    },
  ],
})
