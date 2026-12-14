/**
 * A document in a unit's knowledge collection adds no names to a shared knowledge entity. Its
 * readers are those who may open the unit, so, like a group-restricted document, it is not
 * tenant-wide: the mention still links to the entity by every name it has, but the names it read
 * never become aliases, which every reader of the entity sees on its card and `lookup_facts`
 * matches. A core, tenant-wide document still adds them.
 */

import { loadConfig } from '@kit-app/config'
import { domainSettings } from '@kit-app/db/schema'
import type { AnyServerPlugin } from '@kit-app/plugins/server'
import { contracts } from '@kit-app/shared/contracts'
import { setTenantOverride } from '@rocketflare/kit-core/features/internal/features'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { FakeChatClient } from '@rocketflare/kit-testkit/fixtures/ai'
import {
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { useKnowledgeEntityTypes } from '@rocketflare/kit-testkit/fixtures/knowledge-facts'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { ingestText } from '../../../src/knowledge/documents/ingest'
import { extractDocumentFacts } from '../../../src/knowledge/facts/internal/extract'
import { lookupFacts } from '../../../src/knowledge/facts/internal/lookup'
import type { EntityTypeRegistration } from '../../../src/knowledge/facts/types'
import { AiNotConfiguredError } from '../../../src/models/internal/errors'
import {
  overrideResolveChatForTests,
  overrideResolveDecisionsForTests,
} from '../../../src/models/internal/resolve'
import { knowledgeEntities } from '../../../src/schema'

const UNIT = 'collection-names-fixture'
const UNIT_NAME = 'Project Falcon target'
const CORE_NAME = 'HVD'

const state: { client: FakeChatClient | null } = { client: null }
overrideResolveChatForTests(async () => {
  if (!state.client) throw new AiNotConfiguredError('chat')
  return {
    client: state.client,
    provider: 'anthropic',
    model: 'claude-haiku-5-5',
    source: 'tenant',
    billedToPlatform: false,
    maxOutputTokens: 4096,
  }
})
overrideResolveDecisionsForTests(async () => {
  throw new AiNotConfiguredError('chat')
})

const customer: EntityTypeRegistration = {
  type: 'crm.customer',
  label: 'Customer',
  facts: z.object({
    visit_day: z.string().describe('Day of the routine visit'),
    primary_contact: z.string().describe('Main contact person'),
  }),
}

// A unit whose own code ingests into its collection.
withServerPlugins([{ shared: { id: UNIT, label: UNIT } }] as unknown as AnyServerPlugin[])
beforeEach(() => useKnowledgeEntityTypes([customer]))

const db = setupTestDatabase()
const env = createTestEnv()
const cfg = loadConfig(env)

function model(facts: Record<string, unknown>[]) {
  state.client = new FakeChatClient([{ toolUses: [{ name: 'submit_facts', input: { facts } }] }])
}

async function org() {
  const tenantId = (await createTestTenant(db)).id
  const owner = await createTestUser(db)
  await linkUserToTenant(db, owner.id, tenantId, 'owner')
  const member = await createTestUser(db)
  await linkUserToTenant(db, member.id, tenantId, 'member')
  await setTenantOverride(db, contracts, 'knowledge-facts', tenantId, true, owner.id)
  await db.insert(domainSettings).values({ tenantId, domain: UNIT, access: 'groups' })
  const cookie = sessionCookieHeader(await createTestSession(db, member.id, tenantId))
  const ingest = async (title: string, text: string, domain?: string) =>
    (
      await ingestText(
        db,
        cfg,
        testPlatform(env),
        {
          tenantId,
          userId: owner.id,
          title,
          text,
          ...(domain ? { domain, source: `${domain}:notes` } : {}),
        },
        { units: testHost.units, contracts: testHost.contracts, jobs: testPlatform(env).jobs }
      )
    ).document.id
  const extract = (documentId: string) =>
    extractDocumentFacts(
      db,
      cfg,
      testPlatform(env),
      testHost,
      { tenantId, documentId },
      { jobs: testPlatform(env).jobs }
    )
  const entity = async () => {
    const rows = await db
      .select()
      .from(knowledgeEntities)
      .where(eq(knowledgeEntities.tenantId, tenantId))
    expect(rows).toHaveLength(1)
    return rows[0] as (typeof rows)[number]
  }
  return { tenantId, memberId: member.id, cookie, ingest, extract, entity }
}

describe('names read from a document in a unit’s collection', () => {
  it('link the mention but never become aliases of the shared entity', async () => {
    const o = await org()
    // A core, tenant-wide document: every member reads it and its entity.
    model([
      {
        entityType: 'crm.customer',
        entityName: 'Harbour View Dental',
        aliases: [CORE_NAME],
        key: 'visit_day',
        value: 'Tuesday',
        quote: 'routine visits take place on Tuesdays.',
        confidence: 0.95,
      },
    ])
    await o.extract(
      await o.ingest('Visits', 'Harbour View Dental (HVD): routine visits take place on Tuesdays.')
    )
    expect((await o.entity()).aliases).toEqual([CORE_NAME])

    // The same entity named in the restricted unit's collection (tenant visibility, its default).
    const closed = await o.ingest(
      'Deal room',
      `Harbour View Dental, internally ${UNIT_NAME}: primary contact is Dana Reyes.`,
      UNIT
    )
    const door = await request(`/api/ai/documents/${closed}`, { headers: o.cookie }, { env })
    expect(door.status).toBe(404)
    model([
      {
        entityType: 'crm.customer',
        entityName: 'Harbour View Dental',
        aliases: [UNIT_NAME],
        key: 'primary_contact',
        value: 'Dana Reyes',
        quote: 'primary contact is Dana Reyes.',
        confidence: 0.95,
      },
    ])
    const report = await o.extract(closed)
    expect(report.factIds).toHaveLength(1)

    const entity = await o.entity()
    expect(entity.aliases).toEqual([CORE_NAME])
    const card = await request(
      `/api/knowledge/entities/crm.customer/${entity.id}`,
      { headers: o.cookie },
      { env }
    )
    expect(card.status).toBe(200)
    expect(JSON.stringify(await json(card))).not.toContain(UNIT_NAME)
    const scope = { tenantId: o.tenantId, userId: o.memberId, groupIds: [], bypass: false }
    const found = await lookupFacts(
      db,
      testHost.units,
      { ...scope, domains: [] },
      {
        entity: UNIT_NAME,
      }
    )
    expect(found.entities).toEqual([])
  })
})
