# `@rocketflare/kit-testkit/fixtures/roles`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/fixtures/roles.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The role matrix a test runs under.

**Functions:** [`appRoleMatrix`](#approlematrix) · [`kitDefaultRoleMatrix`](#kitdefaultrolematrix) · [`roleCan`](#rolecan) · [`roleThatCan`](#rolethatcan) · [`roleThatCannot`](#rolethatcannot) · [`roleWhere`](#rolewhere) · [`tenantRoleKeys`](#tenantrolekeys) · [`withAppRoleMatrix`](#withapprolematrix) · [`withKitDefaultRoles`](#withkitdefaultroles) · [`withRoleMatrix`](#withrolematrix)

## appRoleMatrix

function.

The matrix in force.

```ts
function appRoleMatrix(): RoleMatrix<string>
```

## kitDefaultRoleMatrix

function.

The kit's default cells (`kitRoles`, read from kit-core, never from the app's matrix), with every role the app declares added as the kit adds one (a copy of the built-in role it is `like`).

```ts
function kitDefaultRoleMatrix(): RoleMatrix<string>
```

## roleCan

function.

Whether `role` may `action` every `subject` record (an unconditional cell, `roleHolds`) in the matrix in force.

```ts
function roleCan(role: RegisteredRole, action: Actions, subject: CoreSubject): boolean
```

## roleThatCan

function.

The highest-ranked role of the matrix in force that may `action` every `subject` record (an unconditional cell, `roleHolds`), or null when none may.

```ts
function roleThatCan(action: Actions, subject: CoreSubject): RegisteredRole | null
```

## roleThatCannot

function.

The lowest-ranked role of the matrix in force that may NOT `action` a `subject` record it does not own (no unconditional cell), or null when every role may.

```ts
function roleThatCannot(action: Actions, subject: CoreSubject): RegisteredRole | null
```

## roleWhere

function.

The highest-ranked role of the matrix in force whose compiled ability passes `test`, for a person of an organisation (by default the UI fixtures' `IDS.user` in `IDS.tenant`, so a record naming that person reads as theirs), or null when none does.

```ts
function roleWhere( test: (ability: AppAbility) => boolean, person: { readonly userId: string; readonly tenantId: string } = { userId: IDS.user, tenantId: IDS.tenant, } ): RegisteredRole | null
```

## tenantRoleKeys

function.

The organisation's roles of the matrix in force, highest rank first, the platform's visiting role left out.

```ts
function tenantRoleKeys(): RegisteredRole[]
```

## withAppRoleMatrix

function.

Run this plugin package's test file under the app's composed matrix instead of the kit's default.

```ts
function withAppRoleMatrix(): void
```

## withKitDefaultRoles

function.

Run this file's tests under the kit's default cells (kitDefaultRoleMatrix).

```ts
function withKitDefaultRoles(): void
```

## withRoleMatrix

function.

Run this file's tests under `matrix` (a value, or a function read when the file starts).

```ts
function withRoleMatrix(matrix: RoleMatrix<string> | (() => RoleMatrix<string>)): void
```
