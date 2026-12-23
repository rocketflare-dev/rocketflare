# `@rocketflare/kit-testkit/fixtures/units`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/fixtures/units.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The unit checks an app's gate runs over its own domains and plugins (`packages/kit-testkit/checks/config/units.test.ts`, docs/CONCEPTS.md §20).

**Functions:** [`declaresTenancy`](#declarestenancy) · [`parseToml`](#parsetoml) · [`publicFunctionsJson`](#publicfunctionsjson) · [`publicUnitOf`](#publicunitof) · [`readUnits`](#readunits) · [`scheduledEntries`](#scheduledentries) · [`subHourlyCronProblem`](#subhourlycronproblem) · [`unitFindings`](#unitfindings)

**Constants:** [`UNIT_DOORS_FILE`](#unit_doors_file)

## declaresTenancy

function. Declared in `packages/kit-core/src/jobs/internal/scheduled.ts`.

Whether a task made the per-tenant / all-tenants choice (an untyped one may not have).

```ts
function declaresTenancy(task: ScheduledTask): boolean
```

## parseToml

function. Declared in `packages/kit-tools/src/repository/internal/toml-lite.d.mts`.

```ts
function parseToml(text: string): Record<string, any>
```

## publicFunctionsJson

function. Declared in `packages/kit-tools/src/plugins/internal/units.d.mts`.

```ts
function publicFunctionsJson( repoRoot: string, options?: { manifest?: unknown; units?: readonly Unit[] | null } ): string
```

## publicUnitOf

function. Declared in `packages/kit-core/src/org/internal/domain-switch.ts`.

The unit `definePublic` wrapped `fn` for, or undefined for any other value.

```ts
function publicUnitOf(fn: unknown): string | undefined
```

## readUnits

function. Declared in `packages/kit-tools/src/plugins/internal/units.d.mts`.

```ts
function readUnits(repoRoot: string, options?: { manifest?: unknown }): Unit[]
```

## scheduledEntries

function. Declared in `packages/kit-core/src/jobs/internal/scheduled.ts`.

Every unit's tasks by the expression they run on, in list order.

```ts
function scheduledEntries(units: readonly CoreUnit[]): ScheduledEntry[]
```

## subHourlyCronProblem

function. Declared in `packages/kit-tools/src/plugins/internal/plugin-lib.d.mts`.

The warning for a sub-hourly cron, or null.

```ts
function subHourlyCronProblem(expression: string): { problem: string; fix: string } | null
```

## UNIT_DOORS_FILE

const. Declared in `packages/kit-tools/src/plugins/internal/units.d.mts`.

```ts
const UNIT_DOORS_FILE: string
```

## unitFindings

function. Declared in `packages/kit-tools/src/plugins/internal/units.d.mts`.

```ts
function unitFindings( repoRoot: string, options?: { manifest?: unknown; units?: readonly Unit[] | null } ): UnitFinding[]
```
