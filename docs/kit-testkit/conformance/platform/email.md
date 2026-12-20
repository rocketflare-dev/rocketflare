# `@rocketflare/kit-testkit/conformance/platform/email`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/conformance/platform/email.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The CONFORMANCE suite for an inbound email message (`InboundEmail`), as the runtime hands it to a unit's email handler.

**Constants:** [`describeEmail`](#describeemail)

**Interfaces:** [`DeliveredEmail`](#deliveredemail) · [`EmailImplementation`](#emailimplementation) · [`InboundEmailSpec`](#inboundemailspec)

## DeliveredEmail

interface.

A message as a handler received it, and what the handler's answers did.

```ts
interface DeliveredEmail
```

- `readonly message: InboundEmail` — The message the handler was handed.
  - `readonly from: string` — The envelope sender.
  - `readonly to: string` — The envelope recipient.
  - `readonly headers: Headers`
  - `readonly raw: ReadableStream<Uint8Array>`
  - `readonly rawSize: number`
  - `setReject(reason: string): void` — Bounce the message with a permanent SMTP error carrying `reason`.
  - `forward(rcptTo: string, headers?: Headers): Promise<unknown>`
- `rejected(): string | null` — The reason the message was bounced with, or null.
- `forwarded(): { rcptTo: string; headers: Record<string, string> }[]` — Every forward, in order, its extra headers as a record.

## describeEmail

const.

```ts
const describeEmail = conformance(…)
```

## EmailImplementation

interface.

What a runtime hands the email suite.

```ts
interface EmailImplementation
```

- `readonly name: string` — The runtime's name, in the suite's title.
- `deliver(spec: InboundEmailSpec): Promise<DeliveredEmail>` — Deliver `spec` to a handler as the runtime does; answers what the handler received.

## InboundEmailSpec

interface.

One inbound message as the suite describes it.

```ts
interface InboundEmailSpec
```

- `from: string` — The envelope sender.
- `to: string` — The envelope recipient.
- `raw: string` — The whole RFC 822 message.
