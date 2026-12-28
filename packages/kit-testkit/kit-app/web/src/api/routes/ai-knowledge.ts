// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/ai-knowledge.ts`. Do not edit: it is written from the kit's own file.
/**
 * `/api/ai/knowledge`: Settings → Knowledge. `GET /` reads whether facts are on, what they are
 * collected about and what they cost; `PUT /facts` is the organisation's own switch, and
 * `POST /facts/read` reads the documents already stored, with `again` those read before too. Thin:
 * `@rocketflare/kit-ai/knowledge/settings` asserts `manage AiConfig` and who may decide.
 */
import {
  knowledgeSettingsAs,
  readStoredDocumentsAs,
  updateKnowledgeFactsAs,
} from '@rocketflare/kit-ai/knowledge/settings'
import {
  readStoredDocumentsRequestSchema,
  updateKnowledgeFactsRequestSchema,
} from '@rocketflare/kit-contracts/ai/knowledge-settings'
import { hostOf } from '@rocketflare/kit-core/http/middleware/host'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate } from '@rocketflare/kit-core/http/validate'

export const aiKnowledgeRouter = createRouter()

aiKnowledgeRouter.get('/', async c => {
  const { db, cfg, tenantId, auth } = withAuthAndDb(c)
  return c.json(
    await knowledgeSettingsAs({ db, cfg, platform: platformOf(c), host: hostOf(c), tenantId, auth })
  )
})

aiKnowledgeRouter.post(
  '/facts/read',
  validate('json', readStoredDocumentsRequestSchema),
  async c => {
    const { db, cfg, tenantId, auth, defer } = withAuthAndDb(c)
    const platform = platformOf(c)
    const scope = { db, cfg, host: hostOf(c), tenantId, auth, defer, platform, jobs: platform.jobs }
    return c.json(await readStoredDocumentsAs(scope, c.req.valid('json').again), 202)
  }
)

aiKnowledgeRouter.put('/facts', validate('json', updateKnowledgeFactsRequestSchema), async c => {
  const { db, cfg, tenantId, auth, defer, realtime } = withAuthAndDb(c)
  return c.json(
    await updateKnowledgeFactsAs(
      { db, cfg, platform: platformOf(c), host: hostOf(c), tenantId, auth, defer, realtime },
      c.req.valid('json').enabled
    )
  )
})
