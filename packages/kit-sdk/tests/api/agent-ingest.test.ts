/**
 * `ctx.ingestDocument` on `AgentCtx`, against real Postgres: an agent run indexes text in its OWN
 * organisation (a `tenantId` smuggled into the input loses to the run's), an `externalId` makes a
 * second ingest update the one document, and the unit-collection check still applies.
 */

import type { AgentContext } from '@rocketflare/kit-agents/definition'
import { createTestTenant } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { makeJobCtx } from '@rocketflare/kit-testkit/unit'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { agentCtx } from '../../src/ai'
import { documents } from '../../src/schema-symbols'

const db = setupTestDatabase()

/** A run's context in `tenantId`, from the same pieces a job's invocation holds. */
function runIn(tenantId: string) {
  const job = makeJobCtx({ db })
  return agentCtx({
    db,
    cfg: job.config,
    env: job.env,
    platform: job.platform,
    units: job.units,
    contracts: job.contracts,
    actor: job.actor,
    logger: console,
    tenantId,
    runId: crypto.randomUUID(),
    userId: null,
    input: {},
    tools: [],
  } as unknown as AgentContext)
}

describe('ctx.ingestDocument in an agent run', () => {
  it('indexes in the run’s organisation, whatever the input says', async () => {
    const mine = await createTestTenant(db)
    const theirs = await createTestTenant(db)
    const input = {
      tenantId: theirs.id,
      userId: null,
      source: 'orders:notes',
      externalId: 'note-1',
      title: 'Note',
      text: 'A note an agent wrote down.',
    }

    const result = await runIn(mine.id).ingestDocument(input)

    const [row] = await db.select().from(documents).where(eq(documents.id, result.documentId))
    expect(row?.tenantId).toBe(mine.id)
    expect(await db.select().from(documents).where(eq(documents.tenantId, theirs.id))).toEqual([])
  })

  it('updates the one document on a second ingest with the same externalId', async () => {
    const tenant = await createTestTenant(db)
    const run = runIn(tenant.id)
    const base = { userId: null, source: 'orders:notes', externalId: 'note-2', title: 'Note' }

    const first = await run.ingestDocument({ ...base, text: 'The first version.' })
    const second = await run.ingestDocument({
      ...base,
      text: 'The second, rather different, version.',
    })

    expect(second.documentId).toBe(first.documentId)
    expect(await db.select().from(documents).where(eq(documents.tenantId, tenant.id))).toHaveLength(
      1
    )
  })

  it('refuses a unit collection the source is not namespaced with', async () => {
    const tenant = await createTestTenant(db)
    await expect(
      runIn(tenant.id).ingestDocument({
        userId: null,
        source: 'orders:notes',
        domain: 'billing',
        title: 'Note',
        text: 'Filed under the wrong unit.',
      })
    ).rejects.toMatchObject({ statusCode: 400, code: 'invalid_domain' })
  })
})
