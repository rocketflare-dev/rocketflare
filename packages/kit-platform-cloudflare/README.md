# @rocketflare/kit-platform-cloudflare

Cloudflare's implementation of kit-core's `Platform`, the Worker's entry handlers, and the Workflow and
Durable Object classes Cloudflare constructs. The one package that reads a Worker binding.

**Not here:** the interface (`packages/kit-core/src/platform/types.ts`); the run's durable body
(`packages/kit-agents/src/runtime/README.md`); the jobs consumer, the cron dispatcher and the email
dispatcher (`kit-core`); the tomls and the Worker entry (the app's). Cloudflare's own rules (the two tomls,
limits, Workflows, running the entry points locally): `.claude/rules/kit/cloudflare.md`.

## Where it sits

Imports: `@rocketflare/kit-contracts`, `@rocketflare/kit-core`, `@rocketflare/kit-ai`,
`@rocketflare/kit-agents`.

No neutral package imports this one: that keeps the rest of the kit portable.

A plugin never imports this package: it reaches the platform through its context.

## Folders

| Folder | What lives there |
|---|---|
| (root) | flat: one adapter per Platform capability, the Workflow and Durable Object classes |
| `internal/` | parts of the adapters, and one Worker invocation outside a request (`invocation.ts`) |
| `testing/` | the binding fakes the test kit builds on |

## How it works

`apps/web/src/worker.ts` exports this package's handlers and declares the two classes. Each handler builds
the app's config and `cloudflarePlatform(env, config)` once per invocation and hands them to kit-core's
neutral dispatcher.

## Where a new thing goes

- **A capability:** a neutral interface in kit-core with a conformance suite
  (`packages/kit-testkit/src/conformance/platform/`), then one adapter file here, built in `platform.ts`,
  answering `null` without its binding. The binding goes in both tomls
- **A binding read:** the adapter that owns the binding, never another file or package
- **A Worker entry or class:** a handler or a class factory here, exported or declared in
  `apps/web/src/worker.ts`
- **A binding fake:** `testing/internal/`

## Rules you must not break

- **Never import `cloudflare:workers` outside this package**, and never hand a binding to kit code
- `cloudflarePlatform` makes closures only: no I/O, and never cached across invocations
- **A class Cloudflare constructs is declared `class … extends create…(…) {}`** in the Worker entry, never
  `export const`: the generated binding type becomes `any`
- A fact about Workflows goes in `agent-run.ts` or `step.ts`; a rule about the run goes in kit-agents' body
- **The relay (`dispatch.ts`) admits a request only with the secret, compared in constant time, and on
  `DISPATCH_HOST`**; anything else goes to the app unchanged. `request.cf` proves nothing. It is a `fetch` to
  the default entry point, never RPC, or the work is not placed near the database. Relayed work is never
  relayed again
- An upload URL signs the headers that limit it (`internal/sigv4.ts`): an unsigned one is no limit
- The key `public-site-switch:<unit id>` is a stored format. Changing it forgets every switch
- **The hub believes its identity headers** (`internal/hub-headers.ts`), because only `realtime.ts` builds
  them, on a fresh request, from the membership the route resolved. Never forward a client's headers
- `internal/hub-headers.ts` stays a leaf, so `realtime.ts` does not load the Durable Object class

## Testing it

What a package test may import and how to run it: `.claude/rules/kit/testing.md`.

- `pnpm test api config packages/kit-platform-cloudflare/tests` (in an app:
  `pnpm test --kit kit-platform-cloudflare`)
- `pnpm --filter @rocketflare/kit-platform-cloudflare typecheck`
- Tests run under Node with `cloudflare:workers` replaced by a stub, so an import mistake passes them: start
  `pnpm dev` after changing an entry or a class
