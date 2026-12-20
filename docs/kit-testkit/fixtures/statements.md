# `@rocketflare/kit-testkit/fixtures/statements`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/fixtures/statements.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Every statement a database handle sends, as text.

**Functions:** [`roundTrips`](#roundtrips) · [`statementRecorder`](#statementrecorder) · [`statementsOn`](#statementson)

**Interfaces:** [`StatementTiming`](#statementtiming)

## roundTrips

function.

The longest chain of `timeline`'s statements each started after the one before it settled.

```ts
function roundTrips( timeline: readonly StatementTiming[], filter: (s: StatementTiming) => boolean = () => true ): number
```

## statementRecorder

function.

A tracing library's SQL instrumentation, reduced to a list.

```ts
function statementRecorder(): { instrument: DatabaseInstrumentation statements: string[] /** Each statement's start and settlement, in the order they started. */ timeline: StatementTiming[] }
```

## statementsOn

function.

How many of `statements` name `table`, or with `clause` (`'from'`, `'join'`, `'update'`) only those that name it there.

```ts
function statementsOn( statements: readonly string[], table: string, clause?: string ): number
```

## StatementTiming

interface.

When one statement started and settled, on one counter of starts and settlements.

```ts
interface StatementTiming
```

- `text: string`
- `started: number`
- `settled?: number` — Unset while it is in flight.
