# `@rocketflare/kit-testkit/conformance/roles`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/conformance/roles.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The `roles` contract.

**Constants:** [`describeRoles`](#describeroles)

**Interfaces:** [`RolesDatabase`](#rolesdatabase) · [`RolesImplementation`](#rolesimplementation) · [`RolesPerson`](#rolesperson) · [`RolesRequest`](#rolesrequest)

## describeRoles

const.

```ts
const describeRoles = conformance(…)
```

## RolesDatabase

interface.

The database half.

```ts
interface RolesDatabase
```

- `readonly db: Database` — From `setupTestDatabase()`.
- `organisation(): Promise<string>` — A fresh organisation (its id), with nobody in it.
- `person(tenantId: string, role: string): Promise<RolesPerson>` — A new person holding `role` in `tenantId`, with a browser session there.
- `send(request: RolesRequest): Promise<Response>` — Send one request through the app built over `units()`.

## RolesImplementation

interface.

What an app hands the suite.

```ts
interface RolesImplementation
```

- `readonly name: string` — In the suite's title.
- `units(): readonly CoreUnit[]` — The app's units, kit-core's carrying the matrix under test.
- `roles(): RoleContracts<string>` — The app's role contracts (`contracts.roles`).
- `readonly database?: RolesDatabase` — The database half (D1–D3); without it only the pure rules run.

## RolesPerson

interface.

A person in an organisation, at a role, with the credentials that act as them there.

```ts
interface RolesPerson
```

- `readonly userId: string`
- `readonly role: string`
- `readonly headers: Readonly<Record<string, string>>`

## RolesRequest

interface.

One request through the app under test, as a person (`headers`) or nobody.

```ts
interface RolesRequest
```

- `readonly method: string`
- `readonly path: string`
- `readonly headers?: Readonly<Record<string, string>>`
- `readonly json?: unknown`
