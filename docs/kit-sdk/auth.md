# `@rocketflare/kit-sdk/auth`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/auth.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Who is asking, and what they may do.

**Functions:** [`definePublic`](#definepublic) · [`definePublicSql`](#definepublicsql) · [`hasFeature`](#hasfeature) · [`isExternalRole`](#isexternalrole) · [`isGlobalAdmin`](#isglobaladmin) · [`isOwnerLevel`](#isownerlevel) · [`requireFeature`](#requirefeature) · [`requireUnitOn`](#requireuniton) · [`seesAllRows`](#seesallrows) · [`staffOnly`](#staffonly)

**Classes:** [`DomainUnavailableError`](#domainunavailableerror)

**Interfaces:** [`PluginAuth`](#pluginauth) · [`PublicCaller`](#publiccaller)

**Types:** [`AbilityCheck`](#abilitycheck) · [`Actions`](#actions) · [`MembershipRole`](#membershiprole) · [`RoleSource`](#rolesource) · [`Subjects`](#subjects) · [`User`](#user)

## AbilityCheck

type.

The two-argument ability check, as a plugin's own helper takes it.

```ts
type AbilityCheck = (action: Actions, subject: Subjects) => boolean
```

## Actions

type. Declared in `packages/kit-contracts/src/registry/permissions.ts`.

```ts
type Actions = (typeof ACTIONS)[number]
```

## definePublic

function. Declared in `packages/kit-core/src/org/internal/domain-switch.ts`.

Wrap a function a unit publishes to other units (every function a domain's `public.ts` exports).

```ts
function definePublic<A extends [PublicCaller, ...unknown[]], R>( unitId: string, fn: (...args: A) => R | Promise<R> ): (...args: A) => Promise<Awaited<R>>
```

## definePublicSql

function. Declared in `packages/kit-core/src/org/internal/domain-switch.ts`.

Tag a pure SQL builder a unit publishes to other units (`(…) => SQL`: a fragment over the unit's own tables that the caller puts in a query it runs).

```ts
function definePublicSql<A extends unknown[]>( unitId: string, fn: (...args: A) => SQL ): (...args: A) => SQL
```

## DomainUnavailableError

class. Declared in `packages/kit-core/src/org/internal/domain-switch.ts`.

404 `domain_unavailable` — the one answer for "not yours" and "off", so neither is told apart.

```ts
class DomainUnavailableError extends NotFoundError
```

- `constructor(unitId: string)`

## hasFeature

function. Declared in `packages/kit-core/src/features/internal/flags.ts`.

`true` when this deployment ships the surface AND this organisation has it yet.

```ts
function hasFeature(auth: { readonly features: readonly string[] }, name: string): boolean
```

## isExternalRole

function.

Whether `role` (a membership's, as stored) is an outside person's (`external: true` in the app's `APP_ROLES`) rather than staff's.

```ts
function isExternalRole(from: RoleSource, role: string | null | undefined): boolean
```

## isGlobalAdmin

function. Declared in `packages/kit-core/src/http/middleware/internal/permissions.ts`.

`users.isGlobalAdmin` — the platform flag, independent of any tenant role.

```ts
function isGlobalAdmin(session: RoleView): boolean
```

## isOwnerLevel

function. Declared in `packages/kit-core/src/http/middleware/internal/permissions.ts`.

Irreversible tenant actions.

```ts
function isOwnerLevel(session: RoleView): boolean
```

## MembershipRole

type. Declared in `packages/kit-contracts/src/org/tenants.ts`.

A role a membership row holds.

```ts
type MembershipRole = RegisteredRole
```

## PluginAuth

interface.

Who is asking, flattened — the half of the auth context a plugin has any business reading.

```ts
interface PluginAuth
```

- `user: User`
- `userId: string`
- `apiKeyId: string | null` — The API key that authenticated this request (its `api_keys.id`), or `null` for anything else.
- `tenantId: string` — The active organisation — the ONLY tenant id a query may filter by.
- `role: MembershipRole | null` — The TENANT role.
- `isAdmin: boolean` — Admin-level in the TENANT.
- `unitRole: MembershipRole | null` — The role inside the unit whose mount is answering — `role`, raised by a domain grant when one of the person's groups holds a higher one in this unit.
- `isUnitAdmin: boolean` — Admin-level inside this unit (`seesAllRows(auth, unitId)`).
- `isOwner: boolean`
- `isGlobalAdmin: boolean`
- `features: readonly string[]` — Flags on for this organisation.

## PublicCaller

interface. Declared in `packages/kit-core/src/org/internal/domain-switch.ts`.

What a public function's first argument must carry.

```ts
interface PublicCaller
```

- `db: Database`
- `tenantId: string`

## requireFeature

function. Declared in `packages/kit-core/src/http/middleware/feature.ts`.

```ts
function requireFeature(feature: FeatureName)
```

## requireUnitOn

function. Declared in `packages/kit-core/src/org/internal/domain-switch.ts`.

Refuse unless `unitId` is on for the caller's organisation.

```ts
async function requireUnitOn( caller: { db: KitDatabase; tenantId: string }, unitId: string ): Promise<void>
```

## RoleSource

type.

Where the app's roles are read from.

```ts
type RoleSource = | { readonly units: readonly CoreUnit[] } | { readonly roles: Pick<RoleContracts, 'keys' | 'definitions'> }
```

## seesAllRows

function. Declared in `packages/kit-core/src/http/middleware/internal/permissions.ts`.

Row visibility does not narrow this person (in `unit`, else the tenant).

```ts
function seesAllRows(session: RoleView, unit?: string): boolean
```

## staffOnly

function.

The same question as a predicate over `tenant_users`, for a query that lists the organisation's own people.

```ts
function staffOnly(from: RoleSource, role: AnyColumn = tenantUsers.role): SQL
```

## Subjects

type. Declared in `packages/kit-contracts/src/registry/permissions.ts`.

The app's subjects; the core subjects and `Feature:*` only when nothing is registered.

```ts
type Subjects = SubjectsFrom<RegisteredUnits>
```

## User

type. Declared in `packages/kit-core/src/identity/tables/users.ts`.

```ts
type User = typeof users.$inferSelect
```
