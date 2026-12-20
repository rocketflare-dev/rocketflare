# `@rocketflare/kit-testkit/fixtures/auth`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/fixtures/auth.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Auth fixtures.

**Functions:** [`bearerHeader`](#bearerheader) · [`createTestApiKey`](#createtestapikey) · [`createTestGlobalAdmin`](#createtestglobaladmin) · [`createTestInvitation`](#createtestinvitation) · [`createTestSession`](#createtestsession) · [`createTestTenant`](#createtesttenant) · [`createTestTenantWithUser`](#createtesttenantwithuser) · [`createTestUser`](#createtestuser) · [`linkUserToTenant`](#linkusertotenant) · [`seedTestFixtures`](#seedtestfixtures) · [`sessionCookieHeader`](#sessioncookieheader) · [`setTestFeature`](#settestfeature) · [`uniqueId`](#uniqueid)

**Constants:** [`SESSION_COOKIE_NAME`](#session_cookie_name) · [`testTenantSlug`](#testtenantslug)

**Interfaces:** [`TestSeed`](#testseed)

## bearerHeader

function.

```ts
function bearerHeader(key: string): Record<string, string>
```

## createTestApiKey

function.

A tenant API key created by `userId` (who must be a member), carrying the app's prefix (its `APP_SLUG`, as `kit.config` loads it).

```ts
async function createTestApiKey( db: KitDatabase, tenantId: string, userId: string, overrides: Partial<Omit<NewApiKey, 'keyHash' | 'keyPrefix'>> = {} )
```

## createTestGlobalAdmin

function.

A platform staff account (`users.isGlobalAdmin`), the gate for `/api/admin/*`.

```ts
function createTestGlobalAdmin(db: KitDatabase, overrides: Partial<NewUser> = {})
```

## createTestInvitation

function.

An invitation to `tenantId` for `email`, as the invite route writes one.

```ts
async function createTestInvitation( db: KitDatabase, invitation: { tenantId: string email: string invitedByUserId: string role?: (typeof teamInvitations.$inferInsert)['role'] lastSentAt?: Date } ): Promise<{ id: string; token: string }>
```

## createTestSession

function.

A cookie session for `userId` (optionally pinned to `tenantId`).

```ts
async function createTestSession( db: KitDatabase, userId: string, tenantId?: string | null, options: { expiresInDays?: number; ip?: string; userAgent?: string } = {} ): Promise<string>
```

## createTestTenant

function.

```ts
async function createTestTenant(db: KitDatabase, overrides: Partial<NewTenant> = {})
```

## createTestTenantWithUser

function.

Tenant + one member in one call (default `owner`).

```ts
async function createTestTenantWithUser( db: KitDatabase, role: RegisteredRole = 'owner', userOverrides: Partial<NewUser> = {}, tenantOverrides: Partial<NewTenant> = {} )
```

## createTestUser

function.

```ts
async function createTestUser(db: KitDatabase, overrides: Partial<NewUser> = {})
```

## linkUserToTenant

function.

Membership row, at ANY role the app registers (`RegisteredRole`: the kit's four and its own).

```ts
async function linkUserToTenant( db: KitDatabase, userId: string, tenantId: string, role: RegisteredRole = 'member', invitedByUserId: string | null = null )
```

## seedTestFixtures

function.

One owner + tenant + API key + session, seeded once per run by `packages/kit-testkit/src/setup/setup.ts`.

```ts
async function seedTestFixtures(db: KitDatabase): Promise<TestSeed>
```

## SESSION_COOKIE_NAME

const. Declared in `packages/kit-core/src/identity/sessions/cookies.ts`.

The login cookie.

```ts
const SESSION_COOKIE_NAME = '__Host-session'
```

## sessionCookieHeader

function.

`{ Cookie }` header for a token from `createTestSession`.

```ts
function sessionCookieHeader(token: string): Record<string, string>
```

## setTestFeature

function.

Turn feature `key` on or off for one organisation, as a global admin's override does (`byUserId` is who set it).

```ts
async function setTestFeature( db: KitDatabase, key: string, tenantId: string, enabled: boolean, byUserId: string ): Promise<void>
```

## TestSeed

interface.

Plain, JSON-serialisable — vitest's `provide()` requires it.

```ts
interface TestSeed
```

- `user: { id: string; email: string; name: string }`
- `tenant: { id: string; name: string; slug: string }`
- `role: RegisteredRole` — `owner` membership of `user` in `tenant`.
- `apiKey: string` — Plaintext API key for `tenant`, created by `user`.
- `sessionToken: string` — Cookie value (raw session token) for `user`, selected tenant = `tenant`.

## testTenantSlug

const.

The slug `createTestTenant` gives a tenant.

```ts
const testTenantSlug = (id: string = uniqueId()) => …
```

## uniqueId

function.

Unique suffix for parallel-safe fixtures, and SLUG-SAFE.

```ts
function uniqueId(): string
```
