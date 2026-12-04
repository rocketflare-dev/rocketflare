/**
 * The prompt-override and model-assignment rules, tested at the SERVICE layer
 * (`services/ai/prompt-admin.ts`, `services/ai/agent-models.ts`), independently of the routes an
 * app may rewrite:
 *
 * - every entry point asserts its own CASL action FIRST — a refused caller gets the route's 403
 *   before the database is touched or the key is read (the handle here throws on any use);
 * - who passes: `read Prompt` / `read AiConfig` (every member) to read, `manage Prompt` / `manage
 *   AiConfig` (admin-level) to write;
 * - then the key: an unknown one is 404 `prompt_not_found`, and a core prompt refuses `groups`;
 * - the tenant is the auth context's: an override, a pinned config and a revert stay inside it;
 * - each write records its activity row through the caller's `defer`, never inline.
 */

import {
  assignAgentModelAs,
  listAgentModelsAs,
  revertAgentModelAs,
} from '@rocketflare/kit-ai/models/agent-models'
import {
  getPromptAs,
  listPromptsAs,
  overridePromptAs,
  revertPromptAs,
} from '@rocketflare/kit-ai/prompts/prompt-admin'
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
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import { and, eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadConfig } from '@/config'
import { activityEvents, agentModels, aiConfigs } from '@/db/schema'
import { kit } from '@/kit'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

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

function collectingDefer() {
  const work: Array<() => Promise<unknown>> = []
  return {
    defer: (fn: () => Promise<unknown>) => {
      work.push(fn)
    },
    pending: () => work.length,
    flush: async () => {
      for (const fn of work.splice(0)) await fn()
    },
  }
}
const noDefer = () => {}

let tenantA: string
let tenantB: string
let adminA: Actor
let memberA: Actor
let adminB: Actor
let configB: string

async function person(tenantId: string, role: MembershipRole): Promise<Actor> {
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenantId, role)
  return actor(user.id, role)
}

beforeAll(async () => {
  tenantA = (await createTestTenant(db)).id
  tenantB = (await createTestTenant(db)).id
  adminA = await person(tenantA, 'admin')
  memberA = await person(tenantA, 'member')
  adminB = await person(tenantB, 'admin')
  const [row] = await db
    .insert(aiConfigs)
    .values({
      tenantId: tenantB,
      scope: 'chat',
      provider: 'openai_compatible',
      label: 'B',
      baseUrl: 'http://127.0.0.1:1/v1',
      model: 'm',
      isDefault: true,
    })
    .returning()
  configB = row?.id ?? ''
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

describe('who passes, and in which order', () => {
  it('refuses a member every write, before the key or the database', async () => {
    const deps = {
      db: untouchable,
      units: testHost.units,
      tenantId: tenantA,
      auth: memberA,
      defer: noDefer,
    }
    for (const call of [
      () => overridePromptAs(deps, 'chat', { text: 'x' }),
      () => revertPromptAs(deps, 'chat'),
      () => assignAgentModelAs(deps, 'chat', { model: 'x' }),
      () => revertAgentModelAs(deps, 'chat'),
    ]) {
      await expect(call()).rejects.toMatchObject({ statusCode: 403 })
    }
  })

  it('lets a member read the prompts and the assignments', async () => {
    const deps = { db, units: testHost.units, tenantId: tenantA, auth: memberA }
    expect((await listPromptsAs(deps)).items.map(p => p.definition.key)).toContain('chat')
    expect((await getPromptAs(deps, 'chat')).definition.key).toBe('chat')
    const models = await listAgentModelsAs({ ...deps, cfg, platform })
    expect(models.items.map(m => m.promptKey)).toContain('chat')
  })

  it('answers an unknown key with the 404 after the ability, before the database', async () => {
    const deps = {
      db: untouchable,
      units: testHost.units,
      tenantId: tenantA,
      auth: adminA,
      defer: noDefer,
    }
    for (const call of [
      () => getPromptAs(deps, 'no-such-prompt'),
      () => overridePromptAs(deps, 'no-such-prompt', { text: 'x' }),
      () => revertPromptAs(deps, 'no-such-prompt'),
      () => assignAgentModelAs(deps, 'no-such-prompt', { model: 'x' }),
      () => revertAgentModelAs(deps, 'no-such-prompt'),
      () => getPromptAs(deps, undefined),
    ]) {
      await expect(call()).rejects.toMatchObject({ statusCode: 404, code: 'prompt_not_found' })
    }
    await expect(
      overridePromptAs(deps, 'chat', { text: 'x', visibility: 'groups' })
    ).rejects.toMatchObject({ statusCode: 400, code: 'invalid_visibility' })
  })
})

describe('the tenant is the auth context', () => {
  it("keeps an override inside its tenant, and records it through the caller's defer", async () => {
    const work = collectingDefer()
    const saved = await overridePromptAs(
      { units: testHost.units, db, tenantId: tenantA, auth: adminA, defer: work.defer },
      'chat',
      { text: 'Rules prompt.' }
    )
    expect(saved.isOverridden).toBe(true)
    expect(work.pending()).toBe(1)
    await work.flush()
    const [row] = await db
      .select()
      .from(activityEvents)
      .where(
        and(eq(activityEvents.tenantId, tenantA), eq(activityEvents.type, 'prompt.overridden'))
      )
    expect(row?.userId).toBe(adminA.user.id)

    const inB = await getPromptAs(
      { units: testHost.units, db, tenantId: tenantB, auth: adminB },
      'chat'
    )
    expect(inB.isOverridden).toBe(false)
    // Reverting in B leaves A's override.
    await revertPromptAs(
      { units: testHost.units, db, tenantId: tenantB, auth: adminB, defer: noDefer },
      'chat'
    )
    expect(
      (await getPromptAs({ units: testHost.units, db, tenantId: tenantA, auth: adminA }, 'chat'))
        .isOverridden
    ).toBe(true)
    await revertPromptAs(
      { units: testHost.units, db, tenantId: tenantA, auth: adminA, defer: work.defer },
      'chat'
    )
    expect(
      (await getPromptAs({ units: testHost.units, db, tenantId: tenantA, auth: adminA }, 'chat'))
        .isOverridden
    ).toBe(false)
    expect(work.pending()).toBe(1)
  })

  it("refuses another tenant's chat config, and reverts only in its own tenant", async () => {
    const inA = { db, units: testHost.units, tenantId: tenantA, auth: adminA, defer: noDefer }
    await expect(assignAgentModelAs(inA, 'chat', { aiConfigId: configB })).rejects.toMatchObject({
      statusCode: 404,
      code: 'ai_config_not_found',
    })
    const work = collectingDefer()
    const pinned = await assignAgentModelAs({ ...inA, defer: work.defer }, 'chat', {
      model: 'rules-model',
    })
    expect(pinned).toMatchObject({ promptKey: 'chat', model: 'rules-model' })
    expect(work.pending()).toBe(1)
    await revertAgentModelAs(
      { db, units: testHost.units, tenantId: tenantB, auth: adminB, defer: noDefer },
      'chat'
    )
    const still = await db
      .select()
      .from(agentModels)
      .where(and(eq(agentModels.tenantId, tenantA), eq(agentModels.promptKey, 'chat')))
    expect(still).toHaveLength(1)
    const listed = await listAgentModelsAs({
      db,
      units: testHost.units,
      tenantId: tenantA,
      auth: memberA,
      cfg,
      platform,
    })
    expect(listed.items.find(i => i.promptKey === 'chat')?.assignment?.model).toBe('rules-model')
    const inBList = await listAgentModelsAs({
      db,
      units: testHost.units,
      tenantId: tenantB,
      auth: adminB,
      cfg,
      platform,
    })
    expect(inBList.items.find(i => i.promptKey === 'chat')?.assignment).toBeNull()

    await revertAgentModelAs({ ...inA, defer: work.defer }, 'chat')
    expect(work.pending()).toBe(2)
    // Reverting nothing is a success that records nothing.
    await revertAgentModelAs({ ...inA, defer: work.defer }, 'chat')
    expect(work.pending()).toBe(2)
  })
})
