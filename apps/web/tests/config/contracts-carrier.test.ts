/**
 * The contracts carrier on the server: a request reads the app's contracts from
 * `contractsMiddleware` (`contractsOf(c)`), never from the composers, and a router mounted without
 * it throws rather than answering an empty registry. The consumers answer from the contracts they
 * are HANDED: a contracts object built from fewer units knows fewer flags, agents and job types.
 */
import { buildKitContracts } from '@rocketflare/shared/kit/contracts'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import {
  ContractsNotMountedError,
  contractsMiddleware,
  contractsOf,
} from '@/api/middleware/contracts'
import { requireFeatureKey } from '@/api/services/admin-console'
import { stubToolContext } from '@/api/services/ai/tools/egress'
import type { AppEnv } from '@/api/types'
import { loadConfig } from '@/config'
import { kit } from '@/kit'
import { resolveFeatures } from '@/permissions/features'
import { testContractsMiddleware, testHost } from '../helpers/entry-points'
import { createTestEnv } from '../mocks/bindings'

// The kit alone. Its closed sets are narrower than the app's, so the compiler refuses it where the
// app's contracts are expected (the exact unions); the runtime cases pass it `as never` on purpose.
const coreOnly = buildKitContracts([] as const) as never
const cfg = loadConfig(createTestEnv())
/** A row turning `example-hr` on for the tenant: the feature exists only in the app's contracts. */
const hrOn = [
  { key: 'example-hr', state: 'on', override: true, percentage: null, rolloutUnit: 'tenant' },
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

  it("resolves a unit's feature from the app's contracts, and not from a core-only object", async () => {
    expect(await resolveFeatures(cfg, kit, hrOn, subject)).toContain('example-hr')
    expect(
      await resolveFeatures(cfg, { units: kit.units, contracts: coreOnly }, hrOn, subject)
    ).not.toContain('example-hr')
  })

  it("accepts a flag key the contracts declare, and 404s one they don't", () => {
    expect(requireFeatureKey(kit.contracts, 'example-hr')).toBe('example-hr')
    expect(() => requireFeatureKey(coreOnly, 'example-hr')).toThrow(/Not found/)
  })

  it("lists a tool context's features from its contracts", () => {
    const features = (contracts: typeof kit.contracts) =>
      stubToolContext({ units: kit.units, contracts }, loadConfig).features
    expect(features(kit.contracts)).toContain('example-hr')
    expect(features(coreOnly)).not.toContain('example-hr')
  })
})
