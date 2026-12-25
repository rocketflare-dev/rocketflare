# `@rocketflare/kit-sdk/realtime-step`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/realtime-step.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

A nudge from somewhere with no `waitUntil` — a queue handler, a cron task, a Workflow step.

**Functions:** [`stepRealtime`](#steprealtime)

**Interfaces:** [`StepRealtime`](#steprealtime-1)

## stepRealtime

function.

A collecting `Realtime` over a hub (`null`: every nudge a no-op).

```ts
function stepRealtime( hub: RealtimeHub | null, ctx?: Pick<PluginContext, 'db' | 'platform' | 'units' | 'logger'> ): StepRealtime
```

## StepRealtime

interface.

```ts
interface StepRealtime
```

- `realtime: Realtime` — The `Realtime` a core-shaped service takes as its trailing optional argument.
- `settle(): Promise<void>` — Await every send collected so far.
- `nudgeEntity(tenantId: string, entity: string, id?: string): Promise<void>`
- `send(event: RealtimeEvent): Promise<void>`
- `sendToUser(userId: string, event: RealtimeEvent): Promise<void>`
- `sendToUsers(userIds: string[], event: RealtimeEvent): Promise<void>`
