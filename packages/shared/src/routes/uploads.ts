/**
 * `/api/uploads` — a file straight to storage (`route:uploads`): ask for a URL, `PUT` the bytes to
 * it (not a route: the URL is its own credential), then confirm.
 */
import { z } from 'zod'
import { createUploadRequestSchema, createUploadResponseSchema } from '../uploads'
import { defineRoute } from './contract'

/** `POST /api/uploads` → 201: the URL to `PUT` the bytes to, after every check the target makes. */
export const createUploadRoute = defineRoute({
  id: 'uploads.create',
  method: 'POST',
  path: '/api/uploads',
  body: createUploadRequestSchema,
  response: createUploadResponseSchema,
  status: [201],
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
    { status: 404, code: 'not_found', when: 'the organisation has no pending upload with the id' },
  ],
})
