# `@rocketflare/kit-testkit/fixtures/per-app-vendor`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/fixtures/per-app-vendor.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

A generic per-app vendor, for a test of inbound webhooks in `app` mode.

**Functions:** [`perAppValidationAnswer`](#perappvalidationanswer) · [`signPerAppDelivery`](#signperappdelivery) · [`withPerAppServer`](#withperappserver) · [`withPerAppShared`](#withperappshared)

**Constants:** [`perapp`](#perapp) · [`PERAPP_AGENT`](#perapp_agent) · [`PERAPP_EVENT`](#perapp_event) · [`PERAPP_ID`](#perapp_id) · [`PERAPP_SECRET_KEY`](#perapp_secret_key) · [`PERAPP_SIGNATURE_HEADER`](#perapp_signature_header) · [`PERAPP_TIMESTAMP_HEADER`](#perapp_timestamp_header) · [`perappServer`](#perappserver) · [`perappShared`](#perappshared)

## perapp

const.

```ts
const perapp = defineIntegration(…)
```

## PERAPP_AGENT

const.

```ts
const PERAPP_AGENT = 'perapp.auto' as string as AgentKey
```

## PERAPP_EVENT

const.

```ts
const PERAPP_EVENT = 'perapp.changed'
```

## PERAPP_ID

const.

```ts
const PERAPP_ID = 'perapp'
```

## PERAPP_SECRET_KEY

const.

The config key holding the operator's app secret.

```ts
const PERAPP_SECRET_KEY = 'PERAPP_WEBHOOK_SECRET'
```

## PERAPP_SIGNATURE_HEADER

const.

```ts
const PERAPP_SIGNATURE_HEADER = 'x-perapp-signature'
```

## PERAPP_TIMESTAMP_HEADER

const.

```ts
const PERAPP_TIMESTAMP_HEADER = 'x-perapp-request-timestamp'
```

## perappServer

const.

```ts
const perappServer = { … }
```

## perappShared

const.

```ts
const perappShared: SharedPlugin
```

## perAppValidationAnswer

function.

What the vendor expects back to its URL validation.

```ts
async function perAppValidationAnswer(secret: string, plainToken: string)
```

## signPerAppDelivery

function.

The headers the vendor sends with `rawBody`, signed with `secret` at `timestamp` (default now).

```ts
async function signPerAppDelivery( secret: string, rawBody: string, timestamp: Date = new Date() ): Promise<Record<string, string>>
```

## withPerAppServer

function.

```ts
function withPerAppServer<B extends ServerBarrelLike>(actual: B): B
```

## withPerAppShared

function.

```ts
function withPerAppShared<B extends SharedBarrelLike>(actual: B): B
```
