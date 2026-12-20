# `@rocketflare/kit-testkit/fixtures/upload-routes`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/fixtures/upload-routes.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Route-table entries for the three-step direct upload (`api.upload`).

**Functions:** [`uploadCalls`](#uploadcalls) · [`uploadRoutes`](#uploadroutes)

**Constants:** [`UPLOAD_ID`](#upload_id) · [`UPLOAD_PUT_URL`](#upload_put_url)

## UPLOAD_ID

const.

```ts
const UPLOAD_ID = '00000000-0000-4000-8000-0000000000aa'
```

## UPLOAD_PUT_URL

const.

```ts
const UPLOAD_PUT_URL = 'https://acct.r2.cloudflarestorage.com/bucket/tenants/t/key'
```

## uploadCalls

function.

The presign body, the PUT's init, and whether confirm was called.

```ts
function uploadCalls(fetchMock: Mock)
```

## uploadRoutes

function.

```ts
function uploadRoutes(confirm: RouteTable[string]): RouteTable
```
