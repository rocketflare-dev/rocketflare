/**
 * A registered knowledge entity type's rows reach a reader only while the reader may open the unit
 * that registered it (the access mode and the kill switch, `AccessScope.domains`). With the unit
 * closed to them, the Promote picker, promoting, `lookup_facts`, the `search_knowledge` facts block
 * and the entity card neither search, resolve nor label the unit's table for them; with it open,
 * each does.
 *
 * The unit is a fixture registering `<unit>.team` over the kit's own `groups` table, so its rows
 * are real and tenant-scoped without a fixture table.
 */

import { domainSettings, groups, groupTypes } from '@kit-app/db/schema'
import type { AnyServerPlugin } from '@kit-app/plugins/server'
import { contracts } from '@kit-app/shared/contracts'
import { setTenantOverride } from '@rocketflare/kit-core/features/internal/features'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import {
  seedDocument,
  seedEntity,
  seedFact,
  useKnowledgeEntityTypes,
} from '@rocketflare/kit-testkit/fixtures/knowledge-facts'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { factsForQuery, lookupFacts } from '../../../src/knowledge/facts/internal/lookup'
import type { EntityTypeRegistration } from '../../../src/knowledge/facts/types'

const UNIT = 'entity-door-fixture'
const TYPE = `${UNIT}.team`
const HIDDEN = 'Quillfeather Roster'

const team: EntityTypeRegistration = {
  type: TYPE,
  label: 'Team',
  table: groups,
  labelColumn: groups.name,
  facts: z.object({ monthly_fee_gbp: z.number() }),
}

// The unit owns the type (`knowledgeEntityTypes`); the registry answers it for this file.
withServerPlugins([
  { shared: { id: UNIT, label: UNIT }, knowledgeEntityTypes: [team] },
] as unknown as AnyServerPlugin[])
beforeEach(() => useKnowledgeEntityTypes([team]))

const db = setupTestDatabase()
const env = createTestEnv()

async function org() {
  const tenantId = (await createTestTenant(db)).id
  const owner = await createTestUser(db)
  await linkUserToTenant(db, owner.id, tenantId, 'owner')
  const member = await createTestUser(db)
  await linkUserToTenant(db, member.id, tenantId, 'member')
  await setTenantOverride(db, contracts, 'knowledge-facts', tenantId, true, owner.id)
  const cookie = sessionCookieHeader(await createTestSession(db, member.id, tenantId))
  const [type] = await db.insert(groupTypes).values({ tenantId, name: 'Teams' }).returning()
  const [row] = await db
    .insert(groups)
    .values({ tenantId, groupTypeId: type?.id ?? '', name: HIDDEN })
    .returning()
  const rowId = row?.id ?? ''
  // A tenant-wide core document holds a fact about the row, and a staging entity of the type
  // the member reviews.
  const doc = await seedDocument(db, { tenantId, title: 'Contract' })
  await seedFact(db, {
    tenantId,
    entityKind: 'domain',
    entityType: TYPE,
    entityId: rowId,
    documentId: doc.id,
    value: 100,
  })
  const staging = await seedEntity(db, {
    tenantId,
    type: TYPE,
    name: 'Kitchen refit',
    reviewerUserId: member.id,
  })
  await seedFact(db, {
    tenantId,
    entityType: TYPE,
    entityId: staging.id,
    documentId: doc.id,
    value: 5,
    state: 'unconfirmed',
    reviewerUserId: member.id,
  })
  const restrict = () =>
    db.insert(domainSettings).values({ tenantId, domain: UNIT, access: 'groups' })
  const scope = (domains: string[]) => ({
    tenantId,
    userId: member.id,
    groupIds: [],
    bypass: false,
    domains,
  })
  const get = (path: string) => request(path, { headers: cookie }, { env })
  const post = (path: string, body: unknown) =>
    request(path, { method: 'POST', headers: cookie }, { env, json: body })
  return { rowId, stagingId: staging.id, restrict, scope, get, post }
}

describe('a closed unit’s entity type, for a member it is closed to', () => {
  it('the Promote picker offers none of its rows, and promoting to one is refused', async () => {
    const o = await org()
    await o.restrict()
    const picker = await o.get(
      `/api/knowledge/entities/${o.stagingId}/promote-candidates?q=Quillfeather`
    )
    expect(JSON.stringify(await json(picker))).not.toContain(HIDDEN)
    expect(picker.status).toBe(400)
    const promote = await o.post(`/api/knowledge/entities/${o.stagingId}/promote`, {
      id: o.rowId,
    })
    expect(promote.status).toBe(400)
    const card = await json<{ entity: { promotable: boolean } }>(
      await o.get(`/api/knowledge/entities/${TYPE}/${o.stagingId}`)
    )
    expect(card.entity.promotable).toBe(false)
  })

  it('the row’s entity card is not found', async () => {
    const o = await org()
    await o.restrict()
    const card = await o.get(`/api/knowledge/entities/${TYPE}/${o.rowId}`)
    expect(card.status).toBe(404)
    expect(JSON.stringify(await json(card))).not.toContain(HIDDEN)
  })

  it('lookup_facts answers its row’s name as an unknown one, and labels none of its rows', async () => {
    const o = await org()
    const closed = o.scope([])
    const known = await lookupFacts(db, testHost.units, closed, { entity: HIDDEN })
    const unknown = await lookupFacts(db, testHost.units, closed, { entity: 'Zzqx Unheard' })
    expect(known.entities).toEqual([])
    expect(known.hint).toBe(unknown.hint?.replace('Zzqx Unheard', HIDDEN))
    const byType = await lookupFacts(db, testHost.units, closed, { type: TYPE })
    expect(JSON.stringify(byType)).not.toContain(HIDDEN)
  })

  it('the search_knowledge facts block finds none of its rows by name', async () => {
    const o = await org()
    const found = await factsForQuery(db, testHost.units, o.scope([]), `fees for ${HIDDEN}`)
    expect(found.map(g => g.entity.id)).not.toContain(o.rowId)
  })
})

describe('the same type, for a member who may open the unit', () => {
  it('each surface reaches the row', async () => {
    const o = await org()
    const open = o.scope([UNIT])
    const known = await lookupFacts(db, testHost.units, open, { entity: HIDDEN })
    expect(known.entities.map(g => g.entity.id)).toContain(o.rowId)
    expect(JSON.stringify(await lookupFacts(db, testHost.units, open, { type: TYPE }))).toContain(
      HIDDEN
    )
    const found = await factsForQuery(db, testHost.units, open, `fees for ${HIDDEN}`)
    expect(found.map(g => g.entity.id)).toContain(o.rowId)
    const card = await o.get(`/api/knowledge/entities/${TYPE}/${o.rowId}`)
    expect(card.status).toBe(200)
    const picker = await o.get(
      `/api/knowledge/entities/${o.stagingId}/promote-candidates?q=Quillfeather`
    )
    expect(JSON.stringify(await json(picker))).toContain(HIDDEN)
    const promote = await o.post(`/api/knowledge/entities/${o.stagingId}/promote`, {
      id: o.rowId,
    })
    expect(promote.status).toBe(200)
  })
})
