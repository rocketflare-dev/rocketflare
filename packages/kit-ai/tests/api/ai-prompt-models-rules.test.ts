/**
 * The prompt-override and model-assignment rules, tested at the SERVICE layer
 * (`services/ai/prompt-admin.ts`, `services/ai/agent-models.ts`), independently of the routes an
 * app may rewrite:
 *
 * - every entry point asserts its own CASL action FIRST — a refused caller gets the route's 403
 *   before the database is touched or the key is read (the handle here throws on any use);
 *
 * Each role's answer, the key and the tenant are asked over HTTP: `ai-routes-guards.test.ts`,
 * `ai-prompts.test.ts`, `agent-models.test.ts`.
 */

import { loadConfig } from '@kit-app/config'
import { kit } from '@kit-app/kit'
import type { Database } from '@rocketflare/kit-core/db/client'
import type { MembershipRole } from '@rocketflare/kit-core/org/internal/tables/tenant-users'
import { buildAbility, emptyAbility } from '@rocketflare/kit-core/permissions/internal/abilities'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  assignAgentModelAs,
  listAgentModelsAs,
  revertAgentModelAs,
} from '../../src/models/agent-models'
import {
  getPromptAs,
  listPromptsAs,
  overridePromptAs,
  revertPromptAs,
} from '../../src/prompts/prompt-admin'

const db = setupTestDatabase()
const env = createTestEnv()
const cfg = loadConfig(env)
const platform = testPlatform(env)

const untouchable = new Proxy({} as Database, {
  get(_, prop) {
    throw new Error(`database touched before the ability was asserted (${String(prop)})`)
  },
})

function actor(userId: string, role: MembershipRole) {
  return {
    user: { id: userId },
    isGlobalAdmin: false,
    tenantUser: { role },
    domainRoles: {},
    domains: ['core'],
    grantedDomains: [],
    ability: buildAbility({ role, isGlobalAdmin: false, features: [], domainRoles: {} }, kit.units),
  }
}
type Actor = ReturnType<typeof actor>
const powerless = (who: Actor): Actor => ({ ...who, ability: emptyAbility() })

const noDefer = () => {}

let tenantA: string
let adminA: Actor

beforeAll(async () => {
  tenantA = (await createTestTenant(db)).id
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenantA, 'admin')
  adminA = actor(user.id, 'admin')
})

describe('every entry point asserts its action before it reads', () => {
  const scope = (who: Actor) => ({
    db: untouchable,
    units: testHost.units,
    tenantId: tenantA,
    auth: powerless(who),
    defer: noDefer,
  })
  it.each([
    ['listPromptsAs', () => listPromptsAs(scope(adminA))],
    ['getPromptAs', () => getPromptAs(scope(adminA), 'no-such-prompt')],
    ['overridePromptAs', () => overridePromptAs(scope(adminA), 'no-such-prompt', { text: 'x' })],
    ['revertPromptAs', () => revertPromptAs(scope(adminA), 'no-such-prompt')],
    ['listAgentModelsAs', () => listAgentModelsAs({ ...scope(adminA), cfg, platform })],
    ['assignAgentModelAs', () => assignAgentModelAs(scope(adminA), 'no-such', { model: 'x' })],
    ['revertAgentModelAs', () => revertAgentModelAs(scope(adminA), 'no-such')],
  ])('%s → 403', async (_, call) => {
    await expect(call()).rejects.toMatchObject({ statusCode: 403, code: 'forbidden' })
  })
})
