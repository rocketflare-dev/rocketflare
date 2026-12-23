/**
 * The integrations unit's scheduled tasks visit only the organisations with something to do
 * (`tenants-with-work.ts`): an organisation that never installed an integration is in none of
 * the lists, and with no organisation listed a task reads nothing beyond the lists themselves
 * (not even the organisations table).
 */
import { kitIntegrationsUnit } from '@rocketflare/kit-integrations/unit'
import { createTestTenant } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { describe, expect, it } from 'vitest'
import {
  tenantsWithConnections,
  tenantsWithOperationalRows,
  tenantsWithSecrets,
} from '../../src/tenants-with-work'
import { turnOn, world } from './integrations-world'

const db = setupTestDatabase()

/** The unit's tasks, by name. */
const tasks = Object.values(kitIntegrationsUnit.scheduledTasks).flat()

describe('the organisations an integrations task visits', () => {
  it('lists an organisation with an installation, and never one with nothing installed', async () => {
    const w = await world(db as never)
    await turnOn(w)
    const empty = await createTestTenant(db as never)
    const lists = {
      health: await tenantsWithConnections(db as never),
      rotation: await tenantsWithSecrets(db as never),
      retention: await tenantsWithOperationalRows(db as never),
    }
    expect(lists.health.has(w.tenant.id)).toBe(true)
    expect(lists.rotation.has(w.tenant.id)).toBe(true)
    for (const list of Object.values(lists)) expect(list.has(empty.id)).toBe(false)
  })

  it('reads nothing past the lists when no organisation has anything to do', async () => {
    expect(tasks.map(t => t.name).sort()).toEqual([
      'integrationsHealth',
      'pruneIntegrationData',
      'rotateIntegrationSecrets',
    ])
    const reads: string[] = []
    // A database that answers every list with no rows and refuses any other read.
    const nothing = new Proxy(
      {},
      {
        get(_, prop) {
          reads.push(String(prop))
          if (prop === 'selectDistinct') return () => ({ from: async () => [] })
          throw new Error(`read past the lists: db.${String(prop)}`)
        },
      }
    )
    for (const task of tasks) {
      await task.run({ db: nothing, tenantsOff: new Set() } as never)
    }
    expect(new Set(reads)).toEqual(new Set(['selectDistinct']))
  })
})
