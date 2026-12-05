/**
 * Auth fixtures: users, tenants, memberships, sessions and API keys inserted the way
 * production writes them — credentials stored as `hashToken(raw)`, the raw value returned for the
 * request. Every factory suffixes `uniqueId()` so parallel files never collide, and rows are left
 * behind on purpose (see .claude/rules/kit/testing.md — no per-file truncation).
 */

import type { RegisteredRole } from '@rocketflare/kit-contracts/registry/registry'
import { apiKeyPrefix, generateApiKey, hashToken } from '@rocketflare/kit-core/crypto/internal/hash'
import { randomToken } from '@rocketflare/kit-core/crypto/internal/ids'
import type { KitDatabase } from '@rocketflare/kit-core/db/client'
import { setTenantOverride } from '@rocketflare/kit-core/features/internal/features'
import { SESSION_COOKIE_NAME } from '@rocketflare/kit-core/identity/sessions/cookies'
import {
  apiKeys,
  type NewApiKey,
  type NewTenant,
  type NewUser,
  teamInvitations,
  tenants,
  tenantUsers,
  userSessions,
  users,
} from '@rocketflare/kit-core/schema'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { testHost } from './entry-points'
import { testApp } from './test-app'

/** The session cookie's name — the auth module's export, re-exported for test convenience. */
export { SESSION_COOKIE_NAME }

/**
 * Unique suffix for parallel-safe fixtures, and SLUG-SAFE: lower-case letters and digits around one
 * hyphen, so `test-org-${uniqueId()}` passes the kit's own `SLUG_RE` (and `slugify` leaves it as
 * it is). It used to join with `_` and keep base64url's `_`, so a factory tenant's slug failed a
 * validated request for a reason that had nothing to do with the test.
 */
export function uniqueId(): string {
  const random = randomToken(5)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, 'x')
  return `${Date.now().toString(36)}-${random}`
}

export async function createTestUser(db: KitDatabase, overrides: Partial<NewUser> = {}) {
  const id = uniqueId().toLowerCase()
  const [user] = await db
    .insert(users)
    .values({
      email: `user_${id}@example.test`,
      name: `Test User ${id}`,
      avatarUrl: null,
      isGlobalAdmin: false,
      emailVerifiedAt: new Date(),
      ...overrides,
    })
    .returning()
  if (!user) throw new Error('createTestUser: insert returned no row')
  return user
}

/** A platform staff account (`users.isGlobalAdmin`), the gate for `/api/admin/*`. */
export function createTestGlobalAdmin(db: KitDatabase, overrides: Partial<NewUser> = {}) {
  return createTestUser(db, { ...overrides, isGlobalAdmin: true })
}

/** The slug `createTestTenant` gives a tenant: valid under `SLUG_RE`, so it survives a request. */
export const testTenantSlug = (id: string = uniqueId()) => `test-org-${id}`

export async function createTestTenant(db: KitDatabase, overrides: Partial<NewTenant> = {}) {
  const id = uniqueId().toLowerCase()
  const [tenant] = await db
    .insert(tenants)
    .values({ name: `Test Org ${id}`, slug: testTenantSlug(id), ...overrides })
    .returning()
  if (!tenant) throw new Error('createTestTenant: insert returned no row')
  return tenant
}

/**
 * Membership row, at ANY role the app registers (`RegisteredRole`: the kit's four and its own).
 * `support` is allowed here because fixtures must reach states only /admin mints.
 */
export async function linkUserToTenant(
  db: KitDatabase,
  userId: string,
  tenantId: string,
  role: RegisteredRole = 'member',
  invitedByUserId: string | null = null
) {
  const [membership] = await db
    .insert(tenantUsers)
    .values({ tenantId, userId, role, invitedByUserId })
    .returning()
  if (!membership) throw new Error('linkUserToTenant: insert returned no row')
  return membership
}

/** Tenant + one member in one call (default `owner`). */
export async function createTestTenantWithUser(
  db: KitDatabase,
  role: RegisteredRole = 'owner',
  userOverrides: Partial<NewUser> = {},
  tenantOverrides: Partial<NewTenant> = {}
) {
  const user = await createTestUser(db, userOverrides)
  const tenant = await createTestTenant(db, tenantOverrides)
  const membership = await linkUserToTenant(db, user.id, tenant.id, role)
  return { user, tenant, membership }
}

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * A cookie session for `userId` (optionally pinned to `tenantId`). Returns the COOKIE VALUE — the
 * raw token; the row stores only `hashToken(token)`.
 */
export async function createTestSession(
  db: KitDatabase,
  userId: string,
  tenantId?: string | null,
  options: { expiresInDays?: number; ip?: string; userAgent?: string } = {}
): Promise<string> {
  const token = randomToken(32)
  const [session] = await db
    .insert(userSessions)
    .values({
      userId,
      tokenHash: await hashToken(token),
      selectedTenantId: tenantId ?? null,
      expiresAt: new Date(Date.now() + (options.expiresInDays ?? 7) * DAY_MS),
      ip: options.ip ?? '127.0.0.1',
      userAgent: options.userAgent ?? 'vitest',
    })
    .returning({ id: userSessions.id })
  if (!session) throw new Error('createTestSession: insert returned no row')
  return token
}

/** `{ Cookie }` header for a token from `createTestSession`. */
export function sessionCookieHeader(token: string): Record<string, string> {
  return { Cookie: `${SESSION_COOKIE_NAME}=${token}` }
}

/**
 * A tenant API key created by `userId` (who must be a member), carrying the app's prefix (its
 * `APP_SLUG`, as `kit.config` loads it). Returns the plaintext `key` for an `Authorization:
 * Bearer` header plus the stored row.
 */
export async function createTestApiKey(
  db: KitDatabase,
  tenantId: string,
  userId: string,
  overrides: Partial<Omit<NewApiKey, 'keyHash' | 'keyPrefix'>> = {}
) {
  const prefix = apiKeyPrefix(testApp().kit.config(createTestEnv()))
  const { key, keyHash, keyPrefix } = await generateApiKey(prefix)
  const [row] = await db
    .insert(apiKeys)
    .values({
      tenantId,
      createdByUserId: userId,
      name: `Test key ${uniqueId()}`,
      keyHash,
      keyPrefix,
      ...overrides,
    })
    .returning()
  if (!row) throw new Error('createTestApiKey: insert returned no row')
  return { key, row }
}

export function bearerHeader(key: string): Record<string, string> {
  return { Authorization: `Bearer ${key}` }
}

// ---- Global seed (packages/kit-testkit/src/setup/setup.ts → provide/inject) ------------------------------------------

/** Plain, JSON-serialisable — vitest's `provide()` requires it. */
export interface TestSeed {
  user: { id: string; email: string; name: string }
  tenant: { id: string; name: string; slug: string }
  /** `owner` membership of `user` in `tenant`. */
  role: RegisteredRole
  /** Plaintext API key for `tenant`, created by `user`. */
  apiKey: string
  /** Cookie value (raw session token) for `user`, selected tenant = `tenant`. */
  sessionToken: string
}

declare module 'vitest' {
  export interface ProvidedContext {
    seed: TestSeed
  }
}

/** One owner + tenant + API key + session, seeded once per run by `packages/kit-testkit/src/setup/setup.ts`. */
export async function seedTestFixtures(db: KitDatabase): Promise<TestSeed> {
  const { user, tenant, membership } = await createTestTenantWithUser(
    db,
    'owner',
    { email: 'seed-owner@example.test', name: 'Seed Owner' },
    { name: 'Seed Org', slug: 'seed-org' }
  )
  const { key } = await createTestApiKey(db, tenant.id, user.id, { name: 'Seed key' })
  const sessionToken = await createTestSession(db, user.id, tenant.id)
  return {
    user: { id: user.id, email: user.email, name: user.name },
    tenant: { id: tenant.id, name: tenant.name, slug: tenant.slug },
    role: membership.role,
    apiKey: key,
    sessionToken,
  }
}

/**
 * An invitation to `tenantId` for `email`, as the invite route writes one: the token stored as
 * its hash, the raw token returned (what the invitation link carries). Sent an hour ago by
 * default, so it is outside the resend cool-down; expires in a day.
 */
export async function createTestInvitation(
  db: KitDatabase,
  invitation: {
    tenantId: string
    email: string
    invitedByUserId: string
    role?: (typeof teamInvitations.$inferInsert)['role']
    lastSentAt?: Date
  }
): Promise<{ id: string; token: string }> {
  const token = randomToken(32)
  const [row] = await db
    .insert(teamInvitations)
    .values({
      tenantId: invitation.tenantId,
      email: invitation.email.toLowerCase(),
      role: invitation.role ?? 'member',
      tokenHash: await hashToken(token),
      invitedByUserId: invitation.invitedByUserId,
      expiresAt: new Date(Date.now() + DAY_MS),
      lastSentAt: invitation.lastSentAt ?? new Date(Date.now() - 60 * 60 * 1000),
    })
    .returning({ id: teamInvitations.id })
  if (!row) throw new Error('createTestInvitation: insert returned no row')
  return { id: row.id, token }
}

/**
 * Turn feature `key` on or off for one organisation, as a global admin's override does (`byUserId`
 * is who set it). The flag must be one the app's units declare.
 */
export async function setTestFeature(
  db: KitDatabase,
  key: string,
  tenantId: string,
  enabled: boolean,
  byUserId: string
): Promise<void> {
  await setTenantOverride(db, testHost.contracts, key as never, tenantId, enabled, byUserId)
}
