# The two database drivers

`DATABASE_DRIVER` picks how the Worker, its jobs and the scripts reach Postgres: `neon` or `postgres`.
Missing means `postgres`.

- Choosing one, deploying it and switching a live deployment: `docs/DEPLOY.md`, "Database driver"
- The rules for code, and adding a newly found difference: `packages/kit-core/src/db/README.md`, "The
  driver seam"

## 1. Where the driver is set

| Where | Read by | The kit's value |
|---|---|---|
| `[vars]` in both tomls | the deployed Worker | `neon` |
| `apps/web/.dev.vars` | `pnpm dev` and the `db:*` scripts; wins over the toml | `postgres`, written by the bootstrap |
| `apps/web/.env.test` | the tests | `postgres` |

A script reads the environment only, never a toml. So `pnpm db:migrate:ci` uses postgres.js unless CI sets
the variable.

## 2. What each one does

`openDatabase(env, schema)` in `packages/kit-core/src/db/client.ts` opens both.

| | `neon` | `postgres` |
|---|---|---|
| A query | one HTTPS request | postgres.js, over TCP or Hyperdrive |
| `db.transaction` | a WebSocket pool of one, opened on first use | the same connection |
| URL, first that is set | `PREVIEW_DATABASE_URL`, `DATABASE_URL` | `PREVIEW_DATABASE_URL`, the `HYPERDRIVE` binding, `DATABASE_URL` |
| With none of them | the config is refused at startup | opening the database fails |

- Under `neon` every query outside a transaction runs on a fresh connection, so session state (`SET`, a
  session advisory lock, a temporary table) is lost between queries
- Under `neon` there is no read cache, and each query is a round trip: start independent reads together
- Scripts and test fixtures (`getScriptDatabase`) use a WebSocket pool for everything under `neon`

## 3. Running under `neon` locally

```bash
pnpm dev:db:up --neon                # this checkout's database behind the proxy; writes .dev.vars
pnpm dev:db:up --postgres            # and back
GATE_SUITE_DRIVER=neon pnpm gate test   # the whole suite under neon
```

`pnpm test` runs the suite under `postgres`, then the conformance tests
(`packages/kit-testkit/checks/driver/`) again under `neon`. An app that uses one driver skips the second pass,
with a warning. No CI job runs the whole suite under `neon`: run it before switching a deployment.

## 4. The local Neon proxy

The `neon` profile of both compose files runs `ghcr.io/rocketflare-dev/local-neon-proxy`, pinned by digest:
port 4433 for the tests, from 4444 for development. `NEON_LOCAL_PROXY` points the driver at it. It is for local use
only.

- Its start script is baked into the image. To change `apps/web/docker/neon-proxy-start.sh`, rebuild with the
  command in the header of `apps/web/docker/Dockerfile.neon-proxy`, then put the new digest in both compose
  files
- It creates a `neon_control_plane` schema in the database, which nothing reads
- It opens a connection to Postgres per query, so a failure only under heavy parallel load may be the
  proxy's, not the driver's

## 5. Traps in raw SQL

The query builder gives the same values under both drivers. For raw SQL, `client.ts` makes them agree on
these, which are not what postgres.js alone would give:

| Value | You get, under both |
|---|---|
| `text[]`, `int[]`, `bigint[]`, `jsonb[]` | arrays of strings, numbers, strings, objects |
| date, interval and `numeric` arrays | Postgres's text, unparsed |
| a timestamp | Postgres's text (`'2026-01-02 03:04:05.678+00'`), never a `Date`: parse it |
| `bigint`, `numeric` | a string |
| an error's SQLSTATE | `pgErrorCode(err)` or `isUniqueViolation(err)`, because each driver and drizzle wrap the error differently |

`packages/kit-testkit/checks/driver/driver.test.ts` holds each of them to one expectation, over HTTP and inside a
transaction.
