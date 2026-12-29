---
paths:
  - apps/web/src/api/**
  - apps/web/src/*/server/**
  - apps/web/src/worker.ts
  - apps/web/src/config.ts
  - packages/kit-core/src/**
  - packages/kit-ai/src/**
  - packages/kit-agents/src/**
  - packages/kit-integrations/src/**
  - packages/kit-mcp/src/**
  - packages/kit-sdk/src/**
  - packages/kit-contracts/src/**
  - packages/shared/src/**
  - apps/web/src/*/public.ts
---

# API Patterns

Read the guide of what you touch: middleware and mount order,
`packages/kit-core/src/http/middleware/README.md`; services, realtime, feature flags,
`packages/kit-core/README.md`; roles and row visibility, `packages/kit-core/src/permissions/README.md`;
jobs and cron, `packages/kit-core/src/jobs/README.md`; models, chat, knowledge,
`packages/kit-ai/README.md`; agent runs, `packages/kit-agents/README.md`; MCP,
`packages/kit-mcp/README.md`; queries, `.claude/rules/kit/database.md`; tools,
`.claude/rules/kit/tools.md`.

## Mounting

- `apps/web/src/api/index.ts` exports `app` only; the Durable Object and Workflow classes stay in
  `worker.ts`, so tests can call `app.request` in Node
- **Auth is per mount**: a new authed router is an entry in the mount table, `['/api/x', xRouter]`, never
  auth inside a route file. Each middleware needs what the earlier ones set: do not reorder
- **A feature flag gates the mount**: `['/api/x', xRouter, requireFeature('x')]`, a 404. Never
  `access Feature:x`, which a global admin's `manage all` satisfies. A hook that creates rows, and a
  service behind a gated mount, check `hasFeature` themselves
- No body over 1 MB: a file is an upload target (`/api/uploads`)

## Routes are thin

A route validates, calls one service and returns. Routes are scaffold an app may rewrite, so **a
security check never lives only in a route**: the service asserts its ability first, then checks the raw
id (`requireUuid`), so 403 comes before 404.

```ts
router.post('/things', validate('json', createThingSchema), async c => {
  const ctx = requestCtx(c)
  const row = await createThingAs(ctx, ctx.valid<CreateThing>('json'))
  return c.json(row, 201)
})
```

- `createRouter()`, never `new Hono()`. `validate()`, never `zValidator`
- A domain or a plugin reads everything through `requestCtx(c)` (`@rocketflare/kit-sdk/http`), the kit's
  own routes through `withAuthAndDb(c)`; never `c.get('auth' | 'db')` by hand
- Throw typed errors (`http/errors.ts`, or `ctx.notFound()`…), never `c.json({ error }, 4xx)`
- A list answers `{ items, pagination }` from `paginationQuerySchema`; anything else is the bare object
- An owner-only action is `isOwnerLevel(auth)`, never `manage Tenant`, which support also holds
- An operation that needs several organisations calls `requireMultiTenant`
- A unit's rate limit is `rateLimit({ name, limit, window })` on the route. Take the limit from
  `RATE_LIMITS_PER_MINUTE` with `window: 60`: each has a Cloudflare limiter in both tomls, and any other
  limit waits for KV, about a third of a second, before the route starts
- Nothing imports from a route file
- **A new sign-in path asks the SSO policy before it admits anyone** (`ssoAllows`). A rewritten sign-in
  route calls kit-core's `identity/` flow and keeps none of its checks itself
- **Opening a magic link consumes nothing**: only the confirm page's button spends the token, because mail
  scanners open links
- Read the session cookie through `cookieJar(c)`, never by name: in development it is `dev-session-<port>`
- A return path passes `isSameOriginPath` (`packages/kit-contracts/src/paths.ts`) before any redirect

## Tenancy and visibility

- Every query filters by `tenantId` from the auth context, never from the body or the query string
- Row visibility is a second predicate, ANDed with the tenant's and never in its place. **A hidden row
  answers the same 404 as an absent one.** A restrictable resource is a `visibilityResources` entry,
  never a new `if (kind === …)`

## Contracts come first

Schema, then route, then UI and CLI: the kit's in `packages/kit-contracts/src/`, the app's in
`packages/shared/src/`. Never a response type in a route file. A route a kit client calls also has a
route contract (`defineRoute`, `packages/kit-contracts/src/routes/`) and a conformance suite. A rewritten
kit route still answers its contract: the same path and method, a response its schema parses, the declared
errors. Change the answer and the contract together, or the CLI and the UI hooks stop matching it.

## Background work: a route enqueues, never runs

| Work | Use |
|---|---|
| fire-and-forget, under 30 s | `ctx.enqueue`, or `enqueueJob(platformOf(c).jobs, …)` |
| several steps, retries, minutes | an agent run on the Workflow: `ctx.startAgentRun`, `enqueueRun` |
| periodic | a unit's `scheduledTasks`, with its expression in both tomls |

- Enqueue through the request's `platformOf(c).jobs`: it stamps who asked. Never set `actor` yourself
- **Pass every optional `units`, `after`, `cfg` and `platform` to the member, admin and sign-in services**,
  as the kit's routes do: left out, the units' hooks silently do not run
- What can outlive the response (email, activity, nudges) goes through `defer`, never awaited inline
  and never dropped. The magic-link email is sent inline: a person is waiting
- Concurrency is a claim row, never a `Map`
- Name a cron task's flag in the task (`{ feature }`); never check it per organisation inside
- A record names who acted: `recordActivityAs(db, input, auth.actor)`. Never rebuild an actor

## Streaming

Everything that can fail happens before the first frame. Inside the stream, write through
`streamDatabase(c)`, await every write and the tracer flush, and close it in `finally`: the request's
`db` is gone once the response returns. Never `streamSSE`.

## Reads

- A fact every invocation reads goes through `rememberForRequest` / `forgetForRequest`, its key starting
  with the tenant id and forgotten by every write to it. Never a module-level `Map`. **Never cache a
  membership, a role, a session, a budget or a cancel request**
- Start independent reads together, and judge them in their gates' order (`inOrder`). No query per row
  in a loop
- An API answer is `no-store` unless its handler sets `Cache-Control`. A route that answers 304 to an `ETag`
  sets its own (`private, …`), or the browser keeps nothing to compare

## Services and config

- A service is `(db, cfg, logger, …args)`. A capability (queue, storage, realtime) is passed in, never
  read from `c.env` inside it
- Nudge after the transaction commits, through the `realtime` the route passes
- Models only through kit-ai's resolver; never import an AI SDK or read `ai_configs`. A prompt is a
  registry entry; the app's wording for a kit prompt goes in `src/app-prompts.ts`
- Never log or return a credential (`hasCredential`, `redactSecrets`). A logged error is scrubbed of query
  parameters and credentials: log a value you need under its own field, never on the error
- A new var goes in the config slice of the lowest package that reads it, or the app's `appConfig`. Read
  it from `c.get('config')`, never `c.env` or `process.env`. The environment is `APP_ENV`, not
  `NODE_ENV`
- **Nothing reads a unit list while its module loads**: in an import cycle it is `undefined`, a crash the
  compiler cannot see. Take the list as an argument (`unitsOf(c)`, `ctx.units`)
