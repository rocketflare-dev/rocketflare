# The plugin API

**Generated. Do not edit.** `node packages/kit-tools/bin/plugin-api-doc.mjs` writes this file and
`packages/kit-tools/plugin-surface.json` from the source of the plugin entries, and the kit's CI
(`.github/workflows/kit.yml`) regenerates both and diffs them. **A diff failure means a file is
stale. Run the script and commit what it writes.**

A plugin is a package (`packages/plugin-<id>/`) that imports the kit's packages and nothing of the
app: **it imports the kit's PUBLIC subpaths, and receives everything else as injected context**
(`ctx.units`, `ctx.contracts`, `ctx.platform`, `ctx.actor`). The kit SDK,
`@rocketflare/kit-sdk`, is the surface written for it; the entries below are its subpaths and the
handful beside them a plugin reaches for. Any other public subpath of a kit package is importable too
(`docs/CONCEPTS.md` §21; every public name is a row of `packages/kit-tools/ledger/`). An internal or private module
never is: `pnpm plugin check` fails it (`packages/kit-testkit/src/fixtures/plugins.ts` holds the
rule, and every diagnostic carries the replacement import).

**How a plugin is held to a kit.** By name and by its own typecheck, nothing else. Its
`plugin.json` records `uses`, the kit names it imports (`pnpm plugin export` writes it), and
`kit`, the kit releases it builds on, as an npm range (`">=1.0.0 <2"`). `pnpm plugin check`
fails a name the kit's ledger does not have and warns on a deprecated one; a kit outside the range
is a report item, never a refusal. The kit's ledger and its deprecation rule (a public name is
deprecated in a released ledger before it is removed) are the promise.

- **What to import for a job** — "handle a request", "enqueue a job", "prove tenant isolation" —
  is the index in `.claude/skills/rf-plugin/reference.md` ("What you want to do").
- **A member's signature**: for a `@rocketflare/kit-sdk` or `@rocketflare/kit-testkit` entry, its page under `docs/kit-sdk/` or `docs/kit-testkit/`
  (linked below: each export's signature and docblock, each interface's members); for any other
  entry, the entry's own file.
- **Every member, by entry** is `packages/kit-tools/plugin-surface.json`.

## The entries

| Import | File | For |
|---|---|---|
| [`@rocketflare/kit-sdk/access`](kit-sdk/access.md) | `packages/kit-sdk/src/access.ts` | Row visibility for a plugin's own rows. |
| [`@rocketflare/kit-sdk/agent-runs`](kit-sdk/agent-runs.md) | `packages/kit-sdk/src/agent-runs.ts` | `startAgentRun` — how a plugin starts an agent run from somewhere with no HTTP request. |
| [`@rocketflare/kit-sdk/ai`](kit-sdk/ai.md) | `packages/kit-sdk/src/ai.ts` | Agent tools and agents, as a plugin writes them. |
| [`@rocketflare/kit-sdk/assembly`](kit-sdk/assembly.md) | `packages/kit-sdk/src/assembly.ts` | Putting a plugin together. |
| [`@rocketflare/kit-sdk/auth`](kit-sdk/auth.md) | `packages/kit-sdk/src/auth.ts` | Who is asking, and what they may do. |
| [`@rocketflare/kit-sdk/chat`](kit-sdk/chat.md) | `packages/kit-sdk/src/chat.ts` | `streamChat` — a scoped, streamed chat turn for a plugin route, in AG-UI. |
| [`@rocketflare/kit-sdk/db`](kit-sdk/db.md) | `packages/kit-sdk/src/db.ts` | Database access and the lifecycle contexts that have a `db` but no request. |
| [`@rocketflare/kit-sdk/email`](kit-sdk/email.md) | `packages/kit-sdk/src/email.ts` | Email. |
| [`@rocketflare/kit-sdk/emit`](kit-sdk/emit.md) | `packages/kit-sdk/src/emit.ts` | Plugin events. |
| [`@rocketflare/kit-sdk/errors`](kit-sdk/errors.md) | `packages/kit-sdk/src/errors.ts` | The host's HTTP error classes, for code a plugin runs outside a route — a tool handler, a job, an agent step — where there is no `RequestCtx` and so no `ctx.notFound()` / `ctx.forbidden()`. |
| [`@rocketflare/kit-sdk/events`](kit-sdk/events.md) | `packages/kit-sdk/src/events.ts` | Realtime nudges, notifications, activity and Durable Objects. |
| [`@rocketflare/kit-sdk/http`](kit-sdk/http.md) | `packages/kit-sdk/src/http.ts` | `RequestCtx` — everything a plugin's route handler needs, as one injected object. |
| [`@rocketflare/kit-sdk/identity`](kit-sdk/identity.md) | `packages/kit-sdk/src/identity.ts` | `identityFor(c, pluginId)` — how a plugin signs a person in and provisions memberships without touching `user_sessions`, cookie flags, sign-up rules or `tenant_users` itself. |
| [`@rocketflare/kit-sdk/integrations`](kit-sdk/integrations.md) | `packages/kit-sdk/src/integrations.ts` | Integrations (`kit:integrations`). |
| [`@rocketflare/kit-sdk/jobs`](kit-sdk/jobs.md) | `packages/kit-sdk/src/jobs.ts` | Background work. |
| [`@rocketflare/kit-sdk/knowledge`](kit-sdk/knowledge.md) | `packages/kit-sdk/src/knowledge.ts` | Putting text into the knowledge base from a plugin — how a connector makes a synced message, event or file something chat and agents can retrieve. |
| [`@rocketflare/kit-sdk/observability`](kit-sdk/observability.md) | `packages/kit-sdk/src/observability.ts` | Logging and tracing, as a plugin sees them. |
| [`@rocketflare/kit-sdk/plugin-types`](kit-sdk/plugin-types.md) | `packages/kit-sdk/src/plugin-types.ts` | The Worker half of a plugin. |
| [`@rocketflare/kit-sdk/public`](kit-sdk/public.md) | `packages/kit-sdk/src/public.ts` | `PublicCtx` — what a plugin's PUBLIC route handler is handed. |
| [`@rocketflare/kit-sdk/realtime-step`](kit-sdk/realtime-step.md) | `packages/kit-sdk/src/realtime-step.ts` | A nudge from somewhere with no `waitUntil` — a queue handler, a cron task, a Workflow step. |
| [`@rocketflare/kit-sdk/schema-symbols`](kit-sdk/schema-symbols.md) | `packages/kit-sdk/src/schema-symbols.ts` | The schema kit — the build-time symbols a plugin's table file needs at MODULE scope. |
| [`@rocketflare/kit-sdk/secrets`](kit-sdk/secrets.md) | `packages/kit-sdk/src/secrets.ts` | A tenant's credentials at rest, as a plugin stores them. |
| [`@rocketflare/kit-sdk/types`](kit-sdk/types.md) | `packages/kit-sdk/src/types.ts` | The plugin context family — the base every execution context extends, and the handful of types a plugin must be able to NAME rather than receive. |
| [`@rocketflare/kit-sdk/ui-kit`](kit-sdk/ui-kit.md) | `packages/kit-sdk/src/ui-kit.ts` | The COMPONENTS half of the UI kit — for a plugin's PAGES, never for its `ui/index.ts`. |
| [`@rocketflare/kit-sdk/ui-chat`](kit-sdk/ui-chat.md) | `packages/kit-sdk/src/ui-chat.ts` | A chat about what a page shows, for a unit's or the app's own page. |
| [`@rocketflare/kit-sdk/ui-runs`](kit-sdk/ui-runs.md) | `packages/kit-sdk/src/ui-runs.ts` | The RUN half of the UI kit — for a unit's page that shows one agent run live, the way the kit's own run page does. |
| [`@rocketflare/kit-sdk/ui-wiring`](kit-sdk/ui-wiring.md) | `packages/kit-sdk/src/ui-wiring.ts` | The WIRING half of the UI kit — the only host module a plugin's `ui/index.ts` may import. |
| [`@rocketflare/kit-sdk/units`](kit-sdk/units.md) | `packages/kit-sdk/src/units.ts` | `ctx.units` as a unit reads it. |
| [`@rocketflare/kit-sdk/upload-targets`](kit-sdk/upload-targets.md) | `packages/kit-sdk/src/upload-targets.ts` | A plugin's (or a domain's) declared upload target, adapted to the kit's own `UploadTarget` (`@rocketflare/kit-core/files/upload-targets`). |
| [`@rocketflare/kit-sdk/uploads`](kit-sdk/uploads.md) | `packages/kit-sdk/src/uploads.ts` | A plugin's upload target (`ServerPlugin.uploadTargets`). |
| [`@rocketflare/kit-sdk/workflow`](kit-sdk/workflow.md) | `packages/kit-sdk/src/workflow.ts` | `WorkflowCtx` — a plugin's half of a durable multi-step run. |
| `@rocketflare/kit-contracts/plugins/api` | `packages/kit-contracts/src/plugins/api.ts` | What a plugin's CONTRACT module imports: the error envelope, pagination, `SharedPlugin`. |
| `@rocketflare/kit-cli/plugins/api` | `packages/kit-cli/src/plugins/api.ts` | The CLI half: the one `fetch` site, the exit codes, the output helpers. |
| `@rocketflare/kit-cli/plugins/types` | `packages/kit-cli/src/plugins/types.ts` | `CliPlugin` and the `action()` wrapper it registers with. |
| [`@rocketflare/kit-testkit/integration`](kit-testkit/integration.md) | `packages/kit-testkit/src/integration.ts` | The harness: a real database, the real Hono app, real bindings-shaped stubs, the provider tree. |
| [`@rocketflare/kit-testkit/integrations`](kit-testkit/integrations.md) | `packages/kit-testkit/src/integrations.ts` | `@testkit/integrations`. |
| [`@rocketflare/kit-testkit/unit`](kit-testkit/unit.md) | `packages/kit-testkit/src/unit.ts` | Builders for the context family, for tests that never touch data. |

**The registered types** (`JobType`, `JobOf`, `AgentKey`, `AgentRun`, `FeatureName`,
`Subjects`…) are `@rocketflare/kit-contracts/registry/<module>`. A merged value (the app's job
types, flags or agents) is read from the context, `ctx.contracts`, and in a test from
`testContracts()` (`@rocketflare/kit-testkit/unit`). The app's own `@rocketflare/shared` is the
app's. A published plugin never imports it (another app has none like it): its contracts are its
own `contracts` entry. An app-owned plugin package may (`"@rocketflare/shared": "workspace:*"` in
its `package.json`): the package-boundary lint allows it and `plugin check` does not warn on it,
so such a package is the app's and is not published as it stands. Helpers several of the app's own
plugins share live there, in a folder of the app's own (`packages/shared/src/<name>/`), never under
`packages/shared/src/plugins/`, which holds 0.x plugin trees.

## Your own host files, and what the manifest writes outside your roots

- **`@/host/<id>/*`** — `apps/web/src/host/<id>/`, code the plugin seeded through `hostFiles`
  and the developer owns since (a generated content module, say). A plugin may import its OWN
  id's directory and no other (`packages/kit-testkit/src/fixtures/plugins.ts`); it resolves through the existing
  `@/*` alias, so no tsconfig, Vite or wrangler change. Not ledgered: the kit provides none of it.
- **`skills`** — `skills/<dir>/` → `.claude/skills/<dir>/`, `<dir>` being `<id>` or `<id>-*`.
  Replaced on upgrade, deleted on remove.
- **`claudeHooks`** — `{ "<Event>": [{ "command", "matcher"?, "timeout"? }] }`, merged into
  `.claude/settings.json`. A command is only `node "$CLAUDE_PROJECT_DIR/.claude/skills/<dir>/<script>"`
  (plus plain flags) over a script one of its declared skills ships; the skill directory is how the
  plugin's entries are found again. Replaced on upgrade, removed exactly on remove.
- **`hostFiles`** — `[{ "path", "from" }]`, a file or a directory seeded into `docs/<id>/`,
  `apps/web/public/<id>/` or `apps/web/src/host/<id>/` only where absent. Never touched by
  upgrade, left in place by remove. `apps/web/public/` is served at `/` in dev and copied into
  `dist/ui` by the build (`serveHostPublic`): `apps/web/public/<id>/x.png` is `/<id>/x.png`. In a plugin package `from` is a package path (a `seed/`
  folder), and only the scaffold imports `@/host/<id>/*`: the assembly hands it to the engine.
- **`content`** — paths in those three places, a file or a folder, whose Markdown, JSON and pictures the
  app only shows. CI gates a pull request of nothing else as it gates documents: it runs the plugin's tests
  in the app and those that import or read the content, not the rest. So keep the content as data, loaded on
  first use and never imported as code, and ship a test in the scaffold that a generated file matches its source.
- **`dev`** and **`appOwned`** — the dev wiring the kit reads from the manifest
  (aliases, dev and build processes; `.claude/skills/rf-plugin/reference.md`, "The manifest"; `coreEdits` is
  refused), and paths inside the plugin's own roots that the developer owns
  (`apps/web/src/plugins/KIT.md`).
