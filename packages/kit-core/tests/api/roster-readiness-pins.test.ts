/**
 * What the roster shows each role, field by field, and who may read AI readiness — pinned for
 * every role and principal BEFORE the roster became subject to field rules (`permittedFieldsOf`
 * on `read TenantMember`) and readiness gained a chat-only half. Recorded on that code
 * (`PINS_OUT=<file>` writes what a run observes); it must pass unchanged on the default matrix.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  bearerHeader,
  createTestApiKey,
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import { beforeAll, describe, expect, it } from 'vitest'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

const db = setupTestDatabase()
const env = createTestEnv()

const ACCOUNTS = ['owner', 'admin', 'member', 'support', 'gaMember', 'gaNone'] as const
type Account = (typeof ACCOUNTS)[number]
type Principal = 'cookie' | 'key'

const headers: Record<Principal, Partial<Record<Account, Record<string, string>>>> = {
  cookie: {},
  key: {},
}
const accountOf = new Map<string, string>()

beforeAll(async () => {
  const tenant = await createTestTenant(db)
  const roleOf: Record<Account, 'owner' | 'admin' | 'member' | 'support' | null> = {
    owner: 'owner',
    admin: 'admin',
    member: 'member',
    support: 'support',
    gaMember: 'member',
    gaNone: null,
  }
  let inviter: string | null = null
  for (const account of ACCOUNTS) {
    const ga = account === 'support' || account === 'gaMember' || account === 'gaNone'
    const user = await createTestUser(db, {
      isGlobalAdmin: ga,
      name: `Person ${account}`,
      email: `${account}.${tenant.id.slice(0, 8)}@example.test`,
      lastLoginAt: account === 'member' ? null : new Date('2026-11-30T10:00:00Z'),
    })
    accountOf.set(user.id, account)
    const role = roleOf[account]
    if (role) {
      await linkUserToTenant(db, user.id, tenant.id, role, inviter)
      inviter ??= user.id
      headers.key[account] = bearerHeader((await createTestApiKey(db, tenant.id, user.id)).key)
    }
    headers.cookie[account] = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
  }
})

const EXPECTED: Record<string, unknown> = JSON.parse(
  readFileSync(path.join(import.meta.dirname, 'fixtures/roster-readiness-pins.json'), 'utf8')
)

/** A roster row with ids as account names and the join time as its presence. */
function normalise(row: Record<string, unknown>) {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(row)) {
    if (k === 'userId' || k === 'invitedByUserId')
      out[k] = v === null ? null : accountOf.get(String(v))
    else if (k === 'joinedAt') out[k] = typeof v
    else if (k === 'email') out[k] = String(v).split('.')[0]
    else out[k] = v
  }
  return { keys: Object.keys(row), row: out }
}

async function observe(account: Account, principal: Principal) {
  const h = headers[principal][account]
  if (!h) return 'no credential'
  const roster = await request('/api/members?pageSize=100', { headers: h }, { env })
  const readiness = await request('/api/ai/config/readiness', { headers: h }, { env })
  return {
    roster:
      roster.status === 200
        ? (await json<{ items: Record<string, unknown>[]; total: number }>(roster)).items.map(
            normalise
          )
        : roster.status,
    readiness: { status: readiness.status, body: await json(readiness) },
  }
}

// One test per account and principal, in this order: the cases share the organisation, and each
// stays far inside the test limit where one test over all of them did not.
describe('the roster and AI readiness, every role and principal (pinned before field rules)', () => {
  const got: Record<string, unknown> = {}
  const pin = (name: string, observed: unknown) => {
    got[name] = observed
    expect(observed, name).toEqual(EXPECTED[name])
  }

  for (const account of ACCOUNTS) {
    for (const principal of ['cookie', 'key'] as const) {
      it(`${account} by ${principal} answers exactly as recorded`, async () => {
        pin(`${account}|${principal}`, await observe(account, principal))
      })
    }
  }
  it('covers every recorded case, in the recorded order', () => {
    if (process.env.PINS_OUT) writeFileSync(process.env.PINS_OUT, JSON.stringify(got, null, 2))
    expect(Object.keys(got)).toEqual(Object.keys(EXPECTED))
  })
})
