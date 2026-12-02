/**
 * Every surface that builds a person's ability builds the same one: the cookie session (what the
 * browser is sent as `/auth/session.permissions`), an API key (the CLI's too), an MCP access token,
 * an agent run's requester read at execute time and a plugin's `memberCan` — each answering every
 * check exactly as `buildAbility` does for the same membership, for every built-in role, with and
 * without the platform flag. Holds for any role matrix: what the matrix SAYS is pinned elsewhere
 * (`tests/config/permissions.test.ts`, and the kit's own golden).
 */
import type { SessionResponse } from '@rocketflare/shared/auth'
import { ACTIONS, CORE_SUBJECTS } from '@rocketflare/shared/kit/permissions'
import type { MembershipRole } from '@rocketflare/shared/tenants'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { authMiddleware } from '@/api/middleware/auth'
import { configMiddleware } from '@/api/middleware/config'
import { requestIdMiddleware, requestLogger } from '@/api/middleware/request-logger'
import { resolveMcpMember } from '@/api/services/mcp/caller'
import { updateMcpSettings } from '@/api/services/mcp/settings'
import { runRequester } from '@/api/services/member-ability'
import type { AppEnv } from '@/api/types'
import { loadConfig } from '@/config'
import { kit } from '@/kit'
import {
  type AppAbility,
  abilityFromPackedRules,
  buildAbility,
  emptyAbility,
  packRules,
} from '@/permissions'
import { memberCan } from '@/plugins/api'
import {
  bearerHeader,
  createTestApiKey,
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  sessionCookieHeader,
} from '../helpers/auth'
import { setupTestDatabase } from '../helpers/db'
import {
  testContractsMiddleware,
  testDatabaseMiddleware,
  testUnitsMiddleware,
} from '../helpers/entry-points'
import { json, request } from '../helpers/request'
import { createTestEnv } from '../mocks/bindings'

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
async function answers(check: Check): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const s of SUBJECTS) {
    let bits = ''
    for (const a of ACTIONS) bits += (await check(a, s as never)) ? '1' : '0'
    out[s] = bits
  }
  return out
}
const of = (ability: AppAbility) => answers((a, s) => ability.can(a, s as never))

const ROLES: MembershipRole[] = ['owner', 'admin', 'member', 'support']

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
        expect(await of(await bearerAbility(key))).toEqual(expected)

        const run = await runRequester(db, cfg, kit.units, kit.contracts, tenant.id, user.id)
        // Read at execute time from the membership row, the platform flag as stored. (The answers
        // cover core and unit subjects, never `Feature:` ones, so the config's features do not enter.)
        expect(await answers(run.can)).toEqual(expected)
        const ctx = { db, config: cfg, env, units: kit.units, contracts: kit.contracts } as never
        expect(
          await answers((a, s) =>
            memberCan(ctx, { tenantId: tenant.id, userId: user.id }, a, s as never)
          )
        ).toEqual(await answers(run.can))

        // An MCP token acts as the member only, never the platform (`isGlobalAdmin: false`).
        await updateMcpSettings(db, tenant.id, user.id, { enabled: true })
        const mcp = resolveMcpMember(db, cfg, {
          units: kit.units,
          contracts: kit.contracts,
          userId: user.id,
          tenantId: tenant.id,
          sessionId: 'mcp:roles',
        })
        if (role === 'support') {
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
