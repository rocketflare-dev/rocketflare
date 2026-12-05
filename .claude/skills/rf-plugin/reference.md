# /rf-plugin — reference

What `pnpm plugin` reads, what it refuses, and what each command proves. The design and its
reasons are `docs/CONCEPTS.md` §16; the seam is `apps/web/src/plugins/CLAUDE.md`. This file is for
looking things up mid-run.

**Contents:** [What you want to do](#what-you-want-to-do) · [Exit codes](#exit-codes-pnpm-plugin---help-is-authoritative) ·
[The catalogue](#the-catalogue--plugin-list---available) ·
[The manifest](#the-manifest--rocketflare-pluginjson-in-the-repo-pluginjson-in-the-host) ·
[How `add` classifies each file](#how-add-classifies-each-file-of-the-source-repo) ·
[What `check` verifies](#what-check-verifies) ·
[Version clashes, at `add` time](#version-clashes-at-add-time) ·
[Dependencies, at `upgrade` time](#dependencies-at-upgrade-time) ·
[Where an install is recorded](#where-an-install-is-recorded) · [`defaultPlugins`](#defaultplugins) ·
[Public mounts — the host's guard](#public-mounts--the-hosts-guard) ·
[Identity and SSO](#identity-and-sso) ·
[Two things nothing else will catch](#two-things-nothing-else-will-catch)

## What you want to do

One line per thing a plugin actually does, and the single name that does it. Hand-written (no
extraction can know that "restrict a row to groups" means `sharedWithMyGroups`) and checked: every
`Use` must be a member of its `From` entry in `docs/plugin-surface.json`
(`packages/kit-tools/tests/config/plugin-surface.test.ts`), so a name here is a name you can import today.
A dotted name is a member of a context type (`RequestCtx.guard` is `ctx.guard(…)`). For a
signature, read the entry file (`docs/plugin-api.md` lists them).

| To… | Use | From |
|---|---|---|
| Handle a request | `requestCtx` | `@/plugins/api` |
| Build a router, validate a body | `createRouter` | `@/plugins/api` |
| Check what a role may do | `RequestCtx.guard` | `@/plugins/api` |
| Check what a row-level reader may see | `RequestCtx.scope` | `@/plugins/api` |
| Check whether this deployment ships a surface | `hasFeature` | `@/plugins/api` |
| Gate a whole mount on a feature flag | `requireFeature` | `@/plugins/api` |
| Attach the scaffold's routes to the engine | `withRoutes` | `@/plugins/api` |
| Attach the scaffold's pages and nav to the engine's UI half | `withPages` | `@/plugins/api/ui-wiring` |
| Read a `:id` parameter safely | `RequestCtx.uuid` | `@/plugins/api` |
| Answer a paginated list | `RequestCtx.page` | `@/plugins/api` |
| Fail with the shared error envelope | `RequestCtx.notFound` | `@/plugins/api` |
| Run a side effect after the response | `RequestCtx.defer` | `@/plugins/api` |
| Enqueue a job | `RequestCtx.enqueue` | `@/plugins/api` |
| Handle a job | `jobCtx` | `@/plugins/api` |
| Run a scheduled task | `perTenantTask` (once per organisation, never where the unit is off), or `cronCtx` with `allTenants: true` (the one opt-out, which skips what it does for each organisation in `ctx.tenantsOff`; a task that is neither does not compile) | `@/plugins/api` |
| Publish a function to other units | `definePublic` (refuses while the unit is off; the gate fails an unwrapped server-entry function) | `@/plugins/api` |
| Go on when another unit is turned off | `DomainUnavailableError` (what `definePublic` throws; catch with `instanceof`) | `@/plugins/api` |
| Keep knowledge to the people who may open your unit | `ingestDocument` with `domain: '<your id>'` (the source's namespace; never `knowledgeSources` keyed on `scope.bypass`) | `@/plugins/api` |
| Run a durable multi-step workflow | `workflowCtx` | `@/plugins/api` |
| Park a run until somebody answers | `WorkflowCtx.waitForEvent` | `@/plugins/api` |
| Tell open tabs a family of rows moved | `RequestCtx.nudge` | `@/plugins/api` |
| Notify one person | `notify` | `@/plugins/api` |
| Write to the audit log, as who acted | `recordActivityAs(db, input, ctx.actor ?? null)` (`recordActivity` is deprecated: it records no actor) | `@/plugins/api` |
| Know who a call acts for (to pass it on) | `ctx.actor` (`Actor`) on every context, `ToolCtx` included | `@/plugins/api` |
| Reach a per-tenant Durable Object | `durableObject` | `@/plugins/api` |
| Store or read a file | `RequestCtx.storage` | `@/plugins/api` |
| Reach the runtime from any context (queue, store, hub, models) | `PluginContext.platform` | `@/plugins/api` |
| Write several rows as one transaction | `transaction` | `@/plugins/api` |
| Seed a new organisation | `HookCtx` | `@/plugins/api` |
| Add rows to `pnpm seed --demo` | `SeedCtx` | `@/plugins/api` |
| Give every agent run a tool | `defineTool` | `@/plugins/api` |
| Read what the run’s requester may read | `ToolCtx` | `@/plugins/api` |
| Write an agent | `AgentCtx` | `@/plugins/api` |
| Make a side effect happen once per run | `AgentCtx.once` | `@/plugins/api` |
| Tell open tabs a record an agent changed | `AgentCtx.nudge` | `@/plugins/api` |
| Say which record a run is about (nudged on each state change, listed by) | `StartAgentRunInput.subject` | `@/plugins/api` |
| Run an agent after another run settles (a follow-up, as the same person) | `eventTrigger` on `KIT_RUN_SETTLED_EVENT` | `@/plugins/api` |
| Ledger a model call | `recordUsage` | `@/plugins/api` |
| Trace a model call | `withAgentTrace` | `@/plugins/api` |
| Restrict a row to groups | `sharedWithMyGroups` | `@/plugins/api` |
| Read or write who may see a row | `RequestCtx.visibility` | `@/plugins/api` |
| Read the reader’s groups and their types | `RequestCtx.groups` | `@/plugins/api` |
| Escape a handler with a snapshot | `RequestCtx.detached` | `@/plugins/api` |
| Read what other plugins contributed (deprecated: `extensions(ctx, key)` from `@rocketflare/kit-sdk/units`) | `extensions` | `@/plugins/api/peers` |
| Hand a library the whole schema (deprecated: `allTables(ctx.db)` from `@rocketflare/kit-sdk/db`) | `allTables` | `@/plugins/api/peers` |
| Declare a tenant-scoped table | `tenantRef` | `@/db/schema/kit` |
| Give a table its RLS policy | `tenantIsolation` | `@/db/schema/kit` |
| Add a nav item and a route | `UiPlugin` | `@/plugins/types` |
| Guard a nav item on a flag | `featureGuard` | `@/plugins/api/ui-wiring` |
| Call the API from a page | `api` | `@/plugins/api/ui` |
| Declare contracts, jobs, subjects, flags | `SharedPlugin` | `@rocketflare/shared/plugins/api` |
| Answer a paginated list, in the contract | `paginatedResponse` | `@rocketflare/shared/plugins/api` |
| Add a CLI command | `CliPlugin` | `'./types' (apps/cli/src/plugins/types.ts)` |
| Call the API from a command | `requireClient` | `'../api' (apps/cli/src/plugins/api.ts)` |
| Prove tenant isolation | `request` | `@testkit/integration` |
| Prove a cron task is dispatched | `runCron(cron, env, ctx, { unit: '<id>', tenants: [tenant.id] })` (was `dispatchScheduled`, kept as a deprecated alias) | `@testkit/integration` |
| Build a fake request context | `makeRequestCtx` | `@testkit/unit` |
| Assert only your own entries in a shared registry | `expectOwnContributions` | `@testkit/unit` |

**Members the app writes have kit-sdk forms; call those.** A plugin is moving to a package
that imports no app file, so the members of `@/plugins/api` (and `peers`, `ui`) the APP defines
are deprecated in favour of forms in `@rocketflare/kit-sdk/<subpath>` that take the context:
`toolCtx`, `agentCtx`, `chatModelAvailable`, `listAgents(ctx)`, `listBindableAgents(ctx, event)`
(`/ai`); `publicCtx`, `memberCan` (`/public`); `identityFor`, `provisionFor` (`/identity`); the
knowledge writes and `searchKnowledge` (`/knowledge`); `extensions(ctx, key)`,
`extensionSources(ctx, key)` (`/units`); `allTables(ctx.db)` (`/db`);
`stepRealtime(ctx.platform.realtime)` (`/realtime-step`); `useUiExtensions`,
`useUiExtensionSources`, `useNavigationEntries` (`/ui-kit`). `pnpm plugin check` warns
`app-written` for each old one still imported, naming its form. The forms refuse a context a test
assembled by hand without `platform`, `units` and `contracts`: build it with `@testkit/unit`.
`workflowCtx` stays the app's (a Workflow class is built outside any context).

## Exit codes (`pnpm plugin --help` is authoritative)

| Code | Meaning | What it usually is |
|---|---|---|
| 0 | ok | a plan printed, or an apply that landed |
| 1 | error | anything the script names and stops on |
| 2 | usage | a missing or unknown argument |
| 3 | unreachable with no cached mirror | a bad repo URL, or offline with nothing under `.upgrade/plugins/` — `--no-fetch` reuses the cache. For `list --available`, unreachable at all: it never answers from the cache |
| 4 | applied with rejects (`upgrade`) | work remains; the version stamp is deliberately withheld until the `*.rej` files are gone |
| 5 | no `rocketflare-plugin.json` at the SOURCE | the path or repo is not a plugin. That is the filename at a plugin REPOSITORY's root; the copy inside a host is `plugin.json` |
| 6 | a requirement is unmet | the `minKit` floor, `requires.surfaces`, `requires.plugins`, or a symbol its `uses` names that this kit's ledger does not carry. **Nothing is written** |
| 7 | the target path exists | most often "plugin '<id>' is already installed — `pnpm plugin upgrade <id>` moves it forward" |
| 8 | applied, but the plugin fails `plugin check <id>` (`add`, `upgrade`) | the files are written; fix what the check names. Another plugin's failures are counted in its scope line and never set this code |

## The catalogue — `plugin list --available`

What can be installed, read live: `pnpm plugin list --available [--json]` mirrors each published
repository (`PLUGIN_CATALOGUES` in `packages/kit-tools/src/plugins/internal/plugin-lib.mjs` — the first-party
`rocketflare-dev/rocketflare-plugins`, then `rocketflare-dev/rocketflare-commercial-plugins`)
through the same `.upgrade/plugins/` mirror `add` uses, ALWAYS fetching, and reads every plugin
of its newest lockstep `X.Y.Z` tag, then each plugin whose own `<id>-vX.Y.Z` tag is at least as
new (or that the lockstep tag does not hold) at that tag instead (CONCEPTS §16). Every `rocketflare-plugin.json` up to three directories deep is one plugin (never one
inside another). Its line is id, version, `installed` (or `installed <older version>`) and a
description: the manifest's own `"description"` when it has one, else the opening `>` blockquote of
the `README.md` beside it (else that README's first sentence), else its `label`. The kit holds no
copy of any of it, so the list cannot go stale.

- **The first-party repository unreachable** — offline, no git access to github.com — is one
  `error:` line and exit 3. A cached mirror is never read instead.
- **The commercial repository** appears only when the person's git credentials can read it (git
  runs with `GIT_TERMINAL_PROMPT=0`, so it never prompts), under its own `Commercial plugins`
  heading with a `licence:` line — the repository's LICENSE, else a Licence section of its README,
  else "ask the maintainers". Unreadable, it prints nothing at all.
- `PLUGIN_CATALOGUES` in the environment (a JSON array of `{ "repo", "commercial" }`) replaces the
  list — the test seam, and a way to point at a private mirror.

## The manifest — `rocketflare-plugin.json` in the repo, `plugin.json` in the host

**One file, two names, and the distinction is load-bearing when you are reading a diagnostic.**
`rocketflare-plugin.json` is the name at the **root of a plugin repository** — it is what `add`
looks for at the source, and what exit 5 is about. `plugin.json` is the name it is copied in under,
at `apps/web/src/plugins/<id>/plugin.json`, and that copy is the surface's **anchor**: presence is
`existsSync` on it, so deleting the directory IS uninstalling and there is no bookkeeping to drift.
**Every `pnpm plugin check` finding about a manifest names the in-tree `plugin.json`**, because that
is the file to edit; `pnpm plugin export` writes the other name back out. A tree plugin's
manifest, as the kit's reference plugin had it before it became a package (a plugin package's
`plugin.json` drops `subdir`, `anchor`, `paths`, `registries` and `entries`, and adds `package` and
`scaffold`: `packages/plugin-example-feature/plugin.json` is the worked example):

```json
{
  "id": "example-feature",
  "label": "Example feature",
  "version": "0.1.0",
  "repo": "https://github.com/rocketflare-dev/rocketflare.git",
  "subdir": "",
  "anchor": "apps/web/src/plugins/example-feature/plugin.json",
  "minKit": "0.8.0",
  "uses": {
    "@/plugins/api": ["createRouter", "requestCtx", "RequestCtx", "requireFeature", "validate"],
    "@/db/schema/kit": ["tenantIsolation", "tenantRef", "tenants", "timestamps"],
    "@testkit/integration": ["createTestEnv", "request", "setupTestDatabase"]
  },
  "paths": [
    "apps/web/src/plugins/example-feature/**",
    "packages/shared/src/plugins/example-feature/**",
    "apps/cli/src/plugins/example-feature/**",
    ".claude/skills/example-feature/**"
  ],
  "registries": [
    "apps/web/src/plugins/server.ts",
    "apps/web/src/plugins/ui.ts",
    "apps/web/src/plugins/schema.ts",
    "packages/shared/src/plugins/index.ts",
    "apps/cli/src/plugins/index.ts"
  ],
  "requires": { "surfaces": [], "plugins": [] },
  "dependencies": { "apps/web": {}, "packages/shared": {}, "apps/cli": {} },
  "bindings": [],
  "crons": [],
  "apiPrefixes": [],
  "vars": [],
  "workerExports": [],
  "skills": ["example-feature"],
  "schema": { "tables": ["example_notes"], "rlsExcluded": [] },
  "migrations": ["example_notes, tenant-scoped, RLS policy"]
}
```

Field notes, in the order they bite:

- **`id`** matches `^[a-z][a-z0-9-]*$`, never contains the kit's name (the rename translator would
  rewrite it), and is never `index` / `server` / `ui` / `schema` / `types` / `worker-exports` —
  those are barrel filenames. It is the namespace for everything: job types `<id>.verb`, query-key
  roots `<id>:…`, the API prefix `/api/<id>`, the CLI command, feature/prompt/agent keys, AG-UI
  CUSTOM events `<id>.`, and **tables prefixed with the id's first hyphen-separated segment**
  (`example-feature` → `example_*`, `analytics` → `analytics_*`; a longer prefix is welcome, not
  required). That last one is a convention rather than something the tooling derives — nothing
  anywhere turns an id into a table name — so what is enforced is the COLLISION: `check` fails when
  two installed plugins declare the same table name.
- **`minKit`** is a TOP-LEVEL key — a sibling of `id` and `version`, never nested under `requires`,
  which is refused by name. One bare `X.Y.Z`: a FLOOR, no ceiling, no range language (`>=`, `^` and
  a second bound are all errors). It says how old a kit this plugin still works with, which is the
  only half of compatibility a plugin can state honestly.
- **`uses`** is the other half and is **DERIVED, never hand-written**: `{ "<entry>": ["<symbol>"] }`,
  the host symbols this plugin imports, written by `pnpm plugin export` from its own files. The kit
  emits the matching surface in `docs/plugin-surface.json`, and compatibility is the set
  difference — every symbol `uses` names that the ledger does not carry fails the install, naming
  the symbol and the import that replaces it. A hand-written `uses` is a claim rather than a
  measurement, which is the failure mode all of this replaced.
- **`hashes`** sits beside `uses` and is derived with it: `{ "<entry>#<name>": "<hash>" }`, the
  signature hash at export of every symbol in `uses` and of every type those reach, from the kit's
  API table (`packages/kit-tools/api.json`, shipped in every app); **`hashesFrom`** is the kit
  release that table belongs to. `plugin add`, `upgrade`, `check` and `list` compare them with the
  installing kit's table: a removed or missing member refuses `add`/`upgrade` (no flag overrides)
  and fails `check`; a member whose own signature changed refuses `add`/`upgrade` unless named in
  `--accept-changed=<entry>#<name>[,…]` (the refusal prints the exact flag; a bare flag is refused;
  whether a change is compatible is the kit release's to declare) and warns at `check`; a changed type it only reaches, a deprecated member and an unrecorded hash warn. A
  manifest without `hashes` (every release exported before them) is checked by name, with one line
  telling its author to run `pnpm plugin export`. An older kit ignores both keys.
- **`requires.kit` and `requires.pluginApi` are gone**, and a manifest still carrying either fails
  LOUDLY naming the replacement rather than being ignored. Both were predictions about kits that did
  not exist yet, and both went stale (`docs/CONCEPTS.md` §16).
- **`repo` is required** and `subdir` optional — a plugin you cannot fetch again cannot be upgraded.
  `repo` equal to the kit's own repository with an empty `subdir` means **vendored**: `upgrade`
  defers to `pnpm kit:upgrade` and `minKit` is not checked at all, because the same release cut
  both.
- **`anchor`** is the path the manifest is copied to inside a host, and that copy is written by
  `pnpm plugin add` from the source manifest. **Do not hand-edit it**: a plugin's version exists
  once, which is what stops an anchor left behind failing every install of a correct release.
- **`registries`** are the six host barrels the plugin writes a line into. A plugin release's
  note names the ones it touches (`touches_registries`), and `pnpm plugin upgrade` says to re-check
  those lines.
- **`dependencies`** are installed into the HOST's packages (`pnpm --dir apps/web add …`). A plugin
  ships no `package.json` of its own into a host.
- **`bindings[]`** is `{ type, binding, name?, consumer?, className?, storage? }`, and `type` is one
  of **six**: `kv`, `queue`, `r2`, `workflow`, `durable_object`, `images` (the last declared only, one per app). Anything else (`d1`, `vectorize`,
  `hyperdrive`…) is refused at INSTALL, naming the type, rather than surfacing as a 503 after a
  deploy that silently skipped it. `binding` is what the code reads off `Cloudflare.Env` and is
  identical in both environments; `name` is the account-scoped half. Resource names come out as
  `<app>-<id>-<name>[-staging]`, and `<APP>_<ID>_<NAME>[_STAGING]` for KV, mirroring the kit's own
  `<APP>_RATE_LIMIT[_STAGING]`.
  - The first three are **created** by `cf-provision.sh`; `workflow` and `durable_object` are
    **declared only** — `wrangler deploy` registers both from the block.
  - A `workflow` or `durable_object` must declare `className`, the class its `worker-exports.ts`
    re-exports. A `durable_object` must ALSO declare `storage` (`"sqlite"` or `"none"`), which
    picks `new_sqlite_classes` over `new_classes` and **cannot be changed afterwards** — which is
    why it is required rather than defaulted — and it declares no `name` at all, because it has no
    account-scoped resource.
- **`vars[]`** is `{ key, example?, secret? }`. `secret: true` is a Worker secret
  (`.dev.vars.example` + `pnpm provision secrets <env>`); anything else is a `[vars]` key written
  into BOTH tomls, because the parity test compares the keys.
- **`workerExports`** are the Durable Object / Workflow class names the plugin's
  `apps/web/src/plugins/<id>/worker-exports.ts` re-exports. **Nobody adds a line by hand**: that
  file is the sixth barrel's half, `plugin add` writes the barrel line, and `plugin check` fails if
  the file does not export every name declared here. Cloudflare resolves `class_name` against the
  named exports of `src/worker.ts` and nowhere else, which is the whole reason the barrel exists.
- **Paths** stay contained, and `add`, `upgrade` and `remove` refuse otherwise before writing:
  `anchor` and `paths` inside the plugin's own roots (and its `.claude/skills/<id>…` directories),
  `dependencies` keys as plain paths inside the repository, nothing under
  `.git/` and nothing through a symlink. The add plan prints the anchor
- **`dev`** is the plugin's dev wiring, read from the manifest by the kit at start-up
  (`packages/kit-tools/src/plugins/plugin-dev.mjs`, `docs/CONCEPTS.md` §16) — nothing is written into a kit file:
  `proxy` (Vite dev-proxy prefixes; `apiPrefixes` are proxied anyway), `aliases` (`{ name: path
  inside the plugin }`), `siteHosts` (the `*.localhost` catch-all, last), `processes`
  (`{ name, color?, dev?, build? }`, each `[bin, ...args]` run from `apps/web`, `<pluginDir>` for
  `src/plugins/<id>`: `dev` beside the dev servers, `build` at the end of `build:ui`). Preflight
  rows go in `src/plugins/<id>/preflight.md`.
- **`coreEdits` is refused** (since 0.50): `plugin check`, `add` and `upgrade` name it and point at
  `dev`. A host still carrying lines an older release wrote gets them removed by `plugin upgrade`
  (or `remove`), from that release's manifest; a line the kit itself also carries keeps one copy,
  the kit's, and the summary lists it as `kept`.
- **`skills`** are the agent skills the plugin ships, one directory name each. The plugin keeps
  them at `skills/<dir>/SKILL.md` (plus any companion files — `reference.md`, one file per
  provider…) in its OWN tree, and `add` copies each to **`.claude/skills/<dir>/`**, where Claude
  Code finds it. `<dir>` is `<id>` or `<id>-<what>` — namespaced like a table, so it can never
  shadow a kit `rf-*` skill — and the SKILL.md frontmatter `name:` must equal it, with a
  `description:` that says WHEN to use it (that sentence is all an agent sees before choosing it).
  A skill directory that already exists in the host stops the install (exit 7). `upgrade`
  REPLACES a skill's files rather than patching them and deletes the ones a release dropped;
  `remove` deletes the directory. `.claude/` at the root of a plugin repository is still that
  repository's own tooling and is never copied — only `skills/` ships. `example-feature` ships one.
- **`claudeHooks`** are Claude Code hooks for the HOST's coding agent (a Stop hook nudging it to
  keep a guide in sync): `{ "<Event>": [{ "command", "matcher"?, "timeout"? }] }`, the event one
  of Claude Code's (`PreToolUse`, `PostToolUse`, `Notification`, `UserPromptSubmit`, `Stop`,
  `SubagentStop`, `PreCompact`, `SessionStart`, `SessionEnd`), `timeout` 1–600 seconds. The
  command is held to ONE shape — `node "$CLAUDE_PROJECT_DIR/.claude/skills/<dir>/<script>.mjs"`
  plus plain `--flags` — where `<dir>` is one of its declared `skills` and the release ships
  `skills/<dir>/<script>`; anything else (`pnpm …`, `cd … &&`, a pipe) is refused by `add`,
  `upgrade` and `check`. `add` merges each as its own matcher group at the end of its event in
  `.claude/settings.json` (creating the file if absent), leaving every other hook in place; the
  plan shows the change first. `upgrade` replaces this plugin's entries with the release's;
  `remove` takes out exactly them — a round trip leaves the file byte-identical, and deletes it if
  `add` created it. A plugin's entries are the hooks whose command runs one of `.claude/skills/<id>`
  or `<id>-*` (the longer id wins when two share a prefix), so hand-editing one keeps it the
  plugin's.
- **`hostFiles`** are content the plugin SEEDS for the developer — a guide's markdown, a generated
  module, images: `[{ "path", "from" }]`, `from` a file or directory in the plugin repository,
  `path` under `docs/<id>/`, `apps/web/public/<id>/` or `apps/web/src/host/<id>/` and nowhere
  else (no `..`, not `skills/`, not the manifest). `add` copies a file only where nothing is
  (the plan says `seeded` or `kept`); `upgrade` never touches one — it reports what the release
  changed upstream, and seeds only an entry the release ADDS, where absent; `remove` leaves them
  all and lists them for you to delete by hand. The surface records them in `hostFiles`, outside
  `paths`. Plugin code imports `apps/web/src/host/<id>/…` as **`@/host/<id>/…`** (its own id
  only — `tests/config/plugins.test.ts`), through the existing `@/*` alias. A plugin PACKAGE
  declares both the same way, `from` a folder of the package (`seed/`); only its scaffold may
  import `@/host/<id>/…`, so the assembly (`server.ts`) hands the engine what it reads there.
- **`schema.tables`** drives the "generate a migration" step, the isolation-test check and the
  cross-plugin collision check below — so a table missing from it is a table nothing verifies;
  `schema.rlsExcluded` is the plugin's half of `RLS_EXCLUDED_TABLES`, with a reason, for a table
  that has no `tenant_id`.
- **`migrations[]`** carries *descriptions*, never file names. A plugin ships no migration, ever.

## How `add` classifies each file of the source repo

The rule it enforces: **a plugin writes only inside its own four roots — plus the skills it
declares, its declared hooks in `.claude/settings.json` and the host files it seeds** — so an
install stays reversible by deleting a directory (the seeded host files excepted: they are yours).

| Role | Which paths | What happens |
|---|---|---|
| `copy` | `apps/web/src/plugins/<id>/`, `packages/shared/src/plugins/<id>/`, `apps/cli/src/plugins/<id>/`, `docs/plugins/<id>/` | copied and translated through the same `applyReplacements()` the rename used |
| `copy` (skill) | `skills/<dir>/**` for a `<dir>` listed in `"skills"` | copied to `.claude/skills/<dir>/**`, translated like code; an UNdeclared `skills/<dir>` is `refused` |
| `seed` | a `"hostFiles"` entry's `from` (a file, or everything beneath a directory) | copied to its `path` only where absent, translated; then the developer's — `upgrade` and `remove` never touch it |
| `note` | `docs/upgrades/*` | copied to `docs/plugins/<id>/upgrades/` — the release chain `plugin upgrade` walks |
| `fragment` | `migrations/**` | **never copied**; printed as a `pnpm db:generate --custom` step |
| `meta` | `rocketflare-plugin.json`, `README.md`, `CHANGELOG.md`, `LICENSE`, `LICENSE.md`, `SECURITY.md` | read, not copied |
| `repo-only` | `.github/`, `.git/`, `node_modules/`, `.claude/`, `scripts/` (its release shim), `package.json`, `pnpm-lock.yaml`, `biome.json`, `.gitignore` and the other root dotfiles | the plugin repository's own; never copied, never refused |
| `refused` | anything else | the install stops. A plugin that edits `api/index.ts` on the way in is an install nobody can reverse |

A manifest may list `"appOwned"` paths inside `paths`: `upgrade` leaves them alone, and `remove` lists files changed or added there and needs `--force-app-owned`.

## What `check` verifies

One `✖` line per failure and exit 1 on any; silence plus `✔ n plugin(s) check out` otherwise.
`check <id>` shows that plugin's lines and exits on them alone (`✔ <id> checks out`): every plugin
is still read, so a collision is in scope for both sides, and a closing `(scoped to <id>; …)` line
counts the failures and warnings of the other plugins. `--json` adds `scope: { plugin, otherFindings }`.
**Every finding is `<file>:<line> <what is wrong> — <the exact change>`** — the line number only
where the complaint is AT a place in a file, never fabricated. Per installed plugin:

- the **anchor** file exists — "the surface says installed, the tree says no" — and **parses**;
- **every manifest field**, naming the field and its legal values: a non-semver `version`, a
  `minKit` that is not a bare `X.Y.Z` or is nested under `requires`, a retired `requires.kit` or
  `requires.pluginApi`, a `requires.plugins` entry written as `"<id>@<range>"`, a `uses` that is not
  a map of arrays, a cron that is not five fields, a `vars` entry with no key, `schema.tables` that
  is not an array, a non-empty `coreEdits`, a malformed `dev` block (a proxy prefix not starting with `/` or
  overlapping a kit path, an alias leaving the plugin's directory, a process with no usable name
  or command), and the `bindings[]` rules;
- **crons hourly at a minimum** (a WARNING, `<id>:cron:<expr>`): a minute field other than one
  value (`*`, `*/15`, `0,30`, `0-5`) fires more than once an hour, and each trigger that touches
  Postgres wakes the Neon compute. Author `"17 * * * *"` — a fixed minute, not `:00` or the kit's
  `:16`. Changing the expression in a release is safe: `plugin upgrade` removes the old one from
  both tomls (kept while another installed plugin declares it too);
- **`requires` and the floor** still hold: this kit is at or above `minKit` (skipped for a vendored
  plugin, and for one being authored inside the kit itself — there the floor is always one bump
  ahead of `package.json` until `pnpm kit:release` runs), every required surface is present, and
  every required plugin is installed at or above its `minVersion`;
- **the ledger diff** — every symbol the plugin's `uses` names against what this kit's
  `docs/plugin-surface.json` provides. This is the compatibility check, and unlike the two version numbers
  it replaced it cannot go stale: `uses` is derived from the plugin's own imports and the ledger is
  generated from the kit's own source. Each finding names the symbol and its replacement import;
- **`uses` re-derived from the plugin's source**, never only the record: every module the plugin's own
  files name (a `typeof import('…')` included) must be a declared entry — under `@/plugins/api/`
  the entries themselves, never the SDK file behind the barrel, and nothing in the app's scripts —
  or it FAILS (`<id>:deep-import`), except a published crossing recorded for that release
  (`PUBLISHED_PLUGIN_CROSSINGS`, reported as a warning; the plugin's next release is held to the
  rule). A symbol the source imports and `uses` does not record FAILS for a manifest that carries
  `hashes` (re-run `pnpm plugin export <id>`; `--in-place` for one authored here) and WARNS for one
  without (a release published before hashes cannot change). A recorded symbol the source no
  longer imports warns. Recorded `hashes` are then compared as above;
- for each of the six barrels, the **line and the half agree both ways** — a barrel that names a
  plugin half that is not on disk, and a half on disk that no barrel names;
- no **`*.rej`** anywhere under its directories ("an upgrade left work behind");
- **its skills, both ways**: every declared skill has `.claude/skills/<dir>/SKILL.md` whose
  frontmatter `name:` is `<dir>` and whose `description:` is not empty (a skill without both never
  triggers), and no directory in the plugin's namespace (`<id>` or `<id>-*`) exists that it does
  NOT declare — `remove` would leave that one behind. When two installed ids share a prefix
  (`example`, `example-feature`), a directory belongs to the longer one;
- **its Claude Code hooks, both ways**: each declared hook is in `.claude/settings.json` exactly
  as declared, no hook there runs one of its skills without being declared, every script a hook
  runs exists, and the file parses;
- when it declares tables, **some migration tag names `plugin-<id>`** — otherwise the tables were
  never generated, which is the most common thing to have skipped;
- **every declared dependency is really in the host `package.json`** — `plugin add --apply` runs
  `pnpm --dir <pkg> add`, and until now nothing ever looked again, so an install that failed
  part-way left a plugin whose imports cannot resolve while every other check read as clean;
- **`workerExports` both ways**: its `worker-exports.ts` exists and exports every declared name (a
  name in the manifest but not the file is a binding pointed at nothing, and `wrangler deploy`
  refuses the whole script for it), and it declares every name the file exports (a class the
  manifest does not name is invisible to provisioning, which reads that list to write the binding
  block). A file carrying an `export *` is skipped in both directions — its names cannot be known
  without resolving the module, and guessing teaches an author to distrust the audit;
- when it declares tenant-scoped tables, **a tenant-isolation test exists** under
  `src/plugins/<id>/tests/api/`. This is the kit's one non-negotiable that the kit itself cannot
  write, and it is structural: it proves such a test EXISTS, not that it is right, and the message
  says so. It wants a file that creates a SECOND organisation and names it or the property;
- when it declares a `durable_object` binding, **`hooks.onTenantDeleted` is declared somewhere in
  its tree** — a Durable Object is state the FK cascade cannot reach, so a deleted tenant's DO
  state outlives it, and no other check can see that because its tables are gone;
- **its tool names are ones every surface accepts and nobody else's** — 1–64 of `A–Z a–z 0–9 _ -`
  (MCP allows `.`, the chat models refuse it), never a core tool's name (`search_knowledge`,
  `get_document`, `list_documents`, `lookup_facts`) and never another installed plugin's. Read from
  each `defineTool({ name })` written as a literal or a `const`; a name it cannot resolve is left
  to the tool builder, which drops (and logs) a bad one at runtime anyway. "Rocketflare" in a tool's
  `title` or `description` is a WARNING — an MCP client shows that text under the deployment's own
  name;
- **no mount on core's MCP paths** — an `apiPrefixes` entry or a `['/mcp' | '/oauth/…' |
  '/.well-known/oauth-…', …]` mount tuple fails (the host also refuses it at load). A plugin's
  tools reach MCP clients through `tools` alone; it proves they scope with `callMcpTool` from
  `@testkit/integration` (`apps/web/src/plugins/CLAUDE.md`);
- **no two installed plugins declare the same table name.** The prefix convention is what keeps
  them apart and nothing derives a table name from an id, so the collision is the checkable half —
  and nothing else in the kit sees it. TS2308 catches a duplicated EXPORT symbol, not a duplicated
  `pgTable('orders', …)`, and past that point drizzle-kit emits DDL for one name twice and a single
  generated `DROP TABLE` takes the other plugin's data. It fails for BOTH plugins and in both tiers
  (neither is excused, and there is no tier to be excused by), because neither plugin is
  non-compliant on its own — the fault is the combination, and the host cannot run it either way.

**No tiers.** Every installed plugin is checked strictly. The two tiers keyed on a declared
`requires.pluginApi` are gone with it, because nothing left is a rule a RELEASED plugin cannot
retroactively satisfy: `uses` is a measurement of the plugin's own code, which anybody holding it
can re-derive with `pnpm plugin export`. `warn:` and `note:` survive for findings that are not
faults in a plugin at all — a plugin declaring no `minKit`, or a vendored one — and for a
**deprecated member the kit still reads**: `agentTools` warns with its replacement (`tools:`, same
signature; each tool then picks `surfaces` and an optional `mcp` block — see
`apps/web/src/plugins/CLAUDE.md`). A later kit release removes the old name with a porting-note
step, and only then does it fail.

`pnpm plugin check --json` prints the same audit as data: `{ format, ok, plugins, failures,
warnings, notes }`. `failures` and `warnings` are separate lists so `ok` keeps meaning "this exits 0", and
each entry carries `file`, `line`, `problem`, `fix`, `kind` and `assert` as fields. CI runs the same
command a person runs.

**Deliberately NOT checked**, because each would fail a correct plugin: the anchor's version
against the surface's (`plugin add` writes the anchor from the source manifest, so they cannot
differ), and the installed version against the `defaultPlugins` pin (below).

## Version clashes, at `add` time

`plugin add` compares every declared dependency against the range the host's `package.json` already
has, and against every other installed plugin's declared range. A difference is printed under
**Dependency clashes** and becomes a **human** step, because `pnpm add` would overwrite the
existing range without a word — and `package.json` is `manual` in `.rocketflare.json`, so no kit
upgrade ever reconciles it for anyone afterwards. It warns rather than refusing: a clash is very
often the intended change, and refusing would make an ordinary dependency upgrade impossible
without editing somebody else's manifest.

A host range INSIDE the declared one is not a clash and passes `plugin check` (`^2.3.0`, or an
operator's `2.2.5`, for a plugin declaring `^2.2.4`); `add` leaves it alone. A range wider than the
declared one or disjoint from it fails. `pnpm add name@^2.2.4` saves `^<resolved>`, not the declared
range, so `add` writes the declared range back into the host `package.json` and runs
`pnpm install --no-frozen-lockfile` to re-key the lockfile.

## Dependencies, at `upgrade` time

`plugin upgrade` diffs the plugin's declared `dependencies` at the installed release (read from
the mirror at `from`) against the new one's, per package dir, and `--apply` acts on each one whose
declaration changed — after the files are written, before the surface is stamped:

| change | action |
|---|---|
| added, or range changed | `install` the way `add` does — skipped (`none`) when the host already holds a range inside the new one |
| removed, a plugin brought it in (`addedDependencies`), no other plugin declares it, host range **exactly** the old declared one | `remove` it from the host `package.json` |
| removed, another installed plugin declares it | `keep`, naming that plugin |
| removed, host pins some other range (the operator's or the kit's) | `keep`, naming the range |
| removed, the host declared it before any plugin did (the kit's own, even at the same range) | `keep` |
| removed, the plugin's surface has no `addedDependencies` (installed by kit 0.17.1 or earlier) | `keep` — remove it by hand if nothing imports it |
| removed, not in the host | `none` |

**Who added a package** is recorded on the plugin's surface as `addedDependencies`
(`{ "<pkg dir>": ["name", …] }`): `add --apply` records each package the host did not declare at
all, and `upgrade --apply` adds what it newly installs and drops what it removes (a package kept
because a peer still declares it stays recorded, so the last plugin to drop it can remove it).
A removal checks the union of every plugin's record. Equal range strings alone are no evidence:
the kit may declare a package at exactly the range a plugin did. A surface written before the
record existed gets one at its next `upgrade --apply`, holding only what that upgrade installs.

Then one `pnpm install --no-frozen-lockfile` if any file changed. An `install` whose range is not
inside what another installed plugin declares would fail that plugin's `plugin check`, so it is
**refused** (exit 6, nothing written) — unlike `add`'s warning. Every row is in the plan, and in
`--json` as `dependencies` (`{ pkg, name, change, from, to, have, action, reason }`) with the
refusals as `dependencyClashes`. Re-running at the same version writes nothing.

## Where an install is recorded

A `kind: 'plugin'` **surface** carrying `source: { repo, subdir, version, commit }`, `installedAt`,
`requires` and `history[]`, which `pnpm plugin upgrade` reads (`docs/CONCEPTS.md` §16). Two files:

- **`.rocketflare.json`** — an app, committed, so the team and CI see it.
- **`.rocketflare.local.json`** — the git-ignored **sidecar**, used with `--local` and always inside
  the kit itself (`app === null`). A plugin wired into a kit checkout is an authoring convenience,
  not part of what the kit ships; committing it would push wiring for files a copy does not have
  into every copy made from that commit. `pnpm plugin list` marks a sidecar install `(local)`.

Readers see the merged view and should not care which file a surface came from; only a writer
chooses, and `readManifest()` (`packages/kit-tools/src/repository/internal/manifest.mjs`) is the one kit-vs-app predicate.

## `defaultPlugins`

`.rocketflare.json` carries a top-level `defaultPlugins` array — the plugins a **fresh clone**
installs before the app is first run. `packages/kit-tools/bin/bootstrap.mjs`'s `plugins` step reads it, skips every
id already installed, runs `pnpm plugin add <repo> --apply` for the rest, then `pnpm db:generate`
and `pnpm db:migrate` once. `pnpm bootstrap --no-plugins` skips the step. The kit's own list is
EMPTY — analytics is opt-in (`/rf-plugin add analytics`) — and an app lists the plugins its own
fresh clones should get, each at a PINNED ref. **`check` does not compare the installed version
against that pin**: a released app or kit pins whichever plugin version was current when it shipped,
so the comparison would fail every plugin release that had moved past it, by construction, until a
release pinning the new one — which cannot happen before the plugin is released.

In the kit repository only, `.github/ci-plugins.json` lists CI-only canaries (analytics, at a
pinned ref) that `kit.yml`'s `plugins` job installs on every kit pull request on top of
`defaultPlugins`, and `kit:release` checks both lists. A fresh clone never installs them; the
rename deletes the file.

## Public mounts — the host's guard

`ServerPlugin.publicMounts` entries are `['/api/hooks/<id>/…', router, options?]`. The host
(`packages/kit-core/src/http/middleware/public-mounts.ts`) wraps each in a per-IP KV rate limit — a bucket
named after the prefix, default 120 requests / 60 s, a no-op without `RATE_LIMIT_KV` — and the 1 MB
body cap. `options` changes either: `{ rateLimit: { max, windowSeconds } | false, bodyLimitBytes }`.
`false` is for a sender with fixed IPs that batches, whose signature is the gate; `bodyLimitBytes`
(≤ 10 MB — `tests/config/plugins.test.ts` refuses more) REPLACES the 1 MB cap beneath the prefix for
every content type (JSON, form-encoded SAML POST, `application/scim+json`). The same test refuses a
public mount outside the plugin's own `/api/hooks/<id>` and any authed mount under `/api/hooks`.

## Identity and SSO

The contract is in `apps/web/src/plugins/CLAUDE.md` (never write a session; prove the tenant first;
`linkByEmail` only for a proved domain). The semantics, from `packages/kit-sdk/src/identity.ts`:

- **`identityFor(c, '<id>').signIn({ subject, email, emailVerified, name, tenantId?, role? })`**,
  returned from a public handler that has PROVED a person (a verified SAML assertion, an
  id_token). The kit links the identity under provider `plugin:<id>` — the plugin namespaces
  `subject` itself, `<connection>|<nameId>` — admits, upserts an `idp` membership (`source =
  'idp'`, through `upsertIdpMembership` in `packages/kit-core/src/identity/idp/internal/idp-tenancy.ts`, shared with the OIDC
  reconcile), mints the session and answers the redirect, refusals included. A subject with no
  link needs `linkByEmail: true` (proved domain) to attach to an existing account or create a new
  one, else `account_exists` in both cases; a `BOOTSTRAP_ADMIN_EMAILS` address is refused always.
  A suspended tenant named by `tenantId` answers `no_access`; one where the plugin is turned off
  (Settings → Domains) answers `domain_unavailable`, before anything is written.
- **`provisionFor(ctx, '<id>')`** is the cookie-free half for SCIM or a sync job: `findUser`,
  `upsertUser`, `setMembership`, `removeMembership`, `deprovision`, `listMembers`. The
  tenant-taking methods answer 403 `tenant_suspended` for a suspended tenant.
  `removeMembership` drops the `idp` row and unpins sessions. `deprovision` is a LEAVER (SCIM
  `active: false`): the same plus deleting the sessions pinned to that tenant — in `multi` never a
  block, never another tenant (their other tenants, sessions and keys survive).
- **Under `TENANCY_MODE=single`** the one tenant is the deployment: every method takes only ITS id
  (another is a missing tenant), and `deprovision` BLOCKS the leaver (`blocked: true`,
  `blocked_source = 'plugin:<id>'`, every session ended). Only `setMembership` lifts YOUR block
  (never an admin's); `upsertUser` and `signIn` do not.
- **`ServerPlugin.loginMethods(cfg)`** feeds `GET /auth/methods` `pluginMethods` — a login-page
  button whose `startPath` must be under `/api/hooks/<id>/` (dropped and logged at runtime
  otherwise, and `tests/config/plugins.test.ts` fails). Its `errors` give the login page copy for
  the plugin's own `?error=<id>.<name>` codes: redirect a failed sign-in navigation to
  `/login?error=<id>.x&email=` rather than answering JSON to a browser.
- **`ServerPlugin.ssoPolicy(db, email, { config })`** answers `{ required: true, methodId }` (one of
  the plugin's own `loginMethods` ids) for an address whose domain its connection proved it owns,
  else `null`. The kit then refuses that address a magic link, Google, Microsoft, OIDC, dev login
  and every other plugin's `signIn`, and routes the person to the method; the plugin's own `signIn`
  passes. A plugin holding several tenants' connections names the claiming one with
  `connectionId` and passes the same id to `signIn`; another connection is then refused like
  another plugin. Put the claiming organisation in `tenantId`: while the plugin is off there the
  kit drops the claim, so that organisation signs in the kit's way (and its admin can turn the
  plugin back on). Asked once per sign-in attempt — keep it one indexed lookup. A throw fails CLOSED
  for that email; `BOOTSTRAP_ADMIN_EMAILS` are exempt (break-glass).
- **Host side, for a NEW sign-in path:** `ssoDecisionFor(db, cfg, emails, logger)`
  (`units/sso.ts`, the unit list bound into the pure `evaluateSsoPolicyForAll`), then
  `ssoAllows(decision, 'core' | { pluginId, connectionId? })`; a refusal is a redirect to
  `ssoRequiredLoginPath(decision, { returnUrl })`, or 403 `sso_required` + `details.method` for a
  JSON route. Pass every address the sign-in involves (asserted and account). The kit's own flows
  (`packages/kit-core/src/identity/sign-in/*-sign-in.ts`) take this as an `SsoCheck` the route binds.

Worked examples: `apps/web/src/plugins/example-feature/api/sso.ts` (dev-only) and
`packages/plugin-example-feature/src/services/sso-policy.ts`; that plugin's `packages/plugin-example-feature/tests/api/identity.test.ts` drives `provisionFor`.

## Events and agent triggers — "start an agent when X happens"

A plugin that wants others to react to something it does DECLARES an event and emits it; it never
calls another plugin, and never starts an agent it does not own by key from a request.

- **Declare** in the shared entry, `events: { '<id>.<thing>.<happened>': zodSchema }`, and list the
  same names in the manifest's `"events"` array. `check` fails a name outside `<id>.`, any `kit.`
  name, one another installed plugin declares, and one the shared source never mentions.
- **Emit** after the row is stored: `await ctx.emit(name, { payload, idempotencyKey: '<thing>:<id>' })`
  from a route, run or tool, or with `tenantId` from a job, cron, email or public handler. The
  payload is kept `EVENTS_RETENTION_DAYS` (7) and never logged: ids plus what subscribers need.
- **Subscribe**: `eventHandlers: [{ event, name, handle: (e, ctx) => mine(e, eventCtx(ctx)) }]`,
  idempotent on `e.id`. An agent subscribes itself with `triggers: [eventTrigger(event, { where?,
  input })]` — no handler needed.
- **A picker** ("On submit, start …"): the agent opts in with `bindable: [eventBinding(event,
  { input })]`; the editor lists choices from `GET /api/agents/bindable?event=` (or
  `listBindableAgents(ctx, event)` from `@rocketflare/kit-sdk/ai`); the emitting plugin's own handler reads the STORED choice and calls
  `eventCtx(ctx).startBoundAgent(key)`, which re-checks the opt-in (403 `agent_not_bindable`).
- **Test** with `deliverEvents(env, db)` from `@testkit/integration` after the emitting request.
  Worked example: `packages/plugin-example-feature/src/events/` and `src/agents/note-stats.ts`.

## Two things nothing else will catch

- **Migrations are the host's, always.** Each `meta/NNNN_snapshot.json` carries the whole cumulative
  schema, so importing a foreign one teaches drizzle a current state that has never heard of this
  app's tables — and the *next* `pnpm db:generate` emits `DROP TABLE` for real data. Silent,
  delayed, destructive.
- **Expand and contract, never rename.** drizzle-kit's rename prompt has no non-interactive answer,
  so a plugin release that renames a column is a release nobody can apply unattended. Add, migrate,
  backfill, remove in a later version.
