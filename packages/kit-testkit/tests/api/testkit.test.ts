/**
 * The test kit's own contract.
 *
 * Two things are worth pinning here and nothing else is. **The builders refuse a `db` the
 * integration harness did not hand out** — the rule the whole of `@testkit/unit` exists to enforce,
 * and the one that stops a fake-context test being written where an isolation proof was needed. And
 * **the fake `RequestCtx` answers permissions through the REAL ability**, including the grants
 * installed plugins merged into it, because a builder whose authorisation answers were its own
 * would be a fake that disagrees with the app precisely where it matters.
 *
 * It lives in the `api` project because that is where a real handle exists; the alias wiring itself
 * is pinned by `tests/config/testkit-alias.test.ts`, which needs no database.
 */

import { buildRoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import {
  actorRef,
  kitRoles,
  withAppRoles,
  withCells,
} from '@rocketflare/kit-core/permissions/internal'
import { instanceOf } from '@rocketflare/kit-core/permissions/internal/subjects'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import {
  createTestEnv,
  setupTestDatabase,
  stubs,
  withKitDefaultRoles,
  withRoleMatrix,
} from '../../src/integration'
import {
  makeAgentToolContext,
  makeCronCtx,
  makeJobCtx,
  makeRequestCtx,
  makeToolCtx,
  makeWorkflowCtx,
} from '../../src/unit'
import { describe, expect, it } from 'vitest'

const db = setupTestDatabase()
// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()
const TENANT = '11111111-1111-4111-8111-111111111111'
const GROUP = '22222222-2222-4222-8222-222222222222'

/** Everything a context builder takes, minus the handle under test. */
const base = { tenantId: TENANT }

describe('a builder refuses a db the harness did not hand out', () => {
  // The shape a fake would have: enough methods to look right, and no connection behind any of
  // them. This is exactly the object the rule exists to catch.
  const fake = { select: () => [], insert: () => [], execute: async () => [] } as never

  it('names the builder, the reason and the edit', () => {
    expect(() => makeRequestCtx({ ...base, db: fake })).toThrow(
      /makeRequestCtx\(\{ db \}\) was given a handle the integration harness did not hand out/
    )
    expect(() => makeRequestCtx({ ...base, db: fake })).toThrow(
      /import \{ setupTestDatabase \} from '@testkit\/integration'/
    )
  })

  it('refuses one for every builder, not just the request one', () => {
    expect(() => makeJobCtx({ db: fake })).toThrow(/makeJobCtx/)
    expect(() => makeToolCtx({ ...base, db: fake })).toThrow(/makeToolCtx/)
    expect(() => makeWorkflowCtx({ db: fake })).toThrow(/makeWorkflowCtx/)
  })

  it('accepts the handle setupTestDatabase returned', () => {
    expect(() => makeRequestCtx({ ...base, db })).not.toThrow()
  })
})

describe('the fake request context', () => {
  it('answers guard and can through the real ability', () => {
    const member = makeRequestCtx({ ...base, db, role: 'member' })
    const owner = makeRequestCtx({ ...base, db, role: 'owner' })

    expect(member.can('read', 'Tenant')).toBe(true)
    expect(member.can('manage', 'Tenant')).toBe(false)
    expect(() => member.guard('manage', 'Tenant')).toThrow()
    expect(() => owner.guard('manage', 'Tenant')).not.toThrow()
  })

  it('reads features from the ARRAY, never from the ability', () => {
    // A global admin holds `manage all`, which in CASL covers `access` on every `Feature:` subject.
    // `hasFeature` must still answer no — that disagreement is the incident in CONCEPTS §15.
    const admin = makeRequestCtx({ ...base, db, isGlobalAdmin: true, features: [] })
    expect(admin.can('manage', 'Tenant')).toBe(true)
    expect(admin.hasFeature('anything')).toBe(false)
    expect(makeRequestCtx({ ...base, db, features: ['x'] }).hasFeature('x')).toBe(true)
  })

  it('defers rather than awaiting, and settles on demand', async () => {
    const ctx = makeRequestCtx({ ...base, db })
    let ran = false
    ctx.defer(async () => {
      ran = true
    })
    expect(ran, 'deferred work must not run on the response path').toBe(false)
    await ctx.settle()
    expect(ran).toBe(true)
  })

  it('enqueues onto the real binding, so stubs(env) sees it', async () => {
    const env = createTestEnv()
    const ctx = makeRequestCtx({ ...base, db, env })
    await ctx.enqueue({
      type: 'activity.record',
      payload: { tenantId: TENANT, type: 'note.created', subjectType: 'ExampleNote' },
    })
    expect(stubs(env).queue.messages).toHaveLength(1)
  })

  it('carries the reader’s groups WITH their type names, and the ids agree', () => {
    // `scope` carries ids, which is all a predicate needs; anything narrowing or labelling by group
    // TYPE needs the names, and re-resolving them is a query per request for rows the session
    // already resolved. Taking the ids FROM the refs is what stops the two halves disagreeing.
    const ctx = makeRequestCtx({
      ...base,
      db,
      role: 'member',
      groups: [{ id: GROUP, name: 'Finance', typeName: 'Department' }],
    })
    expect(ctx.groups.map(g => g.typeName)).toEqual(['Department'])
    expect(ctx.scope.groupIds).toEqual([GROUP])
    expect(ctx.detached().groups).toEqual(ctx.groups)
    expect(makeRequestCtx({ ...base, db }).groups).toEqual([])
  })

  it('is a 404 for a param that is not a UUID — never a database error', () => {
    const ctx = makeRequestCtx({ ...base, db, params: { id: 'not-a-uuid' } })
    expect(() => ctx.uuid('id')).toThrow(/Not found/)
    expect(makeRequestCtx({ ...base, db, params: { id: TENANT } }).uuid('id')).toBe(TENANT)
  })
})

describe('the background and run contexts', () => {
  it('give a job no ambient tenant — a job’s tenant is in its payload', () => {
    const ctx = makeJobCtx({ db })
    expect('tenantId' in ctx).toBe(false)
  })

  it('bind a tool to a scope rather than to a bare tenant id', () => {
    const ctx = makeToolCtx({ ...base, db, userId: null })
    expect(ctx.scope.tenantId).toBe(TENANT)
    expect(ctx.tenantId).toBe(TENANT)
  })

  it('refuse a repeated workflow step name, which the platform would silently replay', async () => {
    const ctx = makeWorkflowCtx({ db })
    await ctx.step('sync#0', async () => ({ ok: true }))
    // Thrown SYNCHRONOUSLY, before any promise exists: the guard runs when the step is ASKED for,
    // which is what makes it a programming error rather than a step failure the platform retries.
    expect(() => ctx.step('sync#0', async () => ({ ok: true }))).toThrow(
      /has already run in this instance/
    )
    expect(ctx.recorded.names).toEqual(['sync#0'])
  })
})

describe('who a built context acts for, and at which role', () => {
  const ME = '33333333-3333-4333-8333-333333333333'
  const OTHER = '44444444-4444-4444-8444-444444444444'
  /** A run record, as a route checks one (`can(action, instance)`). */
  const run = (requestedByUserId: string) =>
    instanceOf('AgentRun', { agentKey: 'any', requestedByUserId, domain: 'core' }) as never

  it('a request acts for its person, through the session or the key, at the role given', () => {
    const session = makeRequestCtx({ ...base, db, userId: ME, role: 'member' })
    expect(session.actor).toMatchObject({
      kind: 'person',
      via: 'session',
      userId: ME,
      role: 'member',
    })
    const key = makeRequestCtx({ ...base, db, userId: ME, apiKeyId: 'k' })
    expect(key.actor).toMatchObject({ kind: 'person', via: 'apiKey', role: 'owner' })
  })

  it("a request's conditional rule names its person: their own run, never another's", () => {
    const member = makeRequestCtx({ ...base, db, userId: ME, role: 'member' })
    expect(member.can('update', run(ME))).toBe(true)
    expect(member.can('update', run(OTHER))).toBe(false)
  })

  it('a background context acts as a unit: kit-core by default, the one named by `unit`', () => {
    expect(makeJobCtx({ db }).actor).toEqual({ kind: 'system', unit: KIT_UNIT_IDS.core })
    expect(makeCronCtx({ db, unit: 'inbox' }).actor).toEqual({ kind: 'system', unit: 'inbox' })
  })

  it("a tool acts for the run's requester, else its unit; `role` answers `can` from the matrix", () => {
    expect(makeAgentToolContext({ ...base, db, userId: null }).actor).toEqual({
      kind: 'system',
      unit: KIT_UNIT_IDS.core,
    })
    const ctx = makeAgentToolContext({ ...base, db, userId: ME, role: 'member' })
    expect(ctx.actor).toMatchObject({ kind: 'person', via: 'runRequester', userId: ME })
    expect(ctx.can?.('update', run(ME))).toBe(true)
    expect(ctx.can?.('update', run(OTHER))).toBe(false)
    expect(ctx.can?.('manage', 'ApiKey')).toBe(false)
    // An explicit actor wins; with no role and no `can`, every check is false (as before).
    const actor = { kind: 'system', unit: 'inbox' } as never
    expect(makeToolCtx({ ...base, db, actor }).can('read', 'Tenant')).toBe(false)
  })

  describe('at a role the app adds', () => {
    // An app that declares `fixtureAuditor` (APP_ROLES) and gives it the AgentRun cell below.
    withRoleMatrix(() =>
      withCells(
        withAppRoles(
          kitRoles,
          buildRoleContracts({ fixtureAuditor: { label: 'Auditor', rank: 120, like: 'member' } })
        ),
        'fixtureAuditor',
        {
          AgentRun: [
            { actions: ['read'] },
            { actions: ['update'], when: { requestedByUserId: actorRef('userId') } },
          ],
        }
      )
    )

    it('every maker takes it and answers from its cells', () => {
      const role = 'fixtureAuditor' as never
      const req = makeRequestCtx({ ...base, db, userId: ME, role })
      expect(req.can('read', run(OTHER))).toBe(true)
      expect(req.can('update', run(OTHER))).toBe(false)
      expect(req.can('update', run(ME))).toBe(true)
      expect(req.isAdmin).toBe(false)
      const tool = makeAgentToolContext({ ...base, db, userId: ME, role })
      expect(tool.can?.('read', run(OTHER))).toBe(true)
      expect(tool.can?.('delete', run(ME))).toBe(false)
    })
  })
})
