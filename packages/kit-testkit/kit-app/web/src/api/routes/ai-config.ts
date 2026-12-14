// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/ai-config.ts`. Do not edit: it is written from the kit's own file.
/**
 * `/api/ai/config`: a tenant's AI providers. Thin: each handler validates, calls ONE service in
 * `services/ai/configs.ts` with the caller's `auth` (its CASL `ability` included) and answers. It
 * guards nothing itself: `read AiConfig` (every member) for the list, catalog and readiness, and
 * `manage AiConfig` (admin+) for the test, a save and a delete are asserted by those services,
 * first thing — as are the rules that matter here: a credential never comes back out
 * (`hasCredential` only), a stored key survives a re-save only for the same provider and endpoint,
 * and the scope's default swaps inside one transaction. `POST /test` spends money at a provider
 * on demand, so its service rate-limits it per IP (`testAiConfigAs`, handed the platform's limiter
 * and the client address). `GET /readiness` is what the Home checklist and Settings read;
 * `GET /readiness/chat` (`create Conversation`) is the chat page's, the chat scope's `ready` alone.
 */

import {
  aiProviderCatalog,
  aiReadinessFor,
  chatReadinessFor,
  deleteAiConfig,
  listAiConfigs,
  saveAiConfig,
  testAiConfigAs,
} from '@rocketflare/kit-ai/models/configs'
import {
  testAiConfigRequestSchema,
  upsertAiConfigRequestSchema,
} from '@rocketflare/kit-contracts/ai/config'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { clientIp } from '@rocketflare/kit-core/http/middleware/rate-limit'
import { unitsOf } from '@rocketflare/kit-core/http/middleware/units'
import { withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate } from '@rocketflare/kit-core/http/validate'

export const aiConfigRouter = createRouter()

// ---- GET /api/ai/config ------------------------------------------------------------------------

aiConfigRouter.get('/', async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  const { items } = await listAiConfigs({ db, tenantId, auth })
  return c.json({ items })
})

/** Static catalog for the settings form (what each provider needs, presets, suggested models). */
aiConfigRouter.get('/providers', async c => {
  const { auth, cfg } = withAuthAndDb(c)
  return c.json(aiProviderCatalog(auth, cfg))
})

aiConfigRouter.get('/readiness', async c => {
  const { db, tenantId, cfg, auth } = withAuthAndDb(c)
  return c.json(await aiReadinessFor({ db, cfg, platform: platformOf(c), tenantId, auth }))
})

aiConfigRouter.get('/readiness/chat', async c => {
  const { db, tenantId, cfg, auth } = withAuthAndDb(c)
  return c.json(await chatReadinessFor({ db, cfg, platform: platformOf(c), tenantId, auth }))
})

// ---- POST /api/ai/config/test --------------------------------------------------------------------

aiConfigRouter.post('/test', validate('json', testAiConfigRequestSchema), async c => {
  const { db, tenantId, cfg, auth } = withAuthAndDb(c)
  return c.json(
    await testAiConfigAs(
      {
        db,
        cfg,
        platform: platformOf(c),
        tenantId,
        auth,
        rateLimiter: platformOf(c).rateLimiter,
        clientIp: clientIp({ get: name => c.req.header(name) }),
      },
      c.req.valid('json')
    )
  )
})

// ---- POST /api/ai/config (upsert) -----------------------------------------------------------------

aiConfigRouter.post('/', validate('json', upsertAiConfigRequestSchema), async c => {
  const { db, tenantId, cfg, auth, defer, logger } = withAuthAndDb(c)
  const { config, created } = await saveAiConfig(
    {
      db,
      cfg,
      platform: platformOf(c),
      tenantId,
      auth,
      defer,
      units: unitsOf(c),
      logger,
      jobs: platformOf(c).jobs,
    },
    c.req.valid('json')
  )
  return c.json(config, created ? 201 : 200)
})

// ---- DELETE /api/ai/config/:id --------------------------------------------------------------------

aiConfigRouter.delete('/:id', async c => {
  const { db, tenantId, cfg, auth, defer, logger } = withAuthAndDb(c)
  await deleteAiConfig(
    {
      db,
      cfg,
      platform: platformOf(c),
      tenantId,
      auth,
      defer,
      units: unitsOf(c),
      logger,
      jobs: platformOf(c).jobs,
    },
    c.req.param('id')
  )
  return c.body(null, 204)
})
