# The plugin API

**Generated. Do not edit.** `node packages/kit-tools/bin/plugin-api-doc.mjs` writes this file and
`docs/plugin-surface.json` from the source of the declared entries, and the kit's CI
(`.github/workflows/kit.yml`) regenerates both and diffs them. **A diff failure means a file is
stale. Run the script and commit what it writes.**

This is the whole of what a plugin may import from the host. The rule the entries make true is one
sentence: **a plugin imports only from declared entries, and receives everything else as injected
context** (`packages/kit-testkit/src/fixtures/plugins.ts` enforces it, and every diagnostic it prints carries
the replacement import). Anything not listed here is a kit internal: reaching for it is what makes a
plugin's own version number meaningless, because the plugin is then pinned to something nobody
promised to keep.

- **What to import for a job** — "handle a request", "enqueue a job", "prove tenant isolation" —
  is the index in `.claude/skills/rf-plugin/reference.md` ("What you want to do").
- **A member's signature** is in the entry barrel itself; each entry below names its file.
- **Every member, by entry** is `docs/plugin-surface.json`, the machine-readable surface plugin
  tooling reads.

## The entries

| Import | File | For |
|---|---|---|
| `@/plugins/api` | `apps/web/src/plugins/api/index.ts` | The server surface: the context family, and the types a plugin must be able to name. |
| `@/plugins/api/peers` | `apps/web/src/plugins/api/peers.ts` | The two escape hatches that read the whole installed set, deprecated: their forms take the context (`@rocketflare/kit-sdk/units`, `@rocketflare/kit-sdk/db`). |
| `@/plugins/api/ui-wiring` | `apps/web/src/plugins/api/ui-wiring.ts` | The only host module a plugin's `ui/index.ts` may import — it ships in the main bundle. |
| `@/plugins/api/ui` | `apps/web/src/plugins/api/ui.ts` | Components and hooks, for a lazy PAGE. Never for the UI entry. |
| `@/plugins/types` | `apps/web/src/plugins/types.ts` | `ServerPlugin` and `UiPlugin` — the slots a plugin fills. |
| `@/db/schema/kit` | `apps/web/src/db/schema/kit.ts` | The build-time schema symbols. A `pgTable(...)` runs at module scope, so these cannot be injected. |
| `@rocketflare/shared/plugins/api` | `packages/shared/src/plugins/api.ts` | What a plugin's CONTRACT module imports: the error envelope, pagination, `SharedPlugin`. |
| `'../api' (apps/cli/src/plugins/api.ts)` | `apps/cli/src/plugins/api.ts` | The CLI half: the one `fetch` site, the exit codes, the output helpers. |
| `'./types' (apps/cli/src/plugins/types.ts)` | `apps/cli/src/plugins/types.ts` | `CliPlugin` and the `action()` wrapper it registers with. |
| `@testkit/integration` | `packages/kit-testkit/src/integration.ts` | The harness: a real database, the real Hono app, real bindings-shaped stubs, the provider tree. |
| `@testkit/unit` | `packages/kit-testkit/src/unit.ts` | Builders for the context family, for tests that never touch data. |

**The rest of `@rocketflare/shared`** is importable too, unledgered: a contract module builds its
own schemas out of it. The registered types (`JobType`, `JobOf`, `AgentKey`, `AgentRun`,
`FeatureName`, `Subjects`…) live in `@rocketflare/shared/kit/<module>` (`kit/jobs`,
`kit/agents`, `kit/features`, `kit/permissions`, `kit/realtime`), and the common ones are on
`@rocketflare/shared/plugins/api`. The composers (`jobs`, `features`, `permissions`,
`realtime`, `ai/agents`, `ai/agent-timeline`) keep their paths and names, but they are the app's
files: read a merged value (the app's job types, flags or agents) from the context,
`ctx.contracts`, and in a test from `testContracts()` (`@testkit/unit`).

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
  upgrade, left in place by remove. In a plugin package `from` is a package path (a `seed/`
  folder), and only the scaffold imports `@/host/<id>/*`: the assembly hands it to the engine.
- **`dev`** and **`appOwned`** — the dev wiring the kit reads from the manifest (proxy
  prefixes, aliases, site hosts, dev and build processes; `docs/CONCEPTS.md` §16; `coreEdits` is
  refused), and paths inside the plugin's own roots that the developer owns
  (`apps/web/src/plugins/CLAUDE.md`).
