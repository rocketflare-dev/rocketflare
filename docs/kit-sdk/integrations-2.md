# `@rocketflare/kit-sdk/integrations`, part 2

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/integrations.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Integrations (`kit:integrations`).

The contents are in [`@rocketflare/kit-sdk/integrations`](integrations.md).

## signStandardWebhook

function. Declared in `packages/kit-core/src/identity/idp/internal/standard-webhooks.ts`.

A Promise of the `webhook-*` headers (async: the HMAC is Web Crypto's) that sign `body` with `secret` (`whsec_` and the base64 of the key), as a sender writes them.

```ts
async function signStandardWebhook( secret: string, input: { id: string; body: string; timestamp?: Date } ): Promise<{ 'webhook-id': string; 'webhook-timestamp': string; 'webhook-signature': string }>
```

## standardWebhooks

const. Declared in `packages/kit-integrations/src/standard-webhooks.ts`.

For an outbound handler whose target expects Standard Webhooks.

```ts
const standardWebhooks = { … }
```

## WebhookTarget

interface. Declared in `packages/kit-integrations/src/webhooks-receive.ts`.

Which route a delivery came to, and the id in its path.

```ts
interface WebhookTarget
```

- `readonly mode: IntegrationWebhookMode`
- `readonly id: string`
