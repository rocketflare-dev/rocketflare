/**
 * The repair of facts that name a merged or promoted entity (`0087_kit-knowledge-facts.sql`),
 * as shipped: references follow the entity to where it went, and only the disagreements that this
 * settles are cleared. A copy generates its own migration and hand-ports these statements.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createTestTenant } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import {
  linkConflict,
  seedDocument,
  seedEntity,
  seedFact,
} from '@rocketflare/kit-testkit/fixtures/knowledge-facts'
import { sql } from 'drizzle-orm'
import { expect, it } from 'vitest'

const db = setupTestDatabase()

const repair = readFileSync(
  fileURLToPath(new URL('../../../migrations/0087_kit-knowledge-facts.sql', import.meta.url)),
  'utf8'
)
  .split('--> statement-breakpoint')
  .filter(statement => statement.includes('UPDATE '))

const TYPE = 'crm.person'
const staging = (id: string) => `staging:${TYPE}:${id}`

it('follows merges and promotions, clears only the conflicts they settle, and is repeatable', async () => {
  const tenantId = (await createTestTenant(db)).id
  const otherTenant = (await createTestTenant(db)).id
  const documentId = (await seedDocument(db, { tenantId, title: 'List' })).id
  const person = async (name: string) => (await seedEntity(db, { tenantId, name, type: TYPE })).id
  const [first, second, last, promoted, other] = [
    await person('M'),
    await person('Marcus'),
    await person('Marcus Bell'),
    await person('P'),
    await person('Sophie'),
  ]
  await db.execute(sql`update knowledge_entities set merged_into = ${second} where id = ${first}`)
  await db.execute(sql`update knowledge_entities set merged_into = ${last} where id = ${second}`)
  await db.execute(
    sql`update knowledge_entities set promoted_type = ${TYPE}, promoted_id = 'row-1' where id = ${promoted}`
  )
  const pair = async (a: string, b: string, confidence?: number) => {
    const entityId = (await seedEntity(db, { tenantId, name: `C ${a}` })).id
    const add = (valueRef: string) =>
      seedFact(db, {
        tenantId,
        entityId,
        documentId,
        key: 'account_manager',
        value: 'x',
        valueRef,
        confidence,
      })
    const [x, y] = [await add(a), await add(b)]
    await linkConflict(db, tenantId, x.id, y.id)
    return [x.id, y.id] as const
  }
  const settled = await pair(staging(first), staging(last))
  const unsure = await pair(staging(second), staging(last), 0.4)
  const real = await pair(staging(first), staging(other))
  const row = await pair(staging(promoted), staging(other))
  const foreignDoc = (await seedDocument(db, { tenantId: otherTenant, title: 'Theirs' })).id
  const foreignEntity = (await seedEntity(db, { tenantId: otherTenant, name: 'Theirs' })).id
  const foreign = await seedFact(db, {
    tenantId: otherTenant,
    entityId: foreignEntity,
    documentId: foreignDoc,
    value: 'x',
    valueRef: staging(first),
  })

  const read = async () => {
    const facts = await db.query.knowledgeFacts.findMany()
    return new Map(facts.map(f => [f.id, [f.valueRef, f.state, f.conflictsWith]]))
  }
  for (let run = 0; run < 2; run++) {
    for (const statement of repair) await db.execute(sql.raw(statement))
    const facts = await read()
    for (const id of settled) expect(facts.get(id)).toEqual([staging(last), 'accepted', []])
    for (const id of unsure) expect(facts.get(id)).toEqual([staging(last), 'unconfirmed', []])
    expect(facts.get(real[0])).toEqual([staging(last), 'conflicting', [real[1]]])
    expect(facts.get(real[1])).toEqual([staging(other), 'conflicting', [real[0]]])
    expect(facts.get(row[0])).toEqual([`domain:${TYPE}:row-1`, 'conflicting', [row[1]]])
    expect(facts.get(foreign.id)?.[0]).toBe(staging(first))
  }
})
