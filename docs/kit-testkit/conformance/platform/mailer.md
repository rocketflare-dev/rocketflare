# `@rocketflare/kit-testkit/conformance/platform/mailer`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/conformance/platform/mailer.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The CONFORMANCE suite for the runtime's own outbound email sender (`Mailer`, `platform.mailer`).

**Constants:** [`describeMailer`](#describemailer)

**Interfaces:** [`MailerImplementation`](#mailerimplementation) · [`MailerInstance`](#mailerinstance) · [`SentMail`](#sentmail)

## describeMailer

const.

```ts
const describeMailer = conformance(…)
```

## MailerImplementation

interface.

What a runtime hands the mailer suite.

```ts
interface MailerImplementation
```

- `readonly name: string` — The runtime's name, in the suite's title.
- `create(): MailerInstance` — A fresh mailer that has sent nothing.

## MailerInstance

interface.

A fresh mailer, and the probes its interface hides.

```ts
interface MailerInstance
```

- `readonly mailer: Mailer`
  - `readonly provider: string` — Which sender this is — what a log line names.
  - `send(message: OutgoingEmail): Promise<{ id?: string }>`
- `sent(): SentMail[]` — Every message the runtime accepted, in order.
- `refuse(error: Error): void` — Make every later send be refused with `error`.

## SentMail

interface.

One message as it reached the runtime, the sender as `{ name?, address }`.

```ts
interface SentMail
```

- `from: { name?: string; address: string }`
- `to: string`
- `subject: string`
- `html: string`
- `text: string`
- `bcc?: string`
- `replyTo?: string`
- `headers?: Record<string, string>`
