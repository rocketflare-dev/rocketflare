/**
 * The AI-config rules, tested at the SERVICE layer (`services/ai/configs.ts`), independently of
 * `routes/ai-config.ts`, which an app may rewrite:
 *
 * - every entry point asserts its own CASL action: `read AiConfig` for the list, catalog and
 *   readiness (every member), `manage AiConfig` for the test, a save and a delete (admin+) — a
 *   powerless ability is refused with the route's 403 before anything is read;
 *
 * The credential, the default, the tenant and each role's answer are asked over HTTP:
 * `ai-config.test.ts`.
 */

import { loadConfig } from '@kit-app/config'
import { kit } from '@kit-app/kit'
import {
  type UpsertAiConfigRequest,
  upsertAiConfigRequestSchema,
} from '@rocketflare/kit-contracts/ai/config'
import type { MembershipRole } from '@rocketflare/kit-core/org/internal/tables/tenant-users'
import { buildAbility, emptyAbility } from '@rocketflare/kit-core/permissions/internal/abilities'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  type AiConfigScope,
  aiProviderCatalog,
  aiReadinessFor,
  deleteAiConfig,
  listAiConfigs,
  saveAiConfig,
  testAiConfigAs,
} from '../../src/models/configs'

const db = setupTestDatabase()
const env = createTestEnv()
const cfg = loadConfig(env)
const noDefer = () => {}
const quietLogger = { warn: () => {} }

type Actor = AiConfigScope['auth']

function actor(userId: string, role: MembershipRole): Actor {
  return {
    user: { id: userId },
    ability: buildAbility({ role, isGlobalAdmin: false, features: [], domainRoles: {} }, kit.units),
  }
}

const powerless = (who: Actor): Actor => ({ ...who, ability: emptyAbility() })

const anthropic = (label: string, extra: Partial<UpsertAiConfigRequest> = {}) =>
  upsertAiConfigRequestSchema.parse({
    label,
    provider: 'anthropic',
    model: 'claude-sonnet-4-5',
    apiKey: `sk-ant-${label.toLowerCase()}-0123456789abcdef`,
    ...extra,
  })

let tenantA: string
let adminA: Actor

const deps = (tenantId: string, auth: Actor) => ({
  db,
  cfg,
  platform: testPlatform(env),
  tenantId,
  auth,
  defer: noDefer,
  units: kit.units,
  logger: quietLogger,
  jobs: testPlatform(env).jobs,
  rateLimiter: null,
  clientIp: '203.0.113.1',
})

beforeAll(async () => {
  tenantA = (await createTestTenant(db)).id
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenantA, 'admin')
  adminA = actor(user.id, 'admin')
})

describe('the CASL action, per entry point', () => {
  const calls: Array<[string, (auth: Actor) => Promise<unknown>]> = [
    ['listAiConfigs', auth => listAiConfigs({ db, tenantId: tenantA, auth })],
    ['aiProviderCatalog', async auth => aiProviderCatalog(auth, cfg)],
    ['aiReadinessFor', auth => aiReadinessFor(deps(tenantA, auth))],
    [
      'testAiConfigAs',
      auth => testAiConfigAs(deps(tenantA, auth), { configId: crypto.randomUUID() }),
    ],
    ['saveAiConfig', auth => saveAiConfig(deps(tenantA, auth), anthropic('Refused'))],
    ['deleteAiConfig', auth => deleteAiConfig(deps(tenantA, auth), 'not-a-uuid')],
  ]
  for (const [name, call] of calls) {
    it(`${name}: 403 for an ability that grants nothing, before anything else`, async () => {
      await expect(call(powerless(adminA))).rejects.toMatchObject({
        statusCode: 403,
        code: 'forbidden',
      })
    })
  }
})
