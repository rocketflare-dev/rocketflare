// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/** scripts/** apps/web/tests/kit-only/fixtures/** .claude/skills/rf-replant/**
/**
 * The replant's entity-type supplement (`scripts/lib/replant-entity-types.mjs`) against real rows:
 * a copy's database with a bare type in all five places it is stored, plus rows it must leave
 * alone, migrated to today's schema on a uniquely named scratch database on the test server. The
 * supplement runs once, and the test reads every column back. The scratch database is dropped
 * afterwards; the shared test database is never touched.
 *
 * Kit-only: the replant is kit tooling, and a copy built on 1.0 has no bare type to rename.
 */

import path from 'node:path'
import { ENTITY_TYPE_RE, parseValueRef } from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { testDatabaseUrl } from '@rocketflare/kit-testkit/fixtures/db'
import { isEphemeralTestRun } from '@rocketflare/kit-testkit/internal/db-safety'
import { runMigrations } from '@rocketflare/kit-tools/database/migrate'
import postgres from 'postgres'
import { afterAll, describe, expect, it } from 'vitest'
import {
  PREFIXED_ENTITY_TYPE_RE,
  renameEntityTypesSql,
} from '../../../../scripts/lib/replant-entity-types.mjs'

/** Skipped on a remote target: it needs TCP to the server and the right to CREATE DATABASE. */
const EPHEMERAL = isEphemeralTestRun(process.env)
const SKIPPED = EPHEMERAL ? ' [skipped: ephemeral gate — no TCP, no CREATE DATABASE]' : ''

const MIGRATIONS = path.resolve(import.meta.dirname, '../../migrations')
const scratchName = `rf_replant_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`
const env = { ...process.env, DATABASE_DRIVER: 'postgres', NEON_LOCAL_PROXY: '' }

function scratchUrl(): string {
  const url = new URL(testDatabaseUrl())
  url.pathname = `/${scratchName}`
  return url.toString()
}

describe('renameEntityTypesSql', () => {
  it("writes a 1.x name only in the kit's own form", () => {
    expect(PREFIXED_ENTITY_TYPE_RE.source).toBe(ENTITY_TYPE_RE.source)
  })

  it('refuses a name that is not bare, a target that is not prefixed, and a repeat', () => {
    expect(() => renameEntityTypesSql([])).toThrow(/no entity types/)
    expect(() => renameEntityTypesSql([{ from: 'a.customer', to: 'b.customer' }])).toThrow(
      /not a bare entity type/
    )
    expect(() => renameEntityTypesSql([{ from: "x'; DROP TABLE t; --", to: 'a.x' }])).toThrow(
      /not a bare entity type/
    )
    expect(() => renameEntityTypesSql([{ from: 'customer', to: 'customer' }])).toThrow(
      /not a prefixed entity type/
    )
    expect(() => renameEntityTypesSql([{ from: 'customer', to: "a.b'" }])).toThrow(
      /not a prefixed entity type/
    )
    expect(() =>
      renameEntityTypesSql([
        { from: 'customer', to: 'sales.customer' },
        { from: 'customer', to: 'crm.customer' },
      ])
    ).toThrow(/renamed twice/)
  })
})

const admin = postgres(testDatabaseUrl(), { max: 1, onnotice: () => {} })
let created = false

describe.skipIf(EPHEMERAL)(`the supplement on a copy's rows${SKIPPED}`, () => {
  afterAll(async () => {
    if (created) await admin.unsafe(`DROP DATABASE IF EXISTS ${scratchName} WITH (FORCE)`)
    await admin.end({ timeout: 5 })
  })

  it('renames a bare type in all five places and nothing else', async () => {
    await admin.unsafe(`CREATE DATABASE ${scratchName}`)
    created = true
    await runMigrations(scratchUrl(), { migrationsFolder: MIGRATIONS, quiet: true, env })

    const db = postgres(scratchUrl(), { max: 1, onnotice: () => {} })
    try {
      const [tenant] = await db<{ id: string }[]>`
        INSERT INTO tenants (name, slug) VALUES ('Replant Co', ${scratchName}) RETURNING id`
      const t = tenant?.id as string
      const [doc] = await db<{ id: string }[]>`
        INSERT INTO documents (tenant_id, title, content, status)
        VALUES (${t}, 'Contract', 'Marcus Bell looks after the account.', 'indexed')
        RETURNING id`
      const d = doc?.id as string

      // Staging entities: a bare customer, one promoted to a bare type, a person, and a
      // `customer_site` (a type whose name starts with `customer`), and one already prefixed.
      const entity = async (type: string, name: string, promotedType: string | null = null) => {
        const [row] = await db<{ id: string }[]>`
          INSERT INTO knowledge_entities (tenant_id, type, name, promoted_type, promoted_id)
          VALUES (${t}, ${type}, ${name}, ${promotedType}, ${promotedType ? 'cust-42' : null})
          RETURNING id`
        return row?.id as string
      }
      const acme = await entity('customer', 'Acme')
      const promoted = await entity('customer', 'Acme Ltd', 'customer')
      const marcus = await entity('person', 'Marcus Bell')
      const site = await entity('customer_site', 'Acme North')
      const already = await entity('crm.customer', 'Prefixed Co')

      const fact = async (
        kind: 'staging' | 'domain',
        type: string,
        entityId: string,
        valueRef: string | null
      ) => {
        const [row] = await db<{ id: string }[]>`
          INSERT INTO knowledge_facts (tenant_id, entity_kind, entity_type, entity_id, key, value,
            value_text, value_ref, document_id, quote, source_kind, confidence, state)
          VALUES (${t}, ${kind}, ${type}, ${entityId}, 'account_manager', '"Marcus"'::jsonb,
            'Marcus', ${valueRef}, ${d}, 'Marcus Bell', 'upload', 0.9, 'accepted')
          RETURNING id`
        return row?.id as string
      }
      const refToPerson = await fact('staging', 'customer', acme, `staging:person:${marcus}`)
      const domainFact = await fact('domain', 'customer', 'cust-42', `domain:person:ext:7`)
      // A ref whose ID holds ":customer:" under another type, and one to a type that only
      // starts with "customer": neither is the customer type.
      const idLooksLikeType = await fact(
        'staging',
        'customer_site',
        site,
        'domain:crm.x:a:customer:b'
      )
      const refToSite = await fact(
        'staging',
        'crm.customer',
        already,
        `staging:customer_site:${site}`
      )

      await db`
        INSERT INTO knowledge_value_judgements (tenant_id, entity_kind, entity_type, entity_id,
          key, value_a, value_b, verdict, confidence, method, model)
        VALUES (${t}, 'staging', 'customer', ${acme}, 'monthly_fee_gbp', 'n:285', 'n:300',
          'different', 0.9, 'llm_self_report', 'fixture'),
          (${t}, 'staging', 'customer_site', ${site}, 'monthly_fee_gbp', 'n:1', 'n:2',
          'different', 0.9, 'llm_self_report', 'fixture')`

      const script = renameEntityTypesSql([
        { from: 'customer', to: 'sales.customer' },
        { from: 'person', to: 'sales.person' },
      ])
      await db.unsafe(script)

      const entities = await db<{ id: string; type: string; promoted_type: string | null }[]>`
        SELECT id, type, promoted_type FROM knowledge_entities WHERE tenant_id = ${t}`
      const byId = new Map(entities.map(e => [e.id, e]))
      expect(byId.get(acme)).toMatchObject({ type: 'sales.customer', promoted_type: null })
      expect(byId.get(promoted)).toMatchObject({
        type: 'sales.customer',
        promoted_type: 'sales.customer',
      })
      expect(byId.get(marcus)?.type).toBe('sales.person')
      expect(byId.get(site)?.type).toBe('customer_site')
      expect(byId.get(already)?.type).toBe('crm.customer')

      const facts = await db<{ id: string; entity_type: string; value_ref: string | null }[]>`
        SELECT id, entity_type, value_ref FROM knowledge_facts WHERE tenant_id = ${t}`
      const factById = new Map(facts.map(f => [f.id, f]))
      expect(factById.get(refToPerson)).toEqual({
        id: refToPerson,
        entity_type: 'sales.customer',
        value_ref: `staging:sales.person:${marcus}`,
      })
      expect(factById.get(domainFact)).toEqual({
        id: domainFact,
        entity_type: 'sales.customer',
        value_ref: 'domain:sales.person:ext:7',
      })
      expect(parseValueRef(factById.get(domainFact)?.value_ref)).toEqual({
        kind: 'domain',
        type: 'sales.person',
        id: 'ext:7',
      })
      expect(factById.get(idLooksLikeType)).toMatchObject({
        entity_type: 'customer_site',
        value_ref: 'domain:crm.x:a:customer:b',
      })
      expect(factById.get(refToSite)).toMatchObject({
        entity_type: 'crm.customer',
        value_ref: `staging:customer_site:${site}`,
      })

      const judgements = await db<{ entity_type: string; entity_id: string }[]>`
        SELECT entity_type, entity_id FROM knowledge_value_judgements WHERE tenant_id = ${t}
        ORDER BY entity_type`
      expect(judgements).toEqual([
        { entity_type: 'customer_site', entity_id: site },
        { entity_type: 'sales.customer', entity_id: acme },
      ])

      // Nothing bare is left of the two renamed types, in any of the five places.
      const [left] = await db<{ n: number }[]>`
        SELECT (
          (SELECT count(*) FROM knowledge_entities WHERE type IN ('customer', 'person')) +
          (SELECT count(*) FROM knowledge_entities WHERE promoted_type IN ('customer', 'person')) +
          (SELECT count(*) FROM knowledge_facts WHERE entity_type IN ('customer', 'person')) +
          (SELECT count(*) FROM knowledge_value_judgements
             WHERE entity_type IN ('customer', 'person')) +
          (SELECT count(*) FROM knowledge_facts
             WHERE split_part(value_ref, ':', 2) IN ('customer', 'person'))
        )::int AS n`
      expect(left?.n).toBe(0)

      // A second run changes nothing: every WHERE matches only a bare name.
      const before = await db`SELECT id, value_ref, entity_type FROM knowledge_facts ORDER BY id`
      await db.unsafe(script)
      expect(await db`SELECT id, value_ref, entity_type FROM knowledge_facts ORDER BY id`).toEqual(
        before
      )
    } finally {
      await db.end({ timeout: 5 })
    }
  })
})
