/**
 * The unit inventory lists each unit's public functions as `node packages/kit-tools/bin/unit-doors.mjs` wrote
 * them to `units/public-functions.json` — every unit in the file with its functions and callers,
 * every other unit with none.
 *
 * The app's own check of its own generated file, under the app's matrix: it reads the inventory as
 * a role that may (it is shown to whoever manages groups), whichever that is in this app's cells.
 */

import {
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { createTestEnv } from '@rocketflare/kit-testkit/fixtures/bindings'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { roleThatCan } from '@rocketflare/kit-testkit/fixtures/roles'
import { describe, expect, it } from 'vitest'
import doors from '@/units/public-functions.json'

const db = setupTestDatabase()

describe('GET /api/agents/inventory — public functions', () => {
  it('lists each unit’s functions from the generated file, and none for the rest', async ({
    skip,
  }) => {
    const env = createTestEnv()
    const reader = roleThatCan('manage', 'Group')
    if (!reader) return skip('no role of this app may read the inventory (manage Group)')
    const { user, tenant } = await createTestTenantWithUser(db, reader)
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const res = await request('/api/agents/inventory', { headers: cookie }, { env })
    expect(res.status).toBe(200)
    const inventory = await json<{
      units: { id: string; publicFunctions: { name: string; callers: string[] }[] }[]
    }>(res)
    // Typed: an app with no domain has an empty list, which JSON imports as `never[]`.
    const units: { unit: string; functions: { name: string; callers: string[] }[] }[] = doors.units
    const expected = new Map(
      units.map(d => [d.unit, d.functions.map(f => ({ name: f.name, callers: f.callers }))])
    )
    expect(inventory.units.length).toBeGreaterThan(0)
    for (const unit of inventory.units) {
      expect([unit.id, unit.publicFunctions]).toEqual([unit.id, expected.get(unit.id) ?? []])
    }
    // Every unit the file names is in the inventory, so none is silently dropped.
    const ids = new Set(inventory.units.map(u => u.id))
    for (const unit of expected.keys()) expect(ids).toContain(unit)
  })
})
