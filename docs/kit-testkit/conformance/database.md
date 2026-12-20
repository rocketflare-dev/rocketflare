# `@rocketflare/kit-testkit/conformance/database`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/conformance/database.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The CONFORMANCE suites for the database driver seam (`packages/kit-testkit/README.md`, "Driver conformance").

**Constants:** [`describeDatabase`](#describedatabase) · [`describeIdentitySeam`](#describeidentityseam) · [`describeUnreachableDatabase`](#describeunreachabledatabase)

**Interfaces:** [`DatabaseImplementation`](#databaseimplementation)

## DatabaseImplementation

interface.

What a runtime hands the database suites.

```ts
interface DatabaseImplementation
```

- `readonly driver: string` — The driver's name, in each suite's title.
- `open(options?: Pick<CreateDatabaseOptions, 'instrument'>): DatabaseHandle` — A handle over the test database, through the runtime's own opener, with the opener's options (`instrument`) passed through.
- `openUnreachable(): DatabaseHandle` — A handle through the same opener to a database nothing answers on.
- `migrate(): Promise<void>` — Runs the migrator over the test database, under this driver.
- `env(overrides?: Record<string, string>): RegisteredBindings` — The runtime's environment for a test, with `overrides` applied (the app's config reads it).
- `config(env: RegisteredBindings): AppConfig` — The app's config over that environment.
- `platform(env: RegisteredBindings): Platform` — The runtime's platform over that environment.

## describeDatabase

const.

Raw results, errors, transactions and the kit's raw-SQL readers, the same under the driver.

```ts
const describeDatabase = conformance(…)
```

## describeIdentitySeam

const.

The plugin identity seam's multi-step writes (`@rocketflare/kit-sdk/identity`).

```ts
const describeIdentitySeam = conformance(…)
```

## describeUnreachableDatabase

const.

A database that cannot be reached is a 503 `database_unavailable` under EVERY driver, not a 500.

```ts
const describeUnreachableDatabase = conformance(…)
```
