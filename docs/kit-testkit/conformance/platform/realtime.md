# `@rocketflare/kit-testkit/conformance/platform/realtime`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/conformance/platform/realtime.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The CONFORMANCE suite for the realtime capability (`Platform.realtime`, a `RealtimeHub`).

**Constants:** [`describeRealtime`](#describerealtime)

**Interfaces:** [`RealtimeClient`](#realtimeclient) · [`RealtimeImplementation`](#realtimeimplementation) · [`RealtimeInstance`](#realtimeinstance)

## describeRealtime

const.

```ts
const describeRealtime = conformance(…)
```

## RealtimeClient

interface.

One admitted connection, as its client sees it.

```ts
interface RealtimeClient
```

- `frames(): readonly string[]` — The text frames received, in arrival order.
- `closeCode(): number | null` — The code the hub closed the connection with; `null` while it is open.
- `close(): void` — The client goes away.

## RealtimeImplementation

interface.

What a runtime hands the realtime suite.

```ts
interface RealtimeImplementation
```

- `readonly name: string` — The runtime's name, in the suite's title.
- `create(): RealtimeInstance`

## RealtimeInstance

interface.

A fresh hub with no connections, and the probe the interface hides.

```ts
interface RealtimeInstance
```

- `readonly hub: RealtimeHub`
  - `accept(request: Request, member: RealtimeMember): Promise<Response>` — Hand the upgrade request over.
- `clientOf(response: Response): RealtimeClient` — The connection `hub.accept` admitted when it answered `response`.
