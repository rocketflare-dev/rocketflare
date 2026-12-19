/**
 * `entityNames`: the display names of the entities a facts read names, in one wave of reads
 * (counted, never timed): the staging entities', the promoted names, and ONE label read per
 * registered domain type (`domainLabels`, `id IN (…)`), never one per row.
 */

import { loadConfig } from '@kit-app/config'
import { registeredSchema } from '@kit-app/db/registered-schema'
import { groups, groupTypes } from '@kit-app/db/schema'
import { fullAccessScope } from '@rocketflare/kit-core/permissions/internal/access'
import { cloudflareDatabase } from '@rocketflare/kit-platform-cloudflare/database'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createTestTenant } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { seedEntity } from '@rocketflare/kit-testkit/fixtures/knowledge-facts'
import {
  roundTrips,
  statementRecorder,
  statementsOn,
} from '@rocketflare/kit-testkit/fixtures/statements'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { entityNames } from '../../src/knowledge/facts/internal/facts-read'
import { overrideKnowledgeEntityTypesForTests } from '../../src/knowledge/facts/internal/registry'
import type { EntityTypeRegistration } from '../../src/knowledge/facts/types'

const team: EntityTypeRegistration = {
  type: 'crm.team',
  label: 'Team',
  table: groups,
  labelColumn: groups.name,
  facts: z.object({ visit_day: z.string() }),
}

overrideKnowledgeEntityTypesForTests(() => [team])

const db = setupTestDatabase()
const env = createTestEnv()
const cfg = loadConfig(env)

describe('entityNames', () => {
  it('names every ref in one wave, one label read for all the rows of a type', async () => {
    const tenantId = (await createTestTenant(db)).id
    const other = (await createTestTenant(db)).id
    const [type] = await db.insert(groupTypes).values({ tenantId, name: 'Customers' }).returning()
    const [otherType] = await db
      .insert(groupTypes)
      .values({ tenantId: other, name: 'Customers' })
      .returning()
    const rows = await db
      .insert(groups)
      .values(
        ['Alpha', 'Bravo', 'Charlie'].map(name => ({
          tenantId,
          groupTypeId: type?.id as string,
          name,
        }))
      )
      .returning()
    // Another organisation's row: never named here.
    const [foreign] = await db
      .insert(groups)
      .values({ tenantId: other, groupTypeId: otherType?.id as string, name: 'Foreign' })
      .returning()
    const staging = await seedEntity(db, { tenantId, type: 'crm.team', name: 'Delta' })
    const missing = crypto.randomUUID()
    const refs = [
      ...rows.map(r => ({ kind: 'domain' as const, type: 'crm.team', id: r.id })),
      { kind: 'domain' as const, type: 'crm.team', id: foreign?.id as string },
      { kind: 'domain' as const, type: 'crm.team', id: missing },
      { kind: 'staging' as const, type: 'crm.team', id: staging.id },
    ]

    const { instrument, statements, timeline } = statementRecorder()
    const handle = cloudflareDatabase(env, cfg, registeredSchema, { instrument })
    let names: Map<string, string>
    try {
      names = await entityNames(handle.db, testHost.units, fullAccessScope(tenantId), refs)
    } finally {
      await handle.close()
    }
    // Each row's label; a foreign or missing id falls back to itself; the staging entity's name.
    expect([...names.values()].sort()).toEqual(
      ['Alpha', 'Bravo', 'Charlie', 'Delta', foreign?.id as string, missing].sort()
    )
    expect(statementsOn(statements, 'groups', 'from')).toBe(1)
    expect(roundTrips(timeline)).toBe(1)
  })
})
