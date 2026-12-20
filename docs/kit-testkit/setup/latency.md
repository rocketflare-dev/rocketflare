# `@rocketflare/kit-testkit/setup/latency`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/setup/latency.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

How much every vitest time limit scales on this target (`vitest.config.ts` — the ONE place timeouts scale).

**Functions:** [`latencyFactor`](#latencyfactor) · [`scanTimeout`](#scantimeout)

**Constants:** [`BASE_ASYNC_UTIL_TIMEOUT_MS`](#base_async_util_timeout_ms) · [`BASE_HOOK_TIMEOUT_MS`](#base_hook_timeout_ms) · [`BASE_TEARDOWN_TIMEOUT_MS`](#base_teardown_timeout_ms) · [`BASE_TEST_TIMEOUT_MS`](#base_test_timeout_ms) · [`SCAN_BASE_MS`](#scan_base_ms) · [`SCAN_PER_FILE_MS`](#scan_per_file_ms)

## BASE_ASYNC_UTIL_TIMEOUT_MS

const.

How long Testing Library's `findBy…` and `waitFor` wait (its own default is 1 s).

```ts
const BASE_ASYNC_UTIL_TIMEOUT_MS = 5_000
```

## BASE_HOOK_TIMEOUT_MS

const.

```ts
const BASE_HOOK_TIMEOUT_MS = 30_000
```

## BASE_TEARDOWN_TIMEOUT_MS

const.

```ts
const BASE_TEARDOWN_TIMEOUT_MS = 10_000
```

## BASE_TEST_TIMEOUT_MS

const.

The base time limits, before `latencyFactor`.

```ts
const BASE_TEST_TIMEOUT_MS = 20_000
```

## latencyFactor

function.

How much every vitest time limit scales on this target (`vitest.config.ts` — the ONE place timeouts scale).

```ts
function latencyFactor(env: Record<string, string | undefined>): number
```

## SCAN_BASE_MS

const.

`scanTimeout`'s fixed part.

```ts
const SCAN_BASE_MS = 5_000
```

## SCAN_PER_FILE_MS

const.

`scanTimeout`'s part per file scanned.

```ts
const SCAN_PER_FILE_MS = 10
```

## scanTimeout

function.

The time limit for a test that scans the whole tree (every source file, a parse each).

```ts
function scanTimeout( files: number, env: Record<string, string | undefined>, { base = SCAN_BASE_MS, perFile = SCAN_PER_FILE_MS }: { base?: number; perFile?: number } = {} ): number
```
