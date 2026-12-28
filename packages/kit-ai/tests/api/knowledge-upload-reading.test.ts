/**
 * A document added while facts are on is being read from the moment it is indexed: the claim the
 * index takes as it sends the reading (`knowledge/facts/internal/enqueue.ts`), what lets go of it,
 * and that nothing else reads the document meanwhile.
 */
import { loadConfig } from '@kit-app/config'
import { WORKERS_AI_FACTS_MODEL } from '@rocketflare/kit-contracts/ai/config'
import { listDocumentsRoute } from '@rocketflare/kit-contracts/routes/documents'
import { setTenantOverride } from '@rocketflare/kit-core/features/internal/features'
import {
  createTestEnv,
  stubs,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { FakeChatClient } from '@rocketflare/kit-testkit/fixtures/ai'
import {
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { ingestText } from '../../src/knowledge/documents/ingest'
import { enqueueKnowledgeExtraction } from '../../src/knowledge/facts/internal/enqueue'
import { extractDocumentFacts } from '../../src/knowledge/facts/internal/extract'
import { overrideKnowledgeEntityTypesForTests } from '../../src/knowledge/facts/internal/registry'
import type { EntityTypeRegistration } from '../../src/knowledge/facts/types'
import { AiNotConfiguredError } from '../../src/models/internal/errors'
import { overrideResolveChatForTests } from '../../src/models/internal/resolve'
import { documents } from '../../src/schema'

const customer: EntityTypeRegistration = {
  type: 'crm.customer',
  label: 'Customer',
  facts: z.object({ visit_day: z.string() }),
}
let types: EntityTypeRegistration[] = [customer]
overrideKnowledgeEntityTypesForTests(() => types)

const db = setupTestDatabase()
let env = createTestEnv()
/** Whether the provider answers, and how often it was asked. */
let provider = { up: true, asked: 0 }

beforeEach(() => {
  env = createTestEnv()
  types = [customer]
  provider = { up: true, asked: 0 }
  overrideResolveChatForTests(async () => {
    provider.asked += 1
    if (!provider.up) throw new Error('the provider is down')
    return {
      client: new FakeChatClient([{ toolUses: [{ name: 'submit_facts', input: { facts: [] } }] }]),
      provider: 'workers_ai',
      // What the test environment's `AI` binding resolves to.
      model: WORKERS_AI_FACTS_MODEL,
      source: 'platform',
      billedToPlatform: true,
      maxOutputTokens: 4096,
    }
  })
})

async function org(on = true) {
  const { user, tenant } = await createTestTenantWithUser(db, 'admin')
  await setTenantOverride(db, testHost.contracts, 'knowledge-facts', tenant.id, on, user.id)
  const headers = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
  return { tenantId: tenant.id, userId: user.id, headers }
}
type Org = Awaited<ReturnType<typeof org>>

const upload = async (o: Org, text: string, jobs = testPlatform(env).jobs) =>
  (
    await ingestText(
      db,
      loadConfig(env),
      testPlatform(env),
      {
        tenantId: o.tenantId,
        userId: o.userId,
        title: 'Visits',
        text,
        source: 'crm',
        externalId: 'item-1',
      },
      { units: testHost.units, contracts: testHost.contracts, jobs }
    )
  ).document
const sent = (type: string) =>
  stubs(env).queue.messages.filter(m => (m.body as { type: string }).type === type)
/** What the newest reading in the queue is to read. */
const newest = () => {
  const job = sent('knowledge.extract').at(-1)?.body
  if (!job) throw new Error('no reading was sent')
  return (job as { payload: { tenantId: string; documentId: string } }).payload
}
const read = (cfg = loadConfig(env)) =>
  extractDocumentFacts(db, cfg, testPlatform(env), testHost, newest(), {
    jobs: testPlatform(env).jobs,
  })
async function state(o: Org) {
  const res = await request('/api/ai/documents', { headers: o.headers }, { env })
  return listDocumentsRoute.response.parse(await json(res)).items[0]?.facts?.state
}
const readStored = (o: Org) =>
  request('/api/ai/knowledge/facts/read', { method: 'POST', headers: o.headers }, { env, json: {} })

describe('an upload is waiting until its reading ends', () => {
  it('waiting as soon as it is indexed, read when the job is done; a changed text again', async () => {
    const o = await org()
    await upload(o, 'Visits on Monday')
    expect(await state(o)).toBe('waiting')
    await read()
    expect(await state(o)).toBe('read')
    await upload(o, 'Visits on Friday')
    expect(await state(o)).toBe('waiting')
    await read()
    expect(await state(o)).toBe('read')
  })

  it('claims nothing where no reading is sent: facts off, no type, no queue', async () => {
    const claim = async (id: string) =>
      (await db.select().from(documents).where(eq(documents.id, id)))[0]?.factsQueuedAt
    expect(await claim((await upload(await org(false), 'Off')).id)).toBeNull()
    const noQueue = { host: testHost, cfg: loadConfig(env) }
    const o = await org()
    types = []
    const doc = await upload(o, 'No type')
    expect(await claim(doc.id)).toBeNull()
    types = [customer]
    const input = { tenantId: o.tenantId, documentId: doc.id, contentHash: doc.contentHash }
    expect(await enqueueKnowledgeExtraction(db, noQueue.cfg, null, noQueue.host, input)).toBe(false)
    expect(await claim(doc.id)).toBeNull()
  })

  it('a send that fails leaves it unread', async () => {
    const o = await org()
    const refused = async () => {
      throw new Error('the queue is down')
    }
    await upload(o, 'Visits on Monday', { send: refused, sendBatch: refused } as never)
    expect(await state(o)).toBe('unread')
  })

  it('a failed try keeps it waiting, and asking for unread documents then sends nothing', async () => {
    const o = await org()
    await upload(o, 'Visits on Monday')
    provider.up = false
    await expect(read()).rejects.toThrow('the provider is down')
    expect(await state(o)).toBe('waiting')
    await readStored(o)
    expect(sent('knowledge.backfill')).toHaveLength(0)
    provider.up = true
    await read()
    expect(await state(o)).toBe('read')
  })

  it('the daily limit keeps it waiting', async () => {
    const o = await org()
    await upload(o, 'Visits on Monday')
    const capped = { ...loadConfig(env), KNOWLEDGE_TENANT_DAILY_COST_USD: 0 }
    expect((await read(capped)).status).toBe('paused')
    expect(await state(o)).toBe('waiting')
  })

  it('a reading asked for again that ends without an answer says so, and keeps the facts', async () => {
    const o = await org()
    const { id } = await upload(o, 'Visits on Monday')
    await read()
    const again = () =>
      request(
        `/api/knowledge/documents/${id}/facts/read`,
        { method: 'POST', headers: o.headers },
        { env }
      )
    expect((await again()).status).toBe(202)
    expect(await state(o)).toBe('waiting')
    // The model went away between the request and the job. The text is the one read before, but it
    // was asked for again: the job must not take it as read.
    const bare = createTestEnv({ AI: undefined, ANTHROPIC_API_KEY: '' })
    overrideResolveChatForTests(async () => {
      throw new AiNotConfiguredError('chat')
    })
    const report = await extractDocumentFacts(
      db,
      loadConfig(bare),
      testPlatform(bare),
      testHost,
      newest(),
      { jobs: testPlatform(env).jobs }
    )
    expect(report).toMatchObject({ status: 'skipped', reason: 'no_chat_model' })
    expect(await state(o)).toBe('unfinished')
    // Nothing would read it now, and still it is not read.
    env = bare
    expect(await state(o)).toBe('unfinished')
  })

  it('a second message for the same text asks no model', async () => {
    const o = await org()
    await upload(o, 'Visits on Monday')
    await read()
    const { asked } = provider
    expect(await read()).toMatchObject({ status: 'skipped', reason: 'already_read' })
    expect(provider.asked).toBe(asked)
  })
})
