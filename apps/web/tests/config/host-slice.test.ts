/**
 * One carrier for the app's units and contracts (`HostSlice<K>`, `platform/host.ts`): a kit
 * function reading both takes one `host`, and every context that already carries the two members
 * is one as it stands. The `expectTypeOf` and `@ts-expect-error` lines are checked by
 * `pnpm typecheck`: a host whose contracts lack the units, or were built from fewer units than the
 * app's, does not compile; nor does the unit list alone where features are read. On a request
 * `hostOf(c)` hands both from the request, the same objects `unitsOf(c)` and `contractsOf(c)` hand.
 * A kit-ai function (`enqueueKnowledgeExtraction`) is held the same way: the kit or a job's context
 * is its host, the contracts alone or the units alone are not.
 */

import type { AgentRunDeps } from '@rocketflare/kit-agents/runtime/internal/agent-run-body'
import type { AiConfig } from '@rocketflare/kit-ai/config'
import type { AiKnowledgeDatabase } from '@rocketflare/kit-ai/knowledge/internal/database'
import { buildKitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import type { CoreConfig } from '@rocketflare/kit-core/config'
import type { KitDatabase } from '@rocketflare/kit-core/db/client'
import { tenantFeatures } from '@rocketflare/kit-core/features/internal/features'
import { contractsMiddleware, contractsOf } from '@rocketflare/kit-core/http/middleware/contracts'
import { hostOf } from '@rocketflare/kit-core/http/middleware/host'
import { unitsMiddleware, unitsOf } from '@rocketflare/kit-core/http/middleware/units'
import type { AppEnv } from '@rocketflare/kit-core/http/types'
import type { MagicLinkDeps } from '@rocketflare/kit-core/identity/sign-in/magic-link-sign-in'
import type { JobContext } from '@rocketflare/kit-core/jobs/internal/consumer'
import type { TaskContext } from '@rocketflare/kit-core/jobs/internal/scheduled'
import type { CreateTenantForUserInput } from '@rocketflare/kit-core/org/internal/tenant-creation'
import type { CoreHost, HostSlice } from '@rocketflare/kit-core/platform/host'
import type { PluginContext } from '@rocketflare/kit-sdk/types'
import { Hono } from 'hono'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { kit } from '@/kit'
import { enqueueKnowledgeExtraction } from '../../../../packages/kit-ai/src/knowledge/facts/enqueue'

declare const db: KitDatabase
declare const cfg: CoreConfig
declare const aiDb: AiKnowledgeDatabase
declare const aiCfg: AiConfig
declare const job: JobContext
const input = { tenantId: 't', documentId: 'd', contentHash: null }

describe('a host slice, as types', () => {
  it('is what every carrier of both lists already is', () => {
    expectTypeOf(kit).toExtend<HostSlice<'features'>>()
    expectTypeOf<JobContext>().toExtend<HostSlice<'features'>>()
    expectTypeOf<PluginContext>().toExtend<HostSlice<'features'>>()
    expectTypeOf<TaskContext>().toExtend<HostSlice<'features'>>()
    expectTypeOf<MagicLinkDeps>().toExtend<HostSlice<'features'>>()
    expectTypeOf<CreateTenantForUserInput>().toExtend<HostSlice<'features'>>()
    expectTypeOf<AgentRunDeps>().toExtend<HostSlice<'features' | 'jobs' | 'agents'>>()
    expectTypeOf<CoreHost>().toExtend<HostSlice<'features' | 'jobs' | 'agents' | 'realtime'>>()
    expectTypeOf<ReturnType<typeof hostOf>>().toEqualTypeOf<CoreHost>()
  })

  it('refuses contracts without their units', () => {
    const { units: _units, ...withoutUnits } = kit.contracts
    // @ts-expect-error contracts with no `units` member: nothing ties them to the app's tuple
    const host: HostSlice<'features'> = { units: kit.units, contracts: withoutUnits }
    expect(host).toBeDefined()
  })

  it("refuses contracts built from fewer units than the app's", () => {
    const coreOnly = buildKitContracts([] as const)
    // @ts-expect-error the kit's own contracts: a narrower unit tuple, a narrower flag registry
    const host: HostSlice<'features'> = { units: kit.units, contracts: coreOnly }
    expect(host).toBeDefined()
  })

  it('refuses the unit list alone where features are read', () => {
    // @ts-expect-error the units are not a host: the flag registry is missing
    void (() => tenantFeatures(db, cfg, kit.units, 't'))
    // @ts-expect-error nor is an object carrying the units only
    const host: HostSlice<'features'> = { units: kit.units }
    expect(host).toBeDefined()
  })

  it('names the contract parts a function may read, and no others', () => {
    const read = (host: HostSlice<'features'>) => {
      // @ts-expect-error `jobs` is not in a `HostSlice<'features'>`
      return [host.contracts.features, host.contracts.units, host.contracts.jobs]
    }
    expect(read).toBeTypeOf('function')
  })
})

describe('a kit-ai function takes one host (enqueueKnowledgeExtraction)', () => {
  it('accepts the kit', () => {
    expect(() => enqueueKnowledgeExtraction(aiDb, aiCfg, null, kit, input)).toBeTypeOf('function')
  })

  it("accepts a job's context", () => {
    expect(() => enqueueKnowledgeExtraction(aiDb, aiCfg, null, job, input)).toBeTypeOf('function')
  })

  it('refuses a contracts slice without the units', () => {
    expect(() =>
      // @ts-expect-error the contracts alone are not a host: the unit list is missing
      enqueueKnowledgeExtraction(aiDb, aiCfg, null, { contracts: kit.contracts }, input)
    ).toBeTypeOf('function')
  })

  it('refuses the units alone', () => {
    expect(() =>
      // @ts-expect-error the units are not a host: the flag registry is missing
      enqueueKnowledgeExtraction(aiDb, aiCfg, null, kit.units, input)
    ).toBeTypeOf('function')
  })
})

describe('hostOf(c)', () => {
  function probe(mount: { units: boolean; contracts: boolean }, path = '/') {
    const app = new Hono<AppEnv>()
    if (mount.units) app.use('*', unitsMiddleware(kit.units))
    if (mount.contracts) app.use('*', contractsMiddleware(kit.contracts))
    app.get('/', c => {
      const host = hostOf(c)
      return c.json({
        units: host.units === unitsOf(c) && host.units === kit.units,
        contracts: host.contracts === contractsOf(c) && host.contracts === kit.contracts,
      })
    })
    // Only `hostOf` reads the request here, so a missing middleware is ITS throw.
    app.get('/host', c => {
      hostOf(c)
      return c.json({ ok: true })
    })
    app.onError(err => new Response(err.name, { status: 500 }))
    return app.request(path)
  }

  it("hands the request's own units and contracts, both from the app", async () => {
    const res = await probe({ units: true, contracts: true })
    expect(await res.json()).toEqual({ units: true, contracts: true })
  })

  it('throws on a router mounted without either middleware', async () => {
    const noUnits = await probe({ units: false, contracts: true }, '/host')
    expect([noUnits.status, await noUnits.text()]).toEqual([500, 'UnitsNotMountedError'])
    const noContracts = await probe({ units: true, contracts: false }, '/host')
    expect([noContracts.status, await noContracts.text()]).toEqual([
      500,
      'ContractsNotMountedError',
    ])
  })
})
