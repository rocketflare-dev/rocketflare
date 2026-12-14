// @vitest-fixture-agents
/**
 * Pins (`packages/kit-testkit/src/internal/pins.ts`): the role decisions every principal OTHER than a page request
 * reads, as each role is answered TODAY — an agent run's requester (its admin flag, its read scope,
 * the units it opens), a plugin's request context and tool context (`isAdmin`, `isUnitAdmin`,
 * `isOwner`, the scope's bypass), an MCP client (who may connect under which policy), who is told
 * an agent is waiting (the run's admins, a unit's admins by grant, the assignees), who may answer
 * an assigned ask, and who may settle a knowledge review item. Accounts: owner, admin, `m1` (a
 * member, the reviewer), `m2` (a member whose group administers the fixture unit), `m3` (a member
 * with no group), `support`, `gaMember` (a global admin holding a member's membership). Recorded
 * on the base before any rule moved; every case is its own test. The units a principal opens are
 * pinned for the fixture's unit only: any other is the app's or a plugin's, and adding or removing
 * one changes no answer here.
 */

import path from 'node:path'
import { loadConfig } from '@kit-app/config'
import { agentRuns, domainGrants, groupMembers, groups, groupTypes } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { contracts } from '@kit-app/shared/contracts'
import { recipientsFor } from '@rocketflare/kit-agents/interrupts/internal/hitl'
import { requestInterrupt } from '@rocketflare/kit-agents/interrupts/internal/interrupts'
import { parkRun } from '@rocketflare/kit-agents/runs/internal/runs'
import type { AgentInterruptSpec } from '@rocketflare/kit-contracts/ai/interrupts'
import { PUBLIC_ACTOR } from '@rocketflare/kit-core/permissions/internal/actor'
import { resolveMcpMember } from '@rocketflare/kit-mcp/internal/caller'
import { updateMcpSettings } from '@rocketflare/kit-mcp/internal/settings'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { toolCtx } from '@rocketflare/kit-sdk/ai'
import { requestCtx } from '@rocketflare/kit-sdk/http'
import {
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import {
  testContractsMiddleware,
  testDatabaseMiddleware,
  testHost,
  testUnitsMiddleware,
} from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import {
  seedDocument,
  seedEntity,
  seedFact,
} from '@rocketflare/kit-testkit/fixtures/knowledge-facts'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { pinFile } from '@rocketflare/kit-testkit/internal/pins'
import { Hono } from 'hono'
import { afterAll, beforeAll, describe, it } from 'vitest'
import { setTenantOverride } from '../../src/features/internal/features'
import { authMiddleware } from '../../src/http/middleware/auth'
import { configMiddleware } from '../../src/http/middleware/config'
import { errorHandler } from '../../src/http/middleware/error-handler'
import { requestIdMiddleware, requestLogger } from '../../src/http/middleware/request-logger'
import type { AppEnv } from '../../src/http/types'
import type { MembershipRole } from '../../src/org/internal/tables/tenant-users'
import { kitRoles } from '../../src/permissions/internal'
import { accessScopeOf } from '../../src/permissions/internal/access'
import { runRequester } from '../../src/permissions/internal/member-ability'

const db = setupTestDatabase()
const env = createTestEnv()
const cfg = loadConfig(env)
const pins = pinFile(path.join(import.meta.dirname, '__pins__'), 'role-rules-principals')
afterAll(() => pins.save())

const ACCOUNTS = ['owner', 'admin', 'm1', 'm2', 'm3', 'support', 'gaMember'] as const
type Account = (typeof ACCOUNTS)[number]
const ROLE: Record<Account, MembershipRole> = {
  owner: 'owner',
  admin: 'admin',
  m1: 'member',
  m2: 'member',
  m3: 'member',
  support: 'support',
  gaMember: 'member',
}

/** The units this file's answers are about: the fixture's. Any other unit is the app's or a plugin's. */
const OWN_UNITS: ReadonlySet<string> = new Set(['fixture'])
const ownUnits = (domains: readonly string[] | null | undefined) =>
  (domains ?? []).filter(d => OWN_UNITS.has(d)).sort()

let tenantId: string
const ids = {} as Record<Account, string>
const cookies = {} as Record<Account, Record<string, string>>
const label = (id: string | null) =>
  (Object.entries(ids).find(([, v]) => v === id)?.[0] ?? (id ? 'other' : null)) as string | null
let groupIn = ''

beforeAll(async () => {
  tenantId = (await createTestTenant(db)).id
  for (const who of ACCOUNTS) {
    const user = await createTestUser(db, {
      isGlobalAdmin: who === 'support' || who === 'gaMember',
    })
    await linkUserToTenant(db, user.id, tenantId, ROLE[who])
    ids[who] = user.id
    cookies[who] = sessionCookieHeader(await createTestSession(db, user.id, tenantId))
  }
  const [type] = await db.insert(groupTypes).values({ tenantId, name: 'Department' }).returning()
  const [g] = await db
    .insert(groups)
    .values({ tenantId, groupTypeId: type?.id ?? '', name: 'fixture admins' })
    .returning()
  groupIn = g?.id ?? ''
  await db.insert(groupMembers).values({ tenantId, groupId: groupIn, userId: ids.m2 })
  await db
    .insert(domainGrants)
    .values({ tenantId, domain: 'fixture', groupId: groupIn, role: 'admin' })
  await setTenantOverride(db, contracts, 'knowledge-facts', tenantId, true, ids.owner)
})

function each(name: string, observe: (who: Account) => Promise<unknown>) {
  describe(name, () => {
    for (const who of ACCOUNTS) {
      it(who, async () => pins.check(`${name} · ${who}`, await observe(who)))
    }
  })
}

// ---- An agent run's requester, and a plugin tool's context built from it ----------------------

each('runRequester', async who => {
  const r = await runRequester(db, cfg, testHost, tenantId, ids[who])
  return {
    isAdmin: r.requester?.isAdmin ?? null,
    bypass: r.scope.bypass,
    domains: ownUnits(r.scope.domains),
    domainRoles: r.requester?.domainRoles ?? null,
  }
})

each('toolCtx in the fixture unit', async who => {
  const r = await runRequester(db, cfg, testHost, tenantId, ids[who])
  const ctx = toolCtx({
    db,
    cfg,
    env,
    platform: testPlatform(env),
    units: testHost.units,
    contracts: testHost.contracts,
    actor: PUBLIC_ACTOR,
    scope: r.scope,
    can: r.can,
    requester: r.requester,
    unitId: 'fixture',
  } as never)
  return { unitRole: ctx.unitRole, isUnitAdmin: ctx.isUnitAdmin }
})

// ---- A plugin's request context, through the real middleware, inside the fixture unit ---------

const probe = new Hono<AppEnv>()
probe.onError(errorHandler)
probe.use(
  '*',
  requestIdMiddleware,
  requestLogger(loadConfig),
  configMiddleware(loadConfig),
  testDatabaseMiddleware,
  testUnitsMiddleware,
  testContractsMiddleware
)
probe.use('/probe', authMiddleware)
probe.use('/probe', async (c, next) => {
  c.set('unitId', 'fixture')
  await next()
})
probe.get('/probe', c => {
  const ctx = requestCtx(c)
  return c.json({
    role: ctx.role,
    isAdmin: ctx.isAdmin,
    unitRole: ctx.unitRole,
    isUnitAdmin: ctx.isUnitAdmin,
    isOwner: ctx.isOwner,
    isGlobalAdmin: ctx.isGlobalAdmin,
    bypass: ctx.scope.bypass,
  })
})

each('requestCtx in the fixture unit', async who => {
  const res = await request('/probe', { headers: cookies[who] }, { app: probe, env })
  return { status: res.status, ...((await res.json()) as object) }
})

// ---- MCP: who may connect, per policy --------------------------------------------------------

for (const policy of ['everyone', 'admins', 'groups'] as const) {
  each(`MCP connect under ${policy}`, async who => {
    await updateMcpSettings(db, tenantId, ids.owner, {
      enabled: true,
      connectPolicy: policy,
      connectGroupIds: policy === 'groups' ? [groupIn] : [],
    })
    try {
      const member = await resolveMcpMember(
        db,
        { ...cfg, FEATURES_ENABLED: ['mcp'] },
        {
          units: kit.units,
          contracts: kit.contracts,
          userId: ids[who],
          tenantId,
          sessionId: `mcp:${who}`,
        }
      )
      return member
        ? {
            ok: true,
            role: member.role,
            bypass: accessScopeOf(member.auth).bypass,
            domains: ownUnits(member.auth.domains),
          }
        : { ok: null }
    } catch (err) {
      return { refused: (err as { code?: string }).code ?? String(err) }
    }
  })
}

// ---- Who is told a run is waiting ------------------------------------------------------------

async function run(requestedBy: Account | null, domain = 'fixture') {
  const [row] = await db
    .insert(agentRuns)
    .values({
      tenantId,
      agentKey: FIXTURE_AGENT,
      status: 'running',
      input: { text: 'x' },
      requestedByUserId: requestedBy ? ids[requestedBy] : null,
      domain,
    })
    .returning()
  if (!row) throw new Error('no run')
  return row
}

describe('who is told an ask is waiting', () => {
  const asks: Record<string, AgentInterruptSpec> = {
    unassigned: { kind: 'approval', message: 'Go?' },
    assignedM3: { kind: 'approval', message: 'Go?', assignees: { userIds: [], groupIds: [] } },
  }
  for (const requestedBy of ['m1', null] as const) {
    for (const domain of ['fixture', 'core']) {
      for (const approvers of ['requester', 'admin'] as const) {
        for (const kind of Object.keys(asks)) {
          const name = `run by ${requestedBy ?? 'nobody'} in ${domain}, approvers ${approvers}, ${kind}`
          it(name, async () => {
            const r = await run(requestedBy, domain)
            const spec: AgentInterruptSpec =
              kind === 'assignedM3'
                ? {
                    kind: 'approval',
                    message: 'Go?',
                    assignees: { userIds: [ids.m3], groupIds: [] },
                  }
                : { kind: 'approval', message: 'Go?' }
            const ask = await requestInterrupt(db, { tenantId, runId: r.id, key: 'k', spec })
            const to = await recipientsFor(db, r, approvers, ask, kitRoles)
            pins.check(name, to.map(label).sort())
          })
        }
      }
    }
  }
})

// ---- An assigned ask: who may answer it ------------------------------------------------------

each('answer an ask assigned to m3, on the owner’s run', async who => {
  const r = await run('owner')
  const ask = await requestInterrupt(db, {
    tenantId,
    runId: r.id,
    key: 'assigned',
    spec: { kind: 'approval', message: 'Go?', assignees: { userIds: [ids.m3], groupIds: [] } },
  })
  await parkRun(db, tenantId, r.id)
  const res = await request(
    `/api/agents/runs/${r.id}/interrupts/${ask.id}`,
    { method: 'POST', headers: cookies[who] },
    { env, json: { status: 'resolved' } }
  )
  return res.status
})

each('answer an ask assigned to the fixture admins group, on m3’s run', async who => {
  const r = await run('m3')
  const ask = await requestInterrupt(db, {
    tenantId,
    runId: r.id,
    key: 'assigned',
    spec: { kind: 'approval', message: 'Go?', assignees: { userIds: [], groupIds: [groupIn] } },
  })
  await parkRun(db, tenantId, r.id)
  const res = await request(
    `/api/agents/runs/${r.id}/interrupts/${ask.id}`,
    { method: 'POST', headers: cookies[who] },
    { env, json: { status: 'resolved' } }
  )
  return res.status
})

// ---- Knowledge review: whose items one may settle, and which one lists -----------------------

async function reviewItems() {
  const doc = await seedDocument(db, { tenantId, title: 'contract', ownerUserId: ids.m1 })
  const entity = await seedEntity(db, { tenantId, name: `Acme ${Math.random()}` })
  const mine = await seedFact(db, {
    tenantId,
    entityId: entity.id,
    documentId: doc.id,
    value: 1,
    state: 'unconfirmed',
    reviewerUserId: ids.m1,
  })
  const nobody = await seedFact(db, {
    tenantId,
    entityId: entity.id,
    documentId: doc.id,
    key: 'other_key',
    value: 2,
    state: 'unconfirmed',
    reviewerUserId: null,
  })
  return { mine: mine.id, nobody: nobody.id }
}

each('confirm a review item (m1’s, then nobody’s)', async who => {
  const items = await reviewItems()
  const out: Record<string, unknown> = {}
  for (const [name, id] of Object.entries(items)) {
    const res = await request(
      `/api/knowledge/facts/${id}/review`,
      { method: 'POST', headers: cookies[who] },
      { env, json: { action: 'confirm' } }
    )
    out[name] = res.status
  }
  return out
})

each('the review list: whose items, and mine=true', async who => {
  const items = await reviewItems()
  const names = new Map(Object.entries(items).map(([k, v]) => [v, k]))
  const out: Record<string, unknown> = {}
  for (const q of ['', '&mine=true']) {
    const res = await request(
      `/api/knowledge/review?pageSize=100${q}`,
      { headers: cookies[who] },
      { env }
    )
    const body = (await res.json()) as { items?: { fact?: { id: string } }[] }
    out[q || 'all'] =
      res.status === 200
        ? (body.items ?? [])
            .map(i => names.get(i.fact?.id ?? ''))
            .filter(Boolean)
            .sort()
        : res.status
  }
  return out
})
