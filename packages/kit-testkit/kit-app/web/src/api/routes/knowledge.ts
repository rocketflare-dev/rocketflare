// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/knowledge.ts`. Do not edit: it is written from the kit's own file.
/**
 * `/api/knowledge`: reviewing knowledge facts. Mounted behind `authMiddleware` AND
 * `requireFeature('knowledge-facts')` in `api/index.ts`, so with the flag off every route here is
 * the 404 `feature_disabled` an unknown route is.
 *
 * - `GET /review` — open items (facts unconfirmed or in conflict, staging entities with a
 *   possible match): mine, or everyone's with `manage KnowledgeFact` (`?mine=true` narrows).
 * - `POST /facts/:id/review` `{ action: confirm | reject | prefer }`.
 * - `GET /entities/:type/:id` — the entity card.
 * - `GET /mentioned?q=` — the facts about the entities a search query names (the Search page).
 * - `GET /documents/:id/facts` — the facts read from one document (the document viewer).
 * - `POST /documents/:id/facts/read` — read them again (whoever may edit the document).
 * - `GET /entities` — entities with current facts, counts and filters (the Knowledge Facts view).
 * - `POST /entities/:id/merge` `{ into }` · `/promote` `{ id }` · `/keep-separate`.
 * - `GET /entities/:id/promote-candidates?q=` — the Promote picker (the type's rows matching `q`).
 *
 * Thin: one `services/knowledge/facts-admin.ts` call per handler with `auth` and the raw path id.
 * The flag (again), `read` / `update KnowledgeFact`, the id's shape, the reviewer-or-manager rule
 * (403), the document visibility a fact inherits (hidden = 404, never 403), the activity rows and
 * the `entity.changed { entity: 'knowledge' }` nudges are the service's.
 */

import {
  documentFactsAs,
  entityCardAs,
  entityConnectionsAs,
  keepEntitySeparateAs,
  knowledgeMapAs,
  listKnowledgeEntitiesAs,
  listReviewItemsAs,
  mentionedFactsAs,
  mergeEntityAs,
  promoteCandidatesAs,
  promoteEntityAs,
  readDocumentAgainAs,
  reviewFactAs,
} from '@rocketflare/kit-ai/knowledge/facts/facts-admin'
import {
  entityCardParamSchema,
  factReviewRequestSchema,
  type KnowledgeEntityList,
  knowledgeEntityListQuerySchema,
  knowledgeMapQuerySchema,
  knowledgeReviewQuerySchema,
  type MentionedFactsResponse,
  mentionedFactsQuerySchema,
  mergeEntityRequestSchema,
  promoteCandidatesQuerySchema,
  promoteEntityRequestSchema,
} from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { unitsOf } from '@rocketflare/kit-core/http/middleware/units'
import { paginated } from '@rocketflare/kit-core/http/pagination'
import { withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate } from '@rocketflare/kit-core/http/validate'

export const knowledgeRouter = createRouter()

knowledgeRouter.get('/review', validate('query', knowledgeReviewQuerySchema), async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  const query = c.req.valid('query')
  const { items, total } = await listReviewItemsAs({ db, units: unitsOf(c), tenantId, auth }, query)
  return c.json(paginated(items, total, query))
})

knowledgeRouter.post('/facts/:id/review', validate('json', factReviewRequestSchema), async c => {
  const { db, tenantId, auth, defer, realtime } = withAuthAndDb(c)
  const deps = { db, units: unitsOf(c), tenantId, auth, defer, realtime }
  return c.json(await reviewFactAs(deps, c.req.param('id'), c.req.valid('json')))
})

knowledgeRouter.get('/mentioned', validate('query', mentionedFactsQuerySchema), async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  const body: MentionedFactsResponse = await mentionedFactsAs(
    { db, units: unitsOf(c), tenantId, auth },
    c.req.valid('query').q
  )
  return c.json(body)
})

knowledgeRouter.get('/documents/:id/facts', async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  return c.json(await documentFactsAs({ db, units: unitsOf(c), tenantId, auth }, c.req.param('id')))
})

knowledgeRouter.post('/documents/:id/facts/read', async c => {
  const { db, cfg, tenantId, auth, defer } = withAuthAndDb(c)
  const platform = platformOf(c)
  const deps = { db, cfg, platform, jobs: platform.jobs, units: unitsOf(c), tenantId, auth, defer }
  return c.json(await readDocumentAgainAs(deps, c.req.param('id')), 202)
})

knowledgeRouter.get('/entities', validate('query', knowledgeEntityListQuerySchema), async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  const query = c.req.valid('query')
  const { items, total, columns, facets } = await listKnowledgeEntitiesAs(
    { db, units: unitsOf(c), tenantId, auth },
    query
  )
  const body: KnowledgeEntityList = { ...paginated(items, total, query), columns, facets }
  return c.json(body)
})

knowledgeRouter.get('/map', validate('query', knowledgeMapQuerySchema), async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  return c.json(
    await knowledgeMapAs({ db, units: unitsOf(c), tenantId, auth }, c.req.valid('query'))
  )
})

// Before `/entities/:type/:id`, which would otherwise read this as type = id, id = the word.
knowledgeRouter.get(
  '/entities/:id/promote-candidates',
  validate('query', promoteCandidatesQuerySchema),
  async c => {
    const { db, tenantId, auth } = withAuthAndDb(c)
    return c.json(
      await promoteCandidatesAs(
        { db, units: unitsOf(c), tenantId, auth },
        c.req.param('id'),
        c.req.valid('query').q
      )
    )
  }
)

knowledgeRouter.get('/entities/:type/:id', validate('param', entityCardParamSchema), async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  const { type, id } = c.req.valid('param')
  return c.json(await entityCardAs({ db, units: unitsOf(c), tenantId, auth }, type, id))
})

knowledgeRouter.get(
  '/entities/:type/:id/connections',
  validate('param', entityCardParamSchema),
  async c => {
    const { db, tenantId, auth } = withAuthAndDb(c)
    const { type, id } = c.req.valid('param')
    return c.json(await entityConnectionsAs({ db, units: unitsOf(c), tenantId, auth }, type, id))
  }
)

knowledgeRouter.post('/entities/:id/merge', validate('json', mergeEntityRequestSchema), async c => {
  const { db, tenantId, auth, defer, realtime } = withAuthAndDb(c)
  const deps = { db, units: unitsOf(c), tenantId, auth, defer, realtime }
  return c.json(await mergeEntityAs(deps, c.req.param('id'), c.req.valid('json').into))
})

knowledgeRouter.post(
  '/entities/:id/promote',
  validate('json', promoteEntityRequestSchema),
  async c => {
    const { db, tenantId, auth, defer, realtime } = withAuthAndDb(c)
    const deps = { db, units: unitsOf(c), tenantId, auth, defer, realtime }
    return c.json(await promoteEntityAs(deps, c.req.param('id'), c.req.valid('json').id))
  }
)

knowledgeRouter.post('/entities/:id/keep-separate', async c => {
  const { db, tenantId, auth, defer, realtime } = withAuthAndDb(c)
  return c.json(
    await keepEntitySeparateAs(
      { db, units: unitsOf(c), tenantId, auth, defer, realtime },
      c.req.param('id')
    )
  )
})
