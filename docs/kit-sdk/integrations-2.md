# `@rocketflare/kit-sdk/integrations`, part 2

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/integrations.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Integrations (`kit:integrations`).

The contents are in [`@rocketflare/kit-sdk/integrations`](integrations.md).

## WebhookTarget

interface. Declared in `packages/kit-integrations/src/webhooks-receive.ts`.

Which route a delivery came to, and the id in its path.

```ts
interface WebhookTarget
```

- `readonly mode: IntegrationWebhookMode`
- `readonly id: string`
