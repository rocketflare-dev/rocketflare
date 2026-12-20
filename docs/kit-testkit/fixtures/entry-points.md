# `@rocketflare/kit-testkit/fixtures/entry-points`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/fixtures/entry-points.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The cron and email entry points as a test drives them.

**Functions:** [`receiveEmail`](#receiveemail) · [`runCron`](#runcron)

**Constants:** [`SCHEDULED_TASKS`](#scheduled_tasks) · [`testContractsMiddleware`](#testcontractsmiddleware) · [`testDatabaseMiddleware`](#testdatabasemiddleware) · [`testHost`](#testhost) · [`testUnitsMiddleware`](#testunitsmiddleware)

**Interfaces:** [`CronScope`](#cronscope)

## CronScope

interface.

What one `runCron` tick runs.

```ts
interface CronScope
```

- `unit?: string` — Only the tasks this unit (a plugin's or domain's id, or a kit unit's) registers under the expression.
- `tasks?: readonly string[]` — Only the tasks with these names; each must be registered under the expression, or it throws.
- `tenants?: readonly string[]` — Only these organisations.
- `registry?: CronTable` — A table to dispatch instead of the one derived from the units.

## receiveEmail

function.

One inbound message through the real dispatcher (the kit's is `dispatchEmail`, `@/api/email`).

```ts
async function receiveEmail( message: InboundEmail, env: TestEnv, ctx: WaitUntil, registry?: readonly EmailHandler[] ): Promise<void>
```

## runCron

function.

One cron tick through the real dispatcher; a report per task it ran.

```ts
async function runCron( cron: string, env: TestEnv, ctx: WaitUntil, scope?: CronScope | CronTable ): Promise<TaskReport[]>
```

## SCHEDULED_TASKS

const.

The merged cron table — the kit's tasks, then every installed plugin's and domain's — derived from the app's units on every read, as the dispatcher derives it on every tick.

```ts
const SCHEDULED_TASKS: Readonly<Record<string, readonly ScheduledTask[]>>
```

## testContractsMiddleware

const.

The app's contracts on the request (`kit.contracts`), as `api/index.ts` mounts them, for a bare router of a test's own.

```ts
const testContractsMiddleware = createMiddleware(…)
```

## testDatabaseMiddleware

const.

The request's database middleware over the same opener, for a test that mounts a bare router with its own middleware chain instead of the app.

```ts
const testDatabaseMiddleware = databaseMiddleware(…)
```

## testHost

const.

The host for an app's test, where code under test takes one (`createAgentRunWorkflow(testHost)`) or reads the app's units, contracts, config, platform or database; never import `kit` from `@/kit` in a unit's test, which the unit-boundary check refuses.

```ts
const testHost: CoreHost & EnvHost<TestEnv>
```

## testUnitsMiddleware

const.

The app's unit list on the request (`kit.units`), as `api/index.ts` mounts it, for a test that mounts a bare router with its own middleware chain instead of the app.

```ts
const testUnitsMiddleware = unitsMiddleware(…)
```
