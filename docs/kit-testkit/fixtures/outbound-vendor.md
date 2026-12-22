# `@rocketflare/kit-testkit/fixtures/outbound-vendor`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/fixtures/outbound-vendor.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

A fixture integration with one outbound webhook, for a test of the whole path an event takes out of the app.

**Functions:** [`withOutboundVendorServer`](#withoutboundvendorserver) · [`withOutboundVendorShared`](#withoutboundvendorshared)

**Constants:** [`OUTBOUND_VENDOR_EVENT`](#outbound_vendor_event) · [`OUTBOUND_VENDOR_ID`](#outbound_vendor_id) · [`OUTBOUND_VENDOR_KEY`](#outbound_vendor_key) · [`OUTBOUND_VENDOR_SECRET`](#outbound_vendor_secret) · [`outboundVendor`](#outboundvendor) · [`outboundVendorServer`](#outboundvendorserver) · [`outboundVendorShared`](#outboundvendorshared)

## OUTBOUND_VENDOR_EVENT

const.

A plain literal, never the registry's type, so its ledger row is the same in every app.

```ts
const OUTBOUND_VENDOR_EVENT: 'kit.agent-run.settled'
```

## OUTBOUND_VENDOR_ID

const.

```ts
const OUTBOUND_VENDOR_ID = 'outbound-vendor'
```

## OUTBOUND_VENDOR_KEY

const.

The key of its one webhook inside the integration.

```ts
const OUTBOUND_VENDOR_KEY = 'settled'
```

## OUTBOUND_VENDOR_SECRET

const.

The secret the fixture signs with (`whsec_` and the base64 of the key).

```ts
const OUTBOUND_VENDOR_SECRET = 'whsec_b3V0Ym91bmQtdmVuZG9yLXRlc3Qtc2VjcmV0LTAxMjM0NTY3'
```

## outboundVendor

const.

```ts
const outboundVendor = defineIntegration(…)
```

## outboundVendorServer

const.

```ts
const outboundVendorServer = { … }
```

## outboundVendorShared

const.

```ts
const outboundVendorShared: SharedPlugin
```

## withOutboundVendorServer

function.

```ts
function withOutboundVendorServer<B extends ServerBarrelLike>(actual: B): B
```

## withOutboundVendorShared

function.

```ts
function withOutboundVendorShared<B extends SharedBarrelLike>(actual: B): B
```
