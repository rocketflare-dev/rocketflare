# `@rocketflare/kit-testkit/setup/network-guard`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/setup/network-guard.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The api suites never reach the internet.

**Functions:** [`installNetworkGuard`](#installnetworkguard) · [`isLocalUrl`](#islocalurl)

**Classes:** [`OutboundNetworkError`](#outboundnetworkerror)

## installNetworkGuard

function.

```ts
function installNetworkGuard(): void
```

## isLocalUrl

function.

This machine.

```ts
function isLocalUrl(url: string): boolean
```

## OutboundNetworkError

class.

```ts
class OutboundNetworkError extends TypeError
```

- `constructor(readonly url: string)`
