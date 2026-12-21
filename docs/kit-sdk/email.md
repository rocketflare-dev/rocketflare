# `@rocketflare/kit-sdk/email`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/email.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Email.

**Functions:** [`emailButton`](#emailbutton) · [`emailCtx`](#emailctx) · [`emailLocalPart`](#emaillocalpart) · [`emailShell`](#emailshell) · [`emailSubaddress`](#emailsubaddress) · [`enqueueEmail`](#enqueueemail) · [`escapeHtml`](#escapehtml) · [`queueEmail`](#queueemail) · [`writeEmail`](#writeemail)

**Constants:** [`EMAIL_CATCH_ALL`](#email_catch_all)

**Interfaces:** [`EmailCtx`](#emailctx-1) · [`EmailHandler`](#emailhandler) · [`EmailRef`](#emailref) · [`QueuedEmail`](#queuedemail)

**Types:** [`EmailContext`](#emailcontext) · [`PluginEmailMessage`](#pluginemailmessage)

## EMAIL_CATCH_ALL

const. Declared in `packages/kit-core/src/email/internal/email-address.ts`.

The catch-all local part.

```ts
const EMAIL_CATCH_ALL = '*'
```

## emailButton

function. Declared in `packages/kit-core/src/email/internal/layout.ts`.

The call-to-action.

```ts
function emailButton(url: string, label: string): string
```

## EmailContext

type. Declared in `packages/kit-core/src/email/internal/inbound.ts`.

What an email handler is given — the cron's context, for the same reasons.

```ts
type EmailContext = TaskContext
```

Members of `TaskContext` (`packages/kit-core/src/jobs/internal/scheduled.ts`):

- `env: RegisteredBindings`
- `config: AppConfig`
- `db: Database`
- `logger: Logger`
- `platform: Platform` — The tick's platform (`src/platform/types.ts`), built once per tick by the app's host.
  - `readonly jobs: Jobs | null` — The background-job producer.
  - `readonly storage: StorageService | null` — The default object store (uploads, avatars, documents).
  - `bucket(binding: string, s3Name?: string): StorageService | null` — Kit-only.
  - `readonly realtime: RealtimeHub | null` — Socket fan-out and the `/ws` upgrade.
  - `readonly runs: RunEngine | null` — Durable agent runs.
  - `readonly rateLimiter: RateLimiter | null` — Per-IP throttling; absent = no limit.
  - `readonly locks: Locks | null` — Per-operation mutex; absent = the operation simply runs.
  - `readonly publicSiteSwitches: PublicSiteSwitches | null` — Kit-only.
  - `readonly ai: ModelRuntime | null` — Kit-only.
  - `readonly converter: DocumentConverter | null` — Document → markdown; absent = only text-like uploads are indexable.
  - `readonly mailer: Mailer | null` — The runtime's own email sender; absent = Resend (or logging) only.
  - `readonly versionId: string | null` — Kit-only.
  - `readonly dispatch?: Dispatcher | null` — Kit-only.
  - `readonly telemetry?: Telemetry | null` — The APP's telemetry, not the runtime's.
- `units: readonly CoreUnit[]` — The app's units (`kit.units`), as the tick's host holds them.
- `contracts: KitContracts` — The app's contracts (`kit.contracts`), as the tick's host holds them.
- `waitUntil: (p: Promise<unknown>) => void` — `ctx.waitUntil` — for fire-and-forget side effects that must outlive the task.
- `tenantsOff?: ReadonlySet<string>` — The organisations where this task's unit is turned off (Settings → Domains).
- `actor: Actor` — The system actor of the unit that registered the task.

## emailCtx

function.

Adapt the core `EmailContext`.

```ts
function emailCtx(ctx: EmailContext): EmailCtx
```

## EmailCtx

interface.

One inbound message's context.

```ts
interface EmailCtx extends PluginContext, BackgroundMethods
```

- `waitUntil(promise: Promise<unknown>): void`

Inherited from [`PluginContext`](types.md#plugincontext).

Inherited from [`BackgroundMethods`](jobs.md#backgroundmethods-1).

## EmailHandler

interface.

A `ServerPlugin.emailHandlers` entry, typed against the runtime's message (`PluginEmailMessage`); the kit's dispatch reads only the neutral `InboundEmail` part.

```ts
interface EmailHandler extends CoreEmailHandler<PluginEmailMessage>
```

Inherited from `EmailHandler` (`packages/kit-core/src/email/internal/inbound.ts`):

- `localPart: string` — The recipient's local part this handler owns, lower-case and without a `+tag` (`receipts`), or `*` for every address no other handler claims.
- `name: string` — A name for the logs.
- `handle(message: M, ctx: EmailContext): Promise<void>`

## emailLocalPart

function. Declared in `packages/kit-core/src/email/internal/email-address.ts`.

`Receipts+Proton@Example.com` → `receipts`.

```ts
function emailLocalPart(address: string): string
```

## EmailRef

interface.

A written outbox row, as its `email.send` job names it.

```ts
interface EmailRef
```

- `emailId: string`
- `tenantId: string | null` — The organisation the row is for; `null` for a message tied to none.

## emailShell

function. Declared in `packages/kit-core/src/email/internal/layout.ts`.

A whole HTML document.

```ts
function emailShell( cfg: Pick<CoreConfig, 'APP_NAME'>, title: string, bodyHtml: string ): string
```

## emailSubaddress

function. Declared in `packages/kit-core/src/email/internal/email-address.ts`.

`receipts+proton@example.com` → `proton`; null when the address carries no tag.

```ts
function emailSubaddress(address: string): string | null
```

## enqueueEmail

function.

The second half.

```ts
async function enqueueEmail( ctx: Pick<PluginContext, 'platform' | 'actor'>, ref: EmailRef ): Promise<void>
```

## escapeHtml

function. Declared in `packages/kit-core/src/email/internal/layout.ts`.

Escape a value for an email body or attribute.

```ts
function escapeHtml(value: string): string
```

## PluginEmailMessage

type.

The message a plugin's handler receives.

```ts
type PluginEmailMessage = RegisteredEmailMessage<InboundEmail> extends infer M extends InboundEmail ? M : InboundEmail
```

## QueuedEmail

interface.

A transactional email a unit queues.

```ts
interface QueuedEmail
```

- `to: string`
- `subject: string`
- `html: string`
- `text?: string`
- `link?: string` — The one URL the recipient must reach.
- `reason: string` — Why it is sent (`<unit id>.<what>`), kept on the outbox row after the send for support.
- `tenantId: string | null` — The organisation it is for; `null` for a message tied to none.

## queueEmail

function.

Queue a transactional email from any context (a route's, a job's, a cron task's, an inbound email's).

```ts
async function queueEmail( ctx: Pick<PluginContext, 'db' | 'platform' | 'actor'>, email: QueuedEmail ): Promise<{ emailId: string }>
```

## writeEmail

function.

The first half of `queueEmail`, for an email that must commit with the change that caused it.

```ts
async function writeEmail( ctx: Pick<PluginContext, 'db' | 'platform' | 'actor'>, email: QueuedEmail ): Promise<EmailRef>
```
