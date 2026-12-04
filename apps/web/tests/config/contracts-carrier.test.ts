/**
 * The contracts carrier on the server: a request reads the app's contracts from
 * `contractsMiddleware` (`contractsOf(c)`), never from the composers, and a router mounted without
 * it throws rather than answering an empty registry. The consumers answer from the contracts they
 * are HANDED: a contracts object built from fewer units knows fewer flags, agents and job types.
 */

import { stubToolContext } from '@rocketflare/kit-ai/tool-loop/internal/egress'
import { buildKitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import { requireFeatureKey } from '@rocketflare/kit-core/admin/admin-console'
import { resolveFeatures } from '@rocketflare/kit-core/features/internal/resolve'
import {
  ContractsNotMountedError,
  contractsMiddleware,
  contractsOf,
} from '@rocketflare/kit-core/http/middleware/contracts'
import type { AppEnv } from '@rocketflare/kit-core/http/types'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { loadConfig } from '@/config'
import { kit } from '@/kit'
import { testContractsMiddleware, testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_FLAG, fixtureShared } from '@rocketflare/kit-testkit/fixtures/fixture-agents'

// The kit alone, and the kit with one unit (the fixture unit, which declares a flag). Their closed
// sets differ from the app's, so the compiler refuses them where the app's contracts are expected
// (the exact unions); the runtime cases pass them `as never` on purpose. The fixture, not one of
// the app's units: an app may delete any of its own.
const coreOnly = buildKitContracts([] as const) as never
const withUnit = buildKitContracts([fixtureShared] as const) as never
const cfg = loadConfig(createTestEnv())
/** A row turning the fixture unit's flag on for the tenant: only contracts with the unit know it. */
const flagOn = [
  { key: FIXTURE_FLAG, state: 'on', override: true, percentage: null, rolloutUnit: 'tenant' },
] as never

describe('the request contracts', () => {
  function probe(mount: boolean) {
    const app = new Hono<AppEnv>()
    if (mount) app.use('*', contractsMiddleware(kit.contracts))
    app.get('/', c => c.json(contractsOf(c).agents.AGENT_KEYS))
    app.onError(err => new Response(err.name, { status: 500 }))
    return app.request('/')
  }

  it("hands a request the app's contracts object", async () => {
    const res = await probe(true)
    expect(await res.json()).toEqual([...kit.contracts.agents.AGENT_KEYS])
  })

  it('throws on a router mounted without it, never answering an empty registry', async () => {
    const res = await probe(false)
    expect(res.status).toBe(500)
    expect(await res.text()).toBe(new ContractsNotMountedError().name)
  })
})

describe("the test kit's contracts", () => {
  it("are the app's: the test host and the bare-router middleware hand kit.contracts", async () => {
    expect(testHost.contracts).toBe(kit.contracts)
    const app = new Hono<AppEnv>()
    app.use('*', testContractsMiddleware)
    app.get('/', c => c.json(contractsOf(c) === kit.contracts))
    expect(await (await app.request('/')).json()).toBe(true)
  })
})

describe('the consumers read the contracts they are handed', () => {
  const subject = { tenantId: 't', userId: 'u' }

  it("resolves a unit's feature from the contracts holding the unit, and not from a core-only object", async () => {
    const host = (contracts: never) => ({ units: kit.units, contracts })
    expect(await resolveFeatures(cfg, host(withUnit), flagOn, subject)).toContain(FIXTURE_FLAG)
    expect(await resolveFeatures(cfg, host(coreOnly), flagOn, subject)).not.toContain(FIXTURE_FLAG)
  })

  it("accepts a flag key the contracts declare, and 404s one they don't", () => {
    expect(requireFeatureKey(withUnit, FIXTURE_FLAG)).toBe(FIXTURE_FLAG)
    expect(() => requireFeatureKey(coreOnly, FIXTURE_FLAG)).toThrow(/Not found/)
  })

  it("lists a tool context's features from its contracts", () => {
    const features = (contracts: typeof kit.contracts) =>
      stubToolContext({ units: kit.units, contracts }, loadConfig).features
    expect(features(withUnit)).toContain(FIXTURE_FLAG)
    expect(features(coreOnly)).not.toContain(FIXTURE_FLAG)
  })
})
