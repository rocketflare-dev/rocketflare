# `@rocketflare/kit-sdk/access`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/access.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Row visibility for a plugin's own rows.

**Functions:** [`rolesThatCan`](#rolesthatcan) · [`sharedWithMyGroups`](#sharedwithmygroups)

**Interfaces:** [`AccessScope`](#accessscope) · [`ResourceGrantRow`](#resourcegrantrow) · [`SetResourceGroupsInput`](#setresourcegroupsinput) · [`VisibilityResource`](#visibilityresource)

## AccessScope

interface. Declared in `packages/kit-core/src/permissions/internal/access-sql.ts`.

```ts
interface AccessScope
```

- `tenantId: string`
- `userId: string | null`
- `groupIds: string[]`
- `bypass: boolean` — Admin-level readers see every row in the tenant.
- `domains?: readonly string[]` — The units whose COLLECTIONS this reader may read (`documents.domain` other than `core`).

## ResourceGrantRow

interface. Declared in `packages/kit-core/src/permissions/internal/access.ts`.

One row of `grantsForResources`, before it is grouped by resource.

```ts
interface ResourceGrantRow
```

- `resourceId: string`
- `id: string`
- `name: string`
- `typeName: string`

## rolesThatCan

function.

The roles of the app's matrix that may do `action` on `subject` in a tenant.

```ts
function rolesThatCan( ctx: Pick<PluginContext, 'units'>, action: Actions, subject: Subjects, options: { platform?: boolean } = {} ): string[]
```

## SetResourceGroupsInput

interface. Declared in `packages/kit-core/src/permissions/internal/access.ts`.

```ts
interface SetResourceGroupsInput
```

- `visibility: ResourceVisibility`
- `groupIds: readonly string[]`

## sharedWithMyGroups

function. Declared in `packages/kit-core/src/permissions/internal/access-sql.ts`.

`exists (select 1 from <junction> j where j.<fk> = <resource>.id and j.group_id = any($ids))`.

```ts
function sharedWithMyGroups( scope: AccessScope, junction: string, foreignKey: string, resourceId: SQL ): SQL
```

## VisibilityResource

interface. Declared in `packages/kit-core/src/permissions/internal/access.ts`.

What it takes to be a resource a group can restrict.

```ts
interface VisibilityResource
```

- `key: string` — `document`; `<id>:<thing>` for a plugin (`analytics:page`).
- `noun: string` — Singular noun for the 409 that says what deleting a group would narrow.
- `usageKey: string` — Key this resource's count takes in `GroupUsage` and in the 409 `details`.
- `predicate: (scope: AccessScope) => SQL | undefined` — The SQL predicate, ANDed with the tenant predicate.
- `setGroups: ( tx: Database, tenantId: string, resourceId: string, input: SetResourceGroupsInput, groupIds: readonly string[] ) => Promise<void>` — Set the row's `visibility` and replace its grants, inside the caller's transaction.
- `grantRows: (db: Database, tenantId: string, resourceIds: string[]) => Promise<ResourceGrantRow[]>` — Which groups these resources are shared with.
- `countGrants: (db: Database, tenantId: string, groupIds: string[]) => Promise<number>` — How many grants these groups still hold over this resource.
