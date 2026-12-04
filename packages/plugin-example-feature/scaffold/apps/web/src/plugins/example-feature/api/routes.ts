/**
 * `/api/example-feature` — the reference plugin's CRUD surface.
 *
 *   POST   /ping                    read ExampleNote   — enqueue the smoke job, 202
 *   POST   /ping-link               read ExampleNote   — a signed link to the PUBLIC ping
 *   GET    /notes                   read ExampleNote
 *   POST   /notes                   create ExampleNote
 *   GET    /notes/:id               read ExampleNote
 *   PATCH  /notes/:id               own row, else update ExampleNote (admin+)
 *   DELETE /notes/:id               own row, else delete ExampleNote (admin+)
 *
 * **Thin, as the kit's own routes are**: each handler validates, calls ONE service in
 * `../services/notes.ts` with the request context whole and the RAW path id, and answers. It guards
 * nothing itself — the action, the id's shape, the tenant, the own-row rule, the nudge and the event
 * are the service's — so an app that rewrites this file (it is scaffold: the plugin's manifest
 * copies it into the app as an example) cannot drop a check. It reaches the services through the
 * plugin's server entry for its scaffold (`../public.ts`), never past it.
 *
 * Nothing here is plugin-specific except the names. A plugin route is a core route in every
 * respect — `createRouter()`, `validate()` with the contract from the plugin's own shared entry,
 * typed errors rather than hand-rolled JSON. What differs is only where it is REGISTERED
 * (`ServerPlugin.mounts`, attached to the engine by the scaffold's `../server.ts`) and how it
 * reaches the host: `requestCtx(c)`.
 *
 * The whole mount is behind `requireFeature('example-feature')` (see `../server.ts`), so with the
 * flag off every path here is a 404 `feature_disabled` — a 403 would confirm the surface exists.
 */

import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import { createRouter, requestCtx, validate } from '@rocketflare/kit-sdk/http'
import {
  type CreateExampleNoteRequest,
  createExampleNoteRequestSchema,
  type ExampleNoteListQuery,
  exampleNoteListQuerySchema,
  type UpdateExampleNoteRequest,
  updateExampleNoteRequestSchema,
} from '@rocketflare/plugin-example-feature/contracts'
import {
  createExampleNoteAs,
  deleteExampleNoteAs,
  getExampleNoteAs,
  listExampleNotesAs,
  mintExamplePingLinkAs,
  pingExampleQueueAs,
  updateExampleNoteAs,
} from '@rocketflare/plugin-example-feature/public'

export const exampleFeatureRouter = createRouter()

// ---- The smoke job --------------------------------------------------------------------------

/** All the CLI's `rocketflare example-feature ping` does: enqueue, answer 202 with the job. */
exampleFeatureRouter.post('/ping', async c => {
  const job = await pingExampleQueueAs(requestCtx(c))
  return c.json({ jobId: job.id, type: job.type, enqueuedAt: job.enqueuedAt }, 202)
})

exampleFeatureRouter.post('/ping-link', async c =>
  c.json(await mintExamplePingLinkAs(requestCtx(c)))
)

// ---- Notes ------------------------------------------------------------------------------------

exampleFeatureRouter.get('/notes', validate('query', exampleNoteListQuerySchema), async c => {
  const ctx: RequestCtx = requestCtx(c)
  return c.json(await listExampleNotesAs(ctx, ctx.valid<ExampleNoteListQuery>('query')))
})

exampleFeatureRouter.post('/notes', validate('json', createExampleNoteRequestSchema), async c => {
  const ctx: RequestCtx = requestCtx(c)
  return c.json(await createExampleNoteAs(ctx, ctx.valid<CreateExampleNoteRequest>('json')), 201)
})

exampleFeatureRouter.get('/notes/:id', async c =>
  c.json(await getExampleNoteAs(requestCtx(c), c.req.param('id')))
)

exampleFeatureRouter.patch(
  '/notes/:id',
  validate('json', updateExampleNoteRequestSchema),
  async c => {
    const ctx: RequestCtx = requestCtx(c)
    const patch = ctx.valid<UpdateExampleNoteRequest>('json')
    return c.json(await updateExampleNoteAs(ctx, c.req.param('id'), patch))
  }
)

exampleFeatureRouter.delete('/notes/:id', async c => {
  await deleteExampleNoteAs(requestCtx(c), c.req.param('id'))
  return c.body(null, 204)
})
