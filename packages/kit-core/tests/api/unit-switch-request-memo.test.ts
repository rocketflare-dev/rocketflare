/**
 * The kill switch remembered for one request (`isUnitOff` over `db/internal/request-memo.ts`),
 * on real requests through the kit's own `databaseMiddleware`:
 *
 * - within a request a unit's switch is read once per organisation and unit: a change committed
 *   by somebody else meanwhile is not seen until the next request, and two organisations never
 *   share an answer;
 * - the next request reads afresh;
 * - a switch the request writes itself (`updateDomainSettingsAs`) is seen by its later reads, both
 *   ways;
 * - `withTenantScope` (`enforce`) shares the request's memo: what the scope read stands after it,
 *   a write inside it is seen inside it, and a scope that rolls back leaves nothing it read behind;
 * - a handle that began no request (the test's shared one, a job's) remembers nothing.
 *
 * The unit is a fixture (`withServerPlugins`), not an installed one.
 */

import { loadConfig } from '@kit-app/config'
import { domainSettings } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import type { AnyServerPlugin } from '@kit-app/plugins/server'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createTestTenant, createTestUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testDatabaseMiddleware } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { describe, expect, it } from 'vitest'
import type { Database } from '../../src/db/client'
import { withTenantScope } from '../../src/db/internal/tenant-scope'
import { configMiddleware } from '../../src/http/middleware/config'
import { errorHandler } from '../../src/http/middleware/error-handler'
import { createRouter } from '../../src/http/router'
import {
  type DomainSettingsWriteDeps,
  updateDomainSettingsAs,
} from '../../src/org/domain-grant-admin'
import { isUnitOff, setDomainSettings } from '../../src/org/internal/domain-settings'
import { buildAbility } from '../../src/permissions/internal/abilities'

const UNIT = 'switch-memo-fixture'

withServerPlugins([{ shared: { id: UNIT, label: UNIT } }] as unknown as AnyServerPlugin[])

const db = setupTestDatabase()
const env = createTestEnv()

/** What the next request runs on its own handle; its answer is the response body. */
let act: (requestDb: Database) => Promise<unknown> = async () => null

const app = createRouter()
app.onError(errorHandler)
app.use('*', configMiddleware(loadConfig), testDatabaseMiddleware)
app.get('/probe', async c => c.json({ answer: await act(c.get('db')) }))

/** One request running `fn` on the request's handle. */
async function inRequest<T>(fn: (requestDb: Database) => Promise<T>): Promise<T> {
  act = fn
  const res = await request('/probe', {}, { app, env })
  const body = (await json(res)) as { answer?: T; error?: string }
  if (res.status !== 200) throw new Error(`probe answered ${res.status}: ${body.error}`)
  return body.answer as T
}

/** Turn the unit on or off for `tenantId` from outside any request (somebody else's commit). */
async function switchElsewhere(tenantId: string, enabled: boolean) {
  await db
    .insert(domainSettings)
    .values({ tenantId, domain: UNIT, enabled })
    .onConflictDoUpdate({
      target: [domainSettings.tenantId, domainSettings.domain],
      set: { enabled },
    })
}

async function organisation() {
  const tenantId = (await createTestTenant(db)).id
  const admin = await createTestUser(db)
  return { tenantId, adminId: admin.id }
}

function writeDeps(requestDb: Database, tenantId: string, userId: string): DomainSettingsWriteDeps {
  return {
    db: requestDb,
    tenantId,
    units: kit.units,
    auth: {
      user: { id: userId },
      ability: buildAbility({ role: 'owner', isGlobalAdmin: false, features: [] }, kit.units),
    } as DomainSettingsWriteDeps['auth'],
    audit: async () => {},
    defer: () => {},
    realtime: { defer: () => {}, hub: null },
    platform: testPlatform(env),
    env,
  }
}

describe('within one request', () => {
  it('reads a switch once per organisation and unit, and the next request reads afresh', async () => {
    const a = await organisation()
    const b = await organisation()
    await switchElsewhere(b.tenantId, false)

    const seen = await inRequest(async requestDb => {
      const before = await isUnitOff(requestDb, a.tenantId, UNIT)
      // Another organisation's answer is its own, read after a's was remembered.
      const other = await isUnitOff(requestDb, b.tenantId, UNIT)
      await switchElsewhere(a.tenantId, false)
      const after = await isUnitOff(requestDb, a.tenantId, UNIT)
      return { before, other, after }
    })
    expect(seen).toEqual({ before: false, other: true, after: false })

    expect(await inRequest(requestDb => isUnitOff(requestDb, a.tenantId, UNIT))).toBe(true)
  })

  it('sees a switch the request writes itself, both ways', async () => {
    const a = await organisation()
    const seen = await inRequest(async requestDb => {
      const deps = writeDeps(requestDb, a.tenantId, a.adminId)
      const before = await isUnitOff(requestDb, a.tenantId, UNIT)
      await updateDomainSettingsAs(deps, UNIT, { enabled: false })
      const turnedOff = await isUnitOff(requestDb, a.tenantId, UNIT)
      await updateDomainSettingsAs(deps, UNIT, { enabled: true })
      const turnedOn = await isUnitOff(requestDb, a.tenantId, UNIT)
      return { before, turnedOff, turnedOn }
    })
    expect(seen).toEqual({ before: false, turnedOff: true, turnedOn: false })
  })

  it('a handle that began no request remembers nothing', async () => {
    const a = await organisation()
    expect(await isUnitOff(db, a.tenantId, UNIT)).toBe(false)
    await switchElsewhere(a.tenantId, false)
    expect(await isUnitOff(db, a.tenantId, UNIT)).toBe(true)
  })
})

describe('inside withTenantScope (enforce)', () => {
  it('shares the request memo: what the scope read stands for the rest of the request', async () => {
    const a = await organisation()
    const seen = await inRequest(async requestDb => {
      const inScope = await withTenantScope(requestDb, a.tenantId, 'enforce', tx =>
        isUnitOff(tx, a.tenantId, UNIT)
      )
      await switchElsewhere(a.tenantId, false)
      const after = await isUnitOff(requestDb, a.tenantId, UNIT)
      return { inScope, after }
    })
    expect(seen).toEqual({ inScope: false, after: false })
  })

  it('sees a switch written inside the scope', async () => {
    const a = await organisation()
    const seen = await inRequest(async requestDb => {
      const before = await isUnitOff(requestDb, a.tenantId, UNIT)
      const inScope = await withTenantScope(requestDb, a.tenantId, 'enforce', async tx => {
        await setDomainSettings(tx, a.tenantId, UNIT, { enabled: false }, a.adminId)
        return isUnitOff(tx, a.tenantId, UNIT)
      })
      const after = await isUnitOff(requestDb, a.tenantId, UNIT)
      return { before, inScope, after }
    })
    expect(seen).toEqual({ before: false, inScope: true, after: true })
  })

  it('forgets what a scope that threw had read, so the next read is afresh', async () => {
    const a = await organisation()
    const seen = await inRequest(async requestDb => {
      let inScope: boolean | undefined
      await withTenantScope(requestDb, a.tenantId, 'enforce', async tx => {
        await setDomainSettings(tx, a.tenantId, UNIT, { enabled: false }, a.adminId)
        inScope = await isUnitOff(tx, a.tenantId, UNIT)
        throw new Error('stop')
      }).catch(() => {})
      await setDomainSettings(db, a.tenantId, UNIT, { enabled: true }, a.adminId)
      const after = await isUnitOff(requestDb, a.tenantId, UNIT)
      return { inScope, after }
    })
    expect(seen).toEqual({ inScope: true, after: false })
  })
})
