/**
 * `lookup_facts` backwards: the facts that NAME an entity (`value_ref`), in `referencedBy`. Read
 * through their documents like every fact, so another organisation's, a restricted document's and a
 * closed domain's never appear there, in its omitted count, or by making the entity findable.
 */

import { documents, groups, groupTypes } from '@kit-app/db/schema'
import type { LookupFactsResult } from '@rocketflare/kit-contracts/ai/knowledge-facts'
import type { AccessScope } from '@rocketflare/kit-core/permissions/internal/access'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import {
  linkConflict,
  seedDocument,
  seedEntity,
  seedFact,
} from '@rocketflare/kit-testkit/fixtures/knowledge-facts'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import {
  factsForQuery,
  LOOKUP_MAX_REFERENCES,
  type LookupFactsInput,
  lookupFacts,
} from '../../src/knowledge/facts/internal/lookup'
import { mergeEntity } from '../../src/knowledge/facts/internal/review'
import { valueRefOf } from '../../src/knowledge/facts/values'
import { knowledgeFacts } from '../../src/schema'

const db = setupTestDatabase()

const refTo = (id: string) => valueRefOf({ kind: 'staging', type: 'crm.person', id })

async function org() {
  const tenantId = (await createTestTenant(db)).id
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenantId, 'member')
  const [type] = await db.insert(groupTypes).values({ tenantId, name: 'Dept' }).returning()
  const [group] = await db
    .insert(groups)
    .values({ tenantId, groupTypeId: type?.id ?? '', name: 'Board' })
    .returning()
  const groupId = group?.id ?? ''
  const open = (await seedDocument(db, { tenantId, title: 'Open list' })).id
  const secret = (await seedDocument(db, { tenantId, title: 'Secret list', groupIds: [groupId] }))
    .id
  const person = (await seedEntity(db, { tenantId, name: 'Marcus Bell', type: 'crm.person' })).id
  const member: AccessScope = {
    tenantId,
    userId: user.id,
    groupIds: [],
    bypass: false,
    domains: [],
  }
  const customer = async (name: string) => (await seedEntity(db, { tenantId, name })).id
  const manages = async (
    name: string,
    documentId = open,
    extra: Partial<Parameters<typeof seedFact>[1]> = {}
  ) => {
    const entityId = extra.entityId ?? (await customer(name))
    const fact = await seedFact(db, {
      tenantId,
      documentId,
      key: 'account_manager',
      value: 'Marcus Bell',
      valueRef: refTo(person),
      ...extra,
      entityId,
    })
    return { entityId, id: fact.id }
  }
  const look = (input: Partial<LookupFactsInput> = {}, scope: AccessScope = member) =>
    lookupFacts(db, testHost.units, scope, { entity: 'Marcus Bell', ...input })
  return { tenantId, groupId, open, secret, person, member, manages, look }
}

const names = (r: LookupFactsResult) => (r.referencedBy ?? []).map(g => g.entity.name).sort()

describe('facts that name the entity', () => {
  it('come back grouped by who they are about, beside the facts about the entity', async () => {
    const o = await org()
    await o.manages('Quayside')
    await o.manages('Riverside')
    const alone = await o.look()
    expect(alone.entities).toEqual([])
    expect(names(alone)).toEqual(['Quayside', 'Riverside'])
    expect(alone.referencedBy?.[0]?.facts[0]?.names).toMatchObject({ name: 'Marcus Bell' })
    expect(alone.note).toBeTruthy()
    expect(alone.hint).toBeUndefined()

    await seedFact(db, {
      tenantId: o.tenantId,
      entityType: 'crm.person',
      entityId: o.person,
      documentId: o.open,
      key: 'phone',
      value: '0100',
    })
    const both = await o.look()
    expect(both.entities.map(g => g.entity.name)).toEqual(['Marcus Bell'])
    expect(names(both)).toEqual(['Quayside', 'Riverside'])
    // `type` narrows the entity looked up, `key` the facts.
    expect(names(await o.look({ type: 'crm.person' }))).toHaveLength(2)
    expect((await o.look({ key: 'phone' })).referencedBy).toBeUndefined()
    // Forwards, a customer's answer has no such block.
    expect((await o.look({ entity: 'Quayside' })).referencedBy).toBeUndefined()
  })

  it('bring the other side of a disagreement, though it names somebody else', async () => {
    const o = await org()
    // The same moment, as two facts of one document have: exactly one side still leads.
    const observedAt = new Date('2026-03-01T09:00:00Z')
    const mine = await o.manages('Quayside', o.open, { observedAt })
    const other = (
      await seedEntity(db, { tenantId: o.tenantId, name: 'Sophie Hart', type: 'crm.person' })
    ).id
    const theirs = await o.manages('Quayside', o.open, {
      entityId: mine.entityId,
      value: 'Sophie Hart',
      valueRef: refTo(other),
      observedAt,
    })
    await linkConflict(db, o.tenantId, mine.id, theirs.id)
    const facts = (await o.look()).referencedBy?.flatMap(g => g.facts) ?? []
    expect(facts.map(f => [f.valueText, f.state]).sort()).toEqual([
      ['Marcus Bell', 'conflicting'],
      ['Sophie Hart', 'conflicting'],
    ])
    expect(facts.filter(f => f.preferred)).toHaveLength(1)
  })

  it('leave out a superseded or rejected one, and answer the past with `asOf`', async () => {
    const o = await org()
    await o.manages('Rejected Ltd', o.open, { state: 'rejected' })
    await o.manages('Quayside', o.open, {
      state: 'superseded',
      validFrom: new Date('2024-01-01T00:00:00Z'),
      validTo: new Date('2024-12-31T00:00:00Z'),
    })
    await o.manages('Riverside')
    expect(names(await o.look())).toEqual(['Riverside'])
    expect(names(await o.look({ asOf: '2024-06-01' }))).toEqual(['Quayside', 'Riverside'])
  })

  it('stop at the cap and count the rest exactly', async () => {
    const o = await org()
    for (let i = 0; i < LOOKUP_MAX_REFERENCES + 3; i++) await o.manages(`Customer ${i}`)
    const result = await o.look()
    expect(result.referencedBy).toHaveLength(LOOKUP_MAX_REFERENCES)
    expect(result.referencedByOmitted).toBe(3)
    expect(result.hint).toContain('3 more')
  })
})

describe('what the reader may not see', () => {
  it('a restricted document’s fact is absent, uncounted, and does not make the entity findable', async () => {
    const o = await org()
    await o.manages('Hidden Ltd', o.secret)
    const unknown = await o.look({ entity: 'Zzqx Unheard' })
    expect(await o.look()).toEqual({
      ...unknown,
      hint: unknown.hint?.replace('Zzqx Unheard', 'Marcus Bell'),
    })

    for (let i = 0; i < LOOKUP_MAX_REFERENCES; i++) await o.manages(`Customer ${i}`)
    const result = await o.look()
    expect(names(result)).not.toContain('Hidden Ltd')
    expect(result.referencedByOmitted).toBeUndefined()
    const cleared = await o.look({}, { ...o.member, groupIds: [o.groupId] })
    expect(cleared.referencedByOmitted).toBe(1)
    // Past the cap, the count is of what this reader may see.
    await o.manages('One more')
    expect((await o.look()).referencedByOmitted).toBe(1)
    expect((await o.look({}, { ...o.member, groupIds: [o.groupId] })).referencedByOmitted).toBe(2)
  })

  it('a hidden other side leaves the visible one undisputed', async () => {
    const o = await org()
    const mine = await o.manages('Quayside')
    const theirs = await o.manages('Quayside', o.secret, {
      entityId: mine.entityId,
      value: 'Sophie Hart',
      valueRef: null,
    })
    await linkConflict(db, o.tenantId, mine.id, theirs.id)
    const result = await o.look()
    expect(JSON.stringify(result)).not.toContain('Sophie')
    expect(result.referencedBy?.[0]?.facts).toMatchObject([
      { state: 'accepted', conflictsWith: [] },
    ])
  })

  it('a closed domain’s document gives nothing', async () => {
    const o = await org()
    const doc = (await seedDocument(db, { tenantId: o.tenantId, title: 'Payroll' })).id
    await db.update(documents).set({ domain: 'closed-fixture' }).where(eq(documents.id, doc))
    await o.manages('Quayside')
    await o.manages('Closed Ltd', doc)
    expect(names(await o.look())).toEqual(['Quayside'])
    expect(names(await o.look({}, { ...o.member, domains: ['closed-fixture'] }))).toEqual([
      'Closed Ltd',
      'Quayside',
    ])
  })

  it('another organisation’s fact with the same reference is never read, by an admin either', async () => {
    const o = await org()
    const theirs = await org()
    await o.manages('Quayside')
    await theirs.manages('Foreign Ltd', theirs.open, { valueRef: refTo(o.person) })
    expect(names(await o.look())).toEqual(['Quayside'])
    expect(names(await o.look({}, { ...o.member, bypass: true }))).toEqual(['Quayside'])
  })

  it('a merge re-points this organisation’s facts only, without row-level security’s help', async () => {
    const o = await org()
    const theirs = await org()
    const into = await seedEntity(db, { tenantId: o.tenantId, name: 'Marcus', type: 'crm.person' })
    const mine = await o.manages('Quayside')
    const foreign = await theirs.manages('Foreign Ltd', theirs.open, { valueRef: refTo(o.person) })
    await mergeEntity(
      db,
      testHost.units,
      { scope: { ...o.member, bypass: true }, userId: o.member.userId as string, canManage: true },
      o.person,
      { kind: 'staging', id: into.id }
    )
    const refOf = async (id: string) =>
      (await db.query.knowledgeFacts.findFirst({ where: eq(knowledgeFacts.id, id) }))?.valueRef
    expect(await refOf(mine.id)).toBe(refTo(into.id))
    expect(await refOf(foreign.id)).toBe(refTo(o.person))
  })
})

describe('what was settled about the entity', () => {
  const about = (o: Awaited<ReturnType<typeof org>>, value: string, extra = {}) =>
    seedFact(db, {
      tenantId: o.tenantId,
      entityType: 'crm.person',
      entityId: o.person,
      documentId: o.open,
      key: 'phone',
      value,
      ...extra,
    })
  const settled = (r: { settled?: { valueText: string; state: string }[] } | undefined) =>
    r?.settled?.map(s => [s.valueText, s.state])

  it('is named apart from the facts, by lookup and by search', async () => {
    const o = await org()
    await about(o, '0100')
    await about(o, '0999', { state: 'rejected' })
    // The same number, rejected once and stated by another document: it stands.
    await about(o, '0100', { state: 'rejected' })
    const looked = (await o.look()).entities[0]
    const [searched] = await factsForQuery(db, testHost.units, o.member, 'phone of Marcus Bell')
    for (const group of [looked, searched]) {
      expect(group?.facts.map(f => f.valueText)).toEqual(['0100'])
      expect(settled(group)).toEqual([['0999', 'rejected']])
    }
  })

  it('is said when nothing else is left, and never from a document the reader cannot open', async () => {
    const o = await org()
    await about(o, '0999', { state: 'rejected' })
    await about(o, '0111', { state: 'rejected', documentId: o.secret })
    const [group] = (await o.look()).entities
    expect(group?.facts).toEqual([])
    expect(settled(group)).toEqual([['0999', 'rejected']])
  })
})
