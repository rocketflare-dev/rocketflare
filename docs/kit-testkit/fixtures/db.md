# `@rocketflare/kit-testkit/fixtures/db`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/fixtures/db.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Test database harness.

**Functions:** [`cleanDatabase`](#cleandatabase) · [`closeTestDatabases`](#closetestdatabases) · [`ensureTestDatabase`](#ensuretestdatabase) · [`runTestMigrations`](#runtestmigrations) · [`safetyCheck`](#safetycheck) · [`setupTestDatabase`](#setuptestdatabase) · [`testDatabaseUrl`](#testdatabaseurl)

## cleanDatabase

function.

TRUNCATE every table in `public` (drizzle's bookkeeping lives in schema `drizzle`).

```ts
async function cleanDatabase(db: KitDatabase): Promise<void>
```

## closeTestDatabases

function.

```ts
async function closeTestDatabases(): Promise<void>
```

## ensureTestDatabase

function.

Create the local test database `DATABASE_URL` names when it does not exist yet — this checkout's own (`packages/kit-tools/src/gate/test-db.mjs`, which `vitest.config.ts` pointed the URL at), so the first run in a new worktree needs no step of its own.

```ts
async function ensureTestDatabase(): Promise<void>
```

## runTestMigrations

function.

Same code path as `pnpm db:migrate` — `CREATE EXTENSION vector` then drizzle migrate.

```ts
async function runTestMigrations(): Promise<void>
```

## safetyCheck

function.

Refuses unless NODE_ENV=test and the database is local Postgres — or, only under `pnpm test` on a gate branch, a throwaway Neon GATE branch the caller names and binds to the URL (`../internal/db-safety.ts` has the rules and why each exists).

```ts
function safetyCheck(): void
```

## setupTestDatabase

function.

Shared pooled handle for fixtures/assertions (max 5 connections per fork).

```ts
function setupTestDatabase(): Database
```

## testDatabaseUrl

function.

```ts
function testDatabaseUrl(): string
```
