/**
 * A unit's knowledge collection follows the unit, not `scope.bypass`: a document in a unit's
 * collection (`documents.domain`) is read only by someone who may OPEN the unit — its access mode
 * and grants, and nobody while it is off. A fixture plugin is the unit (`withServerPlugins`). Pinned on every path that hands a document to a person or
 * a model: the documents list, `GET /:id`, search, the agent tools (`search_knowledge`,
 * `list_documents`, `get_document`) and chat's own `search_knowledge` call.
 *
 * Readers, with the unit restricted to its groups: the owner (admin-level, always admitted), a
 * member in a group granted `member` of it, and a member of a group granted in ANOTHER unit only.
 */

import { loadConfig } from '@kit-app/config'
import { domainGrants, domainSettings, groupMembers, groups, groupTypes } from '@kit-app/db/schema'
import { PUBLIC_ACTOR } from '@rocketflare/kit-core/permissions/internal/actor'
import { runRequester } from '@rocketflare/kit-core/permissions/internal/member-ability'
import {
  createTestEnv,
  stubs,
  type TestEnv,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { ingestDocument } from '@rocketflare/kit-sdk/knowledge'
import { aguiFrames, FakeChatClient } from '@rocketflare/kit-testkit/fixtures/ai'
import {
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { ingestText } from '../../src/knowledge/documents/ingest'
import { toolsFor } from '../../src/knowledge/tools'
import { AiNotConfiguredError } from '../../src/models/internal/errors'
import { overrideResolveChatForTests } from '../../src/models/internal/resolve'
import { documents } from '../../src/schema'

const state: { client: FakeChatClient | null } = { client: null }
overrideResolveChatForTests(async () => {
  if (!state.client) throw new AiNotConfiguredError('chat')
  return {
    client: state.client,
    provider: 'anthropic_compatible',
    model: 'fake-model',
    source: 'tenant',
    billedToPlatform: false,
    maxOutputTokens: 2048,
  }
})

const db = setupTestDatabase()

const UNIT = 'kb-unit'
const OTHER = 'kb-other'
withServerPlugins([
  { shared: { id: UNIT, label: 'KB unit' } },
  { shared: { id: OTHER, label: 'KB other' } },
] as never)

/** Texts mentioning "leave" embed to one axis, anything else far away. */
function embeddingEnv(): TestEnv {
  const env = createTestEnv()
  const ai = stubs(env).ai
  if (ai) {
    ai.respond = (_model, inputs) => {
      const texts = Array.isArray(inputs.text) ? (inputs.text as string[]) : [String(inputs.text)]
      return {
        shape: [texts.length, 1024],
        data: texts.map(text => {
          const v = new Array<number>(1024).fill(0)
          v[text.toLowerCase().includes('leave') ? 0 : 900] = 1
          return v
        }),
      }
    }
  }
  return env
}

const env = embeddingEnv()
const cfg = loadConfig(env)
const pluginCtx = {
  db,
  config: cfg,
  env,
  logger: console,
  platform: testPlatform(env),
  contracts: testHost.contracts,
  actor: PUBLIC_ACTOR,
  // Read at call time: a test's fixture plugins are spliced into the app's list.
  get units() {
    return testHost.units
  },
} as never

async function org() {
  const tenantId = (await createTestTenant(db)).id
  const [type] = await db.insert(groupTypes).values({ tenantId, name: 'Department' }).returning()
  const person = async (role: 'owner' | 'member', grantIn?: string) => {
    const user = await createTestUser(db)
    await linkUserToTenant(db, user.id, tenantId, role)
    if (grantIn) {
      const [group] = await db
        .insert(groups)
        .values({ tenantId, groupTypeId: type?.id ?? '', name: `${grantIn} ${user.id}` })
        .returning()
      await db.insert(groupMembers).values({ tenantId, groupId: group?.id ?? '', userId: user.id })
      await db
        .insert(domainGrants)
        .values({ tenantId, domain: grantIn, groupId: group?.id ?? '', role: 'member' })
    }
    return {
      userId: user.id,
      cookie: sessionCookieHeader(await createTestSession(db, user.id, tenantId)),
    }
  }
  const owner = await person('owner')
  const hr = await person('member', UNIT)
  const outsider = await person('member', OTHER)
  await db.insert(domainSettings).values({ tenantId, domain: UNIT, access: 'groups' })

  const { documentId: hrDocId } = await ingestDocument(pluginCtx, {
    tenantId,
    userId: owner.userId,
    source: `${UNIT}:policies`,
    externalId: 'annual-leave',
    domain: UNIT,
    title: 'Annual leave',
    text: 'Annual leave is 25 days a year.',
  })
  // A core document beside it, which everyone reads: proof the paths below do return rows.
  const core = await ingestText(
    db,
    cfg,
    testPlatform(env),
    {
      tenantId,
      userId: owner.userId,
      title: 'Leave the office tidy',
      text: 'Please leave the office tidy.',
    },
    { units: testHost.units, contracts: testHost.contracts }
  )
  return { tenantId, owner, hr, outsider, hrDocId, coreDocId: core.document.id }
}

type Org = Awaited<ReturnType<typeof org>>
type Who = Org['owner']

async function listed(who: Who): Promise<string> {
  const res = await request('/api/ai/documents', { headers: who.cookie }, { env })
  expect(res.status).toBe(200)
  return JSON.stringify(await json(res))
}

async function searched(who: Who): Promise<string> {
  const res = await request(
    '/api/ai/documents/search',
    { method: 'POST', headers: who.cookie },
    { env, json: { query: 'leave' } }
  )
  expect(res.status).toBe(200)
  return JSON.stringify(await json(res))
}

async function agentTools(o: Org, who: Who) {
  const requester = await runRequester(db, cfg, testHost, o.tenantId, who.userId)
  const tools = await toolsFor('agents', {
    actor: PUBLIC_ACTOR,
    units: testHost.units,
    contracts: testHost.contracts,
    db,
    cfg,
    env,
    platform: testPlatform(env),
    scope: requester.scope,
    can: requester.can,
    ...(requester.requester && { requester: requester.requester }),
  })
  const call = async (name: string, input: unknown) => {
    const tool = tools.find(t => t.name === name)
    if (!tool?.handler) throw new Error(`no ${name}`)
    return tool.handler(input as never)
  }
  return {
    search: await call('search_knowledge', { query: 'leave' }),
    list: await call('list_documents', {}),
    get: await call('get_document', { documentId: o.hrDocId }),
  }
}

describe("a unit's knowledge collection", () => {
  it('stamps the unit on the document', async () => {
    const o = await org()
    const [row] = await db.select().from(documents).where(eq(documents.id, o.hrDocId))
    expect(row?.domain).toBe(UNIT)
  })

  it('hides a unit document from a member the unit is closed to: list, get, search, agent tools', async () => {
    const o = await org()
    expect(await listed(o.outsider)).not.toContain(o.hrDocId)
    expect(await listed(o.outsider)).toContain(o.coreDocId)
    const get = await request(
      `/api/ai/documents/${o.hrDocId}`,
      { headers: o.outsider.cookie },
      { env }
    )
    expect(get.status).toBe(404)
    expect(await searched(o.outsider)).not.toContain(o.hrDocId)
    expect(await searched(o.outsider)).toContain(o.coreDocId)

    const tools = await agentTools(o, o.outsider)
    expect(tools.search).not.toContain(o.hrDocId)
    expect(tools.search).toContain(o.coreDocId)
    expect(tools.list).not.toContain(o.hrDocId)
    expect(tools.get).not.toContain('25 days')
  })

  it('shows it to a member granted in the unit and to the owner', async () => {
    const o = await org()
    for (const who of [o.hr, o.owner]) {
      expect(await listed(who)).toContain(o.hrDocId)
      expect(await searched(who)).toContain(o.hrDocId)
      const tools = await agentTools(o, who)
      expect(tools.search).toContain(o.hrDocId)
      expect(tools.list).toContain(o.hrDocId)
      expect(tools.get).toContain('25 days')
    }
  })

  it('hides it from everyone, the owner included, while the unit is turned off', async () => {
    const o = await org()
    await db
      .update(domainSettings)
      .set({ enabled: false })
      .where(eq(domainSettings.tenantId, o.tenantId))
    for (const who of [o.hr, o.owner]) {
      expect(await listed(who)).not.toContain(o.hrDocId)
      expect(await searched(who)).not.toContain(o.hrDocId)
      expect((await agentTools(o, who)).search).not.toContain(o.hrDocId)
    }
  })

  it("keeps chat's search_knowledge to what the person may open", async () => {
    const o = await org()
    const results: Record<string, string> = {}
    for (const [name, who] of [
      ['outsider', o.outsider],
      ['hr', o.hr],
    ] as const) {
      state.client = new FakeChatClient(
        [
          { toolUses: [{ id: 'c1', name: 'search_knowledge', input: { query: 'leave' } }] },
          { text: 'Done.', usage: { inputTokens: 1, outputTokens: 1 } },
        ],
        'anthropic_compatible'
      )
      const conv = await request(
        '/api/chat/conversations',
        { method: 'POST', headers: who.cookie },
        { env }
      )
      const { id } = await json<{ id: string }>(conv)
      const frames = await aguiFrames(
        await request(
          `/api/chat/conversations/${id}/messages`,
          { method: 'POST', headers: who.cookie },
          { env, json: { content: 'What is the leave policy?' } }
        )
      )
      const result = frames.find(f => f.type === 'TOOL_CALL_RESULT')
      results[name] = result?.type === 'TOOL_CALL_RESULT' ? String(result.content) : ''
    }
    expect(results.outsider).toContain(o.coreDocId)
    expect(results.outsider).not.toContain(o.hrDocId)
    expect(results.hr).toContain(o.hrDocId)
  })

  it('refuses a unit collection the source is not namespaced with', async () => {
    const o = await org()
    await expect(
      ingestDocument(pluginCtx, {
        tenantId: o.tenantId,
        userId: null,
        source: `${OTHER}:notes`,
        domain: UNIT,
        title: 'x',
        text: 'x',
      })
    ).rejects.toMatchObject({ code: 'invalid_domain' })
  })
})
