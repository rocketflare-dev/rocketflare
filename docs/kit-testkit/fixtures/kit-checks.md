# `@rocketflare/kit-testkit/fixtures/kit-checks`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/fixtures/kit-checks.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The app's inputs to the kit checks, as a check reads them (`docs/CONCEPTS.md` §13.6, "The always tier").

**Functions:** [`exemptionHint`](#exemptionhint) · [`kitCheckInput`](#kitcheckinput) · [`kitChecks`](#kitchecks) · [`kitChecksProblems`](#kitchecksproblems) · [`kitChoice`](#kitchoice) · [`unusedEntries`](#unusedentries)

**Constants:** [`NO_LOADER_WARNING`](#no_loader_warning)

## exemptionHint

function.

The message a check fails with when the app's own exemption is missing.

```ts
function exemptionHint(key: KitCheckKey, what: string): string
```

## kitCheckInput

function.

One key's entries, `{}` when the app gave none.

```ts
async function kitCheckInput<K extends KitCheckKey>(key: K): Promise<KitCheckEntries<K>>
```

## kitChecks

function.

The app's inputs, read and checked once; rejects naming every problem.

```ts
function kitChecks(): Promise<KitChecks>
```

## kitChecksProblems

function.

The problems in an app's `kit-checks.ts`.

```ts
function kitChecksProblems( checks: unknown, known: readonly string[] = KIT_CHECK_KEYS ): string[]
```

## kitChoice

function.

An opinion check's verdict (a kit choice, `checkSeverity('kit-choice')`).

```ts
function kitChoice( id: string, problems: readonly string[], fix?: string, root: string = REPO_ROOT ): readonly string[]
```

## NO_LOADER_WARNING

const.

The warning an app with no `checks` loader gets, once.

```ts
const NO_LOADER_WARNING = …
```

## unusedEntries

function.

The entries of `key` that excused nothing this run.

```ts
function unusedEntries(entries: object, used: Iterable<string>): string[]
```
