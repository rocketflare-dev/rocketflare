/**
 * Every surface that builds a person's ability builds the same one: the cookie session (what the
 * browser is sent as `/auth/session.permissions`), an API key (the CLI's too), an MCP access token,
 * an agent run's requester read at execute time and a plugin's `memberCan` — each answering every
 * check exactly as `buildAbility` does for the same membership, for every role the app registers,
 * with and without the platform flag. Holds for any role matrix: what the kit's matrix SAYS is
 * pinned in `tests/kit-only/default-matrix.test.ts` and the kit's own golden.
 *
 * A confined role (`AddedRole.confinedTo`) is refused instead wherever no unit's code may act for
 * it: an API key, a run's requester, `memberCan`, an MCP token. So that case runs in every
 * checkout, the kit's included, an app that confines no role runs this file over its roles plus
 * one fixture role confined to the inbox (`CONFINABLE_KIT_PREFIXES`), as `.claude/skills/rf-how-do-i/roles.md` declares.
 */

import { loadConfig } from '@kit-app/config'
import { kit } from '@kit-app/kit'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { SessionResponse } from '@rocketflare/kit-contracts/identity/auth'
import { ACTIONS, CORE_SUBJECTS } from '@rocketflare/kit-contracts/registry/permissions'
import type { RegisteredRole } from '@rocketflare/kit-contracts/registry/registry'
import { type AddedRoles, buildRoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import { resolveMcpMember } from '@rocketflare/kit-mcp/internal/caller'
import { updateMcpSettings } from '@rocketflare/kit-mcp/internal/settings'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { memberCan } from '@rocketflare/kit-sdk/public'
import {
  bearerHeader,
  createTestApiKey,
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import {
  testContractsMiddleware,
  testDatabaseMiddleware,
  testUnitsMiddleware,
} from '@rocketflare/kit-testkit/fixtures/entry-points'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { appRoleMatrix, withRoleMatrix } from '@rocketflare/kit-testkit/fixtures/roles'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { authMiddleware } from '../../src/http/middleware/auth'
import { configMiddleware } from '../../src/http/middleware/config'
import { requestIdMiddleware, requestLogger } from '../../src/http/middleware/request-logger'
import type { AppEnv } from '../../src/http/types'
import {
  type AppAbility,
  abilityFromPackedRules,
  buildAbility,
  emptyAbility,
  kitRoles,
  packRules,
  withAppRoles,
} from '../../src/permissions/internal'
import { runRequester } from '../../src/permissions/internal/member-ability'
import { roleContractsOf } from '../../src/permissions/roles'

const db = setupTestDatabase()
const env = createTestEnv()
const cfg = { ...loadConfig(env), FEATURES_ENABLED: ['mcp'] }

const SUBJECTS: readonly string[] = [
  ...CORE_SUBJECTS,
  ...kit.contracts.units.flatMap(u => [
    ...((u as { subjects?: readonly string[] }).subjects ?? []),
  ]),
]

type Check = (action: (typeof ACTIONS)[number], subject: never) => boolean | Promise<boolean>
/**
 * Every (subject, action) answer, asked together: `memberCan` reads the membership afresh for each
 * check (that is what it promises), so one after another those reads were most of a case.
 */
async function answers(check: Check): Promise<Record<string, string>> {
  const rows = await Promise.all(
    SUBJECTS.map(async s => {
      const bits = await Promise.all(
        ACTIONS.map(async a => ((await check(a, s as never)) ? '1' : '0'))
      )
      return [s, bits.join('')] as const
    })
  )
  return Object.fromEntries(rows)
}
const of = (ability: AppAbility) => answers((a, s) => ability.can(a, s as never))

/** The fixture's confined role, run when the app confines none: `.claude/skills/rf-how-do-i/roles.md`'s outsider, inbox only. */
const FIXTURE_CONFINED = 'fixtureOutsider'
const APP_CONFINES = kit.contracts.roles.keys.some(
  r => kit.contracts.roles.definitions[r]?.confinedTo != null
)

/**
 * The kit's default matrix (what a package test runs under), with the app's added roles as it
 * declared them and the fixture's confined role beside them.
 */
function withConfinedFixture() {
  const { keys, definitions } = kit.contracts.roles
  const added: Record<string, AddedRoles[string]> = {}
  for (const key of keys) {
    const d = definitions[key]
    if (!d?.like) continue
    added[key] = {
      label: d.label,
      rank: d.rank,
      tone: d.tone,
      invite: d.invite,
      idp: d.idp,
      countsAsMember: d.countsAsMember,
      seesAllRows: d.seesAllRows,
      like: d.like,
      unitGrantsAs: d.unitGrantsAs as never,
      ...(d.confinedTo ? { confinedTo: d.confinedTo } : {}),
    }
  }
  added[FIXTURE_CONFINED] = {
    label: 'Outsider',
    rank: 50,
    like: 'member',
    idp: false,
    countsAsMember: false,
    unitGrantsAs: null,
    confinedTo: ['/api/notifications'],
  }
  return withAppRoles(kitRoles, buildRoleContracts(added))
}
if (!APP_CONFINES) withRoleMatrix(withConfinedFixture)

/** Every role the app registers — the kit's four and any it adds — and the fixture's, if added. */
const ROLES: readonly RegisteredRole[] = [
  ...kit.contracts.roles.keys,
  ...(APP_CONFINES ? [] : [FIXTURE_CONFINED as RegisteredRole]),
]

/** The ability `authMiddleware` built for a Bearer request, packed as the session packs it. */
const probe = new Hono<AppEnv>()
probe.use(
  '*',
  requestIdMiddleware,
  requestLogger(loadConfig),
  configMiddleware(loadConfig),
  testDatabaseMiddleware,
  testUnitsMiddleware,
  testContractsMiddleware,
  authMiddleware
)
probe.get('/ability', c => c.json(packRules(c.get('auth')?.ability ?? emptyAbility())))

async function bearerAbility(key: string): Promise<AppAbility> {
  const res = await request('/ability', { headers: bearerHeader(key) }, { app: probe, env })
  expect(res.status).toBe(200)
  return abilityFromPackedRules(await json(res))
}

async function session(headers: Record<string, string>): Promise<SessionResponse> {
  const res = await request('/auth/session', { headers })
  expect(res.status).toBe(200)
  return json<SessionResponse>(res)
}

describe('one ability per membership, on every surface', () => {
  for (const role of ROLES) {
    for (const isGlobalAdmin of [false, true]) {
      it(`${role}${isGlobalAdmin ? ' with the platform flag' : ''}`, async () => {
        const { user, tenant } = await createTestTenantWithUser(db, role, { isGlobalAdmin })
        const cookie = await createTestSession(db, user.id, tenant.id)
        const viaCookie = await session(sessionCookieHeader(cookie))
        const expected = await of(
          buildAbility(
            { role, isGlobalAdmin, features: viaCookie.features, domainRoles: {} },
            kit.units
          )
        )
        // The browser's ability, rebuilt from what the server sent.
        expect(await of(abilityFromPackedRules(viaCookie.permissions))).toEqual(expected)

        const { key } = await createTestApiKey(db, tenant.id, user.id, { scopes: ['*'] })
        // A confined role (`AddedRole.confinedTo`) is refused outside its paths with a key, unless
        // the platform flag lifts it; an MCP token never carries the flag, so it is refused there.
        const confined = roleContractsOf(appRoleMatrix()).definitions[role]?.confinedTo != null
        if (confined && !isGlobalAdmin) {
          const res = await request('/api/me', { headers: bearerHeader(key) }, { env })
          expect(res.status).toBe(403)
          expect(await json(res)).toMatchObject({ code: ERROR_CODES.roleConfined })
        } else {
          expect(await of(await bearerAbility(key))).toEqual(expected)
        }

        const ctx = { db, config: cfg, env, units: kit.units, contracts: kit.contracts } as never
        if (confined && !isGlobalAdmin) {
          // No unit's code acts for a confined role: a run's requester and `memberCan` refuse it.
          const refusal = { statusCode: 403, code: ERROR_CODES.roleConfined }
          await expect(runRequester(db, cfg, kit, tenant.id, user.id)).rejects.toMatchObject(
            refusal
          )
          await expect(
            memberCan(
              ctx,
              { tenantId: tenant.id, userId: user.id },
              'read',
              'Notification' as never
            )
          ).rejects.toMatchObject(refusal)
        } else {
          const run = await runRequester(db, cfg, kit, tenant.id, user.id)
          // Read at execute time from the membership row, the platform flag as stored. (The
          // answers cover core and unit subjects, never `Feature:` ones, so the config's features
          // do not enter.)
          expect(await answers(run.can)).toEqual(expected)
          expect(
            await answers((a, s) =>
              memberCan(ctx, { tenantId: tenant.id, userId: user.id }, a, s as never)
            )
          ).toEqual(await answers(run.can))
        }

        // An MCP token acts as the member only, never the platform (`isGlobalAdmin: false`).
        await updateMcpSettings(db, tenant.id, user.id, { enabled: true })
        const mcp = resolveMcpMember(db, cfg, {
          units: kit.units,
          contracts: kit.contracts,
          userId: user.id,
          tenantId: tenant.id,
          sessionId: 'mcp:roles',
        })
        if (role === 'support' || confined) {
          await expect(mcp).rejects.toMatchObject({ statusCode: 403 })
        } else {
          const member = await mcp
          if (!member) throw new Error('the MCP member resolved to nothing')
          expect(await of(member.auth.ability)).toEqual(
            await of(
              buildAbility(
                { role, isGlobalAdmin: false, features: member.auth.features, domainRoles: {} },
                kit.units
              )
            )
          )
        }
      })
    }
  }

  it('a global admin with no membership', async () => {
    const user = await createTestUser(db, { isGlobalAdmin: true })
    const cookie = await createTestSession(db, user.id, null)
    const viaCookie = await session(sessionCookieHeader(cookie))
    expect(await of(abilityFromPackedRules(viaCookie.permissions))).toEqual(
      await of(buildAbility({ role: null, isGlobalAdmin: true, features: [] }, kit.units))
    )
  })
})
