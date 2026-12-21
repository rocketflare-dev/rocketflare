# `@rocketflare/kit-testkit/fixtures/request`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/fixtures/request.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

`request(path, init?)` drives the real Hono app with test bindings and a collecting ExecutionContext, then drains `waitUntil` so the per-request DB close (middleware/database.ts) has completed before assertions run — the production path, no test hooks in src/.

**Functions:** [`buildAppNow`](#buildappnow) · [`json`](#json) · [`request`](#request)

**Interfaces:** [`RequestOptions`](#requestoptions)

## buildAppNow

function.

Build the app now, over the units installed now (it is otherwise built at its first request), so a file that splices fixture units in (`withServerPlugins`) never becomes the set it is built over.

```ts
async function buildAppNow(): Promise<void>
```

## json

function.

```ts
async function json<T = unknown>(res: Response): Promise<T>
```

## request

function.

```ts
async function request( path: string, init: RequestInit = {}, options: RequestOptions = {} ): Promise<Response>
```

## RequestOptions

interface.

```ts
interface RequestOptions
```

- `env?: TestEnv` — Defaults to a fresh `createTestEnv()`.
- `app?: Hono<AppEnv>` — Another `Hono<AppEnv>` (e.g. a router under test) instead of the full app.
- `json?: unknown` — JSON body convenience — sets Content-Type and stringifies.
