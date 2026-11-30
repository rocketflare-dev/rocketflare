/**
 * HR's policy collection follows the unit, not `scope.bypass`: a document in `example-hr`'s
 * collection (`documents.domain`) is read only by someone who may OPEN the unit — its access mode
 * and grants, and nobody while it is off. Pinned on every path that hands a document to a person or
 * a model: the documents list, `GET /:id`, search, the agent tools (`search_knowledge`,
 * `list_documents`, `get_document`) and chat's own `search_knowledge` call.
 *
 * Readers, with HR restricted to its groups: the owner (admin-level, always admitted), a member
 * in a group granted `member` of HR, and a member of a group granted in ANOTHER unit only.
 */
import { EXAMPLE_HR_FLAG, EXAMPLE_HR_ID } from '@rocketflare/shared/example-hr/index'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { toolsFor } from '@/api/services/agents/tools'
import { AiNotConfiguredError } from '@/api/services/ai/errors'
import { ingestText } from '@/api/services/ai/ingest'
import { overrideResolveChatForTests } from '@/api/services/ai/resolve'
import { runRequester } from '@/api/services/member-ability'
import { loadConfig } from '@/config'
import {
  documents,
  domainGrants,
  domainSettings,
  featureFlags,
  groupMembers,
  groups,
  groupTypes,
  tenantFeatureOverrides,
} from '@/db/schema'
import { aguiFrames, FakeChatClient } from '../../helpers/ai'
import {
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '../../helpers/auth'
import { setupTestDatabase } from '../../helpers/db'
import { json, request } from '../../helpers/request'
import { createTestEnv, stubs, type TestEnv } from '../../mocks/bindings'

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

async function org() {
  const tenantId = (await createTestTenant(db)).id
  await db.insert(featureFlags).values({ key: EXAMPLE_HR_FLAG, state: 'off' }).onConflictDoNothing()
  await db
    .insert(tenantFeatureOverrides)
    .values({ tenantId, flagKey: EXAMPLE_HR_FLAG, enabled: true })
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
  const hr = await person('member', EXAMPLE_HR_ID)
  const outsider = await person('member', 'example-sales')
  await db.insert(domainSettings).values({ tenantId, domain: EXAMPLE_HR_ID, access: 'groups' })

  const res = await request(
    '/api/example-hr/policies',
    { method: 'POST', headers: owner.cookie },
    { env, json: { title: 'Annual leave', text: 'Annual leave is 25 days a year.' } }
  )
  expect(res.status).toBe(201)
  const { documentId: hrDocId } = await json<{ documentId: string }>(res)
  // A core document beside it, which everyone reads: proof the paths below do return rows.
  const core = await ingestText(db, cfg, env, {
    tenantId,
    userId: owner.userId,
    title: 'Leave the office tidy',
    text: 'Please leave the office tidy.',
  })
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
  const requester = await runRequester(db, cfg, o.tenantId, who.userId)
  const tools = await toolsFor('agents', {
    db,
    cfg,
    env,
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
    expect(row?.domain).toBe(EXAMPLE_HR_ID)
  })

  it('hides an HR document from a member HR is closed to: list, get, search, agent tools', async () => {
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

  it('shows it to a member granted in HR and to the owner', async () => {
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

  it('hides it from everyone, the owner included, while HR is turned off', async () => {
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
    const { ingestDocument } = await import('@/plugins/api')
    await expect(
      ingestDocument({ db, config: cfg, env, logger: console } as never, {
        tenantId: o.tenantId,
        userId: null,
        source: 'example-sales:notes',
        domain: EXAMPLE_HR_ID,
        title: 'x',
        text: 'x',
      })
    ).rejects.toMatchObject({ code: 'invalid_domain' })
  })
})
