# `@rocketflare/kit-testkit/conformance/platform/limits`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/conformance/platform/limits.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The CONFORMANCE suite for the limits capability (`Platform.rateLimiter`, a `RateLimiter`, and `Platform.locks`, a `Locks`).

**Constants:** [`describeLimits`](#describelimits)

**Interfaces:** [`LimitsImplementation`](#limitsimplementation) · [`LimitsInstance`](#limitsinstance)

## describeLimits

const.

```ts
const describeLimits = conformance(…)
```

## LimitsImplementation

interface.

What a runtime hands the limits suite.

```ts
interface LimitsImplementation
```

- `readonly name: string` — The runtime's name, in the suite's title.
- `readonly approximate?: true` — The limiter counts approximately.
- `create(): LimitsInstance`

## LimitsInstance

interface.

A fresh limiter and lock store, empty, over one clock the suite moves.

```ts
interface LimitsInstance
```

- `readonly rateLimiter: RateLimiter`
  - `check(key: string, options: RateLimitRequest): Promise<RateLimitDecision>`
- `readonly locks: Locks`
  - `acquire(key: string, ttlSeconds: number): Promise<boolean>`
  - `release(key: string): Promise<void>`
- `advance(ms: number): void` — Move the clock both read forward by `ms`.
