# `@rocketflare/kit-sdk/schema-symbols`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/schema-symbols.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The schema kit — the build-time symbols a plugin's table file needs at MODULE scope.

**Functions:** [`membershipIsolation`](#membershipisolation) · [`tenantIsolation`](#tenantisolation) · [`tenantRef`](#tenantref) · [`timestamps`](#timestamps)

**Constants:** [`activityEvents`](#activityevents) · [`agentRuns`](#agentruns) · [`documents`](#documents) · [`files`](#files) · [`groupMembers`](#groupmembers) · [`groups`](#groups) · [`groupTypes`](#grouptypes) · [`integrationConnections`](#integrationconnections) · [`integrationInstallations`](#integrationinstallations) · [`RESOURCE_VISIBILITY_VALUES`](#resource_visibility_values) · [`tenants`](#tenants) · [`tenantUsers`](#tenantusers) · [`users`](#users)

## activityEvents

const. Declared in `packages/kit-core/src/activity/internal/tables/activity-events.ts`.

```ts
const activityEvents = pgTable(…)
```

## agentRuns

const. Declared in `packages/kit-agents/src/runs/tables/agent-runs.ts`.

```ts
const agentRuns = pgTable(…)
```

## documents

const. Declared in `packages/kit-ai/src/knowledge/tables/documents.ts`.

```ts
const documents = pgTable(…)
```

## files

const. Declared in `packages/kit-core/src/files/internal/tables/files.ts`.

```ts
const files = pgTable(…)
```

## groupMembers

const. Declared in `packages/kit-core/src/org/internal/tables/groups.ts`.

```ts
const groupMembers = pgTable(…)
```

## groups

const. Declared in `packages/kit-core/src/org/internal/tables/groups.ts`.

```ts
const groups = pgTable(…)
```

## groupTypes

const. Declared in `packages/kit-core/src/org/internal/tables/groups.ts`.

```ts
const groupTypes = pgTable(…)
```

## integrationConnections

const. Declared in `packages/kit-integrations/src/tables/integrations.ts`.

```ts
const integrationConnections = pgTable(…)
```

## integrationInstallations

const. Declared in `packages/kit-integrations/src/tables/integrations.ts`.

```ts
const integrationInstallations = pgTable(…)
```

## membershipIsolation

function. Declared in `packages/kit-core/src/db/internal/rls.ts`.

`users` has no `tenant_id` — a user is global and belongs to MANY tenants through `tenant_users` — so it is scoped by MEMBERSHIP of the active tenant instead.

```ts
function membershipIsolation()
```

## RESOURCE_VISIBILITY_VALUES

const. Declared in `packages/kit-core/src/db/internal/columns.ts`.

The values of a resource's `visibility` column.

```ts
const RESOURCE_VISIBILITY_VALUES = [ 'tenant', 'groups', ] as const satisfies readonly ResourceVisibility[]
```

## tenantIsolation

function. Declared in `packages/kit-core/src/db/internal/rls.ts`.

ONE policy predicate, shared by every table.

```ts
function tenantIsolation(table: string, column = sql`tenant_id`)
```

## tenantRef

function. Declared in `packages/kit-core/src/db/internal/columns.ts`.

`tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE`.

```ts
function tenantRef(tenants: { id: AnyPgColumn })
```

## tenants

const. Declared in `packages/kit-core/src/org/tables/tenants.ts`.

```ts
const tenants = pgTable(…)
```

## tenantUsers

const. Declared in `packages/kit-core/src/org/internal/tables/tenant-users.ts`.

```ts
const tenantUsers = pgTable(…)
```

## timestamps

function. Declared in `packages/kit-core/src/db/internal/columns.ts`.

`created_at` / `updated_at` as `timestamptz`, both defaulting to now().

```ts
function timestamps()
```

## users

const. Declared in `packages/kit-core/src/identity/tables/users.ts`.

```ts
const users = pgTable(…)
```
