# /rf-plugin — reference

What `pnpm plugin` reads, what it refuses, and what each command proves. The design and its
reasons are `docs/CONCEPTS.md` §16; the seam is `apps/web/src/plugins/KIT.md`. This file is for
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
| Handle a request | `requestCtx` | `@rocketflare/kit-sdk/http` |
| Build a router, validate a body | `createRouter` | `@rocketflare/kit-sdk/http` |
| Check what a role may do | `RequestCtx.guard` | `@rocketflare/kit-sdk/http` |
| Check what a row-level reader may see | `RequestCtx.scope` | `@rocketflare/kit-sdk/http` |
| Check whether this deployment ships a surface | `hasFeature` | `@rocketflare/kit-sdk/auth` |
| Gate a whole mount on a feature flag | `requireFeature` | `@rocketflare/kit-sdk/auth` |
| Attach the scaffold's routes to the engine | `withRoutes` | `@rocketflare/kit-sdk/assembly` |
| Attach the scaffold's pages and nav to the engine's UI half | `withPages` | `@rocketflare/kit-sdk/assembly` |
| Read a `:id` parameter safely | `RequestCtx.uuid` | `@rocketflare/kit-sdk/http` |
| Answer a paginated list | `RequestCtx.page` | `@rocketflare/kit-sdk/http` |
| Fail with the shared error envelope | `RequestCtx.notFound` | `@rocketflare/kit-sdk/http` |
| Run a side effect after the response | `RequestCtx.defer` | `@rocketflare/kit-sdk/http` |
| Enqueue a job | `RequestCtx.enqueue` | `@rocketflare/kit-sdk/http` |
| Handle a job | `jobCtx` | `@rocketflare/kit-sdk/jobs` |
| Run a scheduled task | `perTenantTask` (once per organisation, never where the unit is off), or `cronCtx` with `allTenants: true` (the one opt-out, which skips what it does for each organisation in `ctx.tenantsOff`; a task that is neither does not compile) | `@rocketflare/kit-sdk/jobs` |
| Publish a function to other units | `definePublic` (refuses while the unit is off; the gate fails an unwrapped server-entry function) | `@rocketflare/kit-sdk/auth` |
| Go on when another unit is turned off | `DomainUnavailableError` (what `definePublic` throws; catch with `instanceof`) | `@rocketflare/kit-sdk/auth` |
| Keep knowledge to the people who may open your unit | `ingestDocument` with `domain: '<your id>'` (the source's namespace; never `knowledgeSources` keyed on `scope.bypass`) | `@rocketflare/kit-sdk/knowledge` |
| Run a durable multi-step workflow (a class factory handed the app's `kit`) | `workflowCtxOn` | `@rocketflare/kit-sdk/workflow` |
| Park a run until somebody answers | `WorkflowCtx.waitForEvent` | `@rocketflare/kit-sdk/workflow` |
| Tell open tabs a family of rows moved | `RequestCtx.nudge` | `@rocketflare/kit-sdk/http` |
| Notify one person | `notify` | `@rocketflare/kit-sdk/events` |
| Write to the audit log, as who acted (`recordActivityAs(db, input, ctx.actor)`) | `recordActivityAs` | `@rocketflare/kit-sdk/events` |
| Know who a call acts for (to pass it on) | `PluginContext.actor` (on every context, `ToolCtx` included) | `@rocketflare/kit-sdk/types` |
| Reach a per-tenant Durable Object | `durableObject` | `@rocketflare/kit-sdk/events` |
| Store or read a file | `RequestCtx.storage` | `@rocketflare/kit-sdk/http` |
| Reach the runtime from any context (queue, store, hub, models) | `PluginContext.platform` | `@rocketflare/kit-sdk/types` |
| Write several rows as one transaction | `transaction` | `@rocketflare/kit-sdk/db` |
| Seed a new organisation | `HookCtx` | `@rocketflare/kit-sdk/db` |
| Add rows to `pnpm seed --demo` | `SeedCtx` | `@rocketflare/kit-sdk/db` |
| Give every agent run a tool | `defineTool` | `@rocketflare/kit-sdk/ai` |
| Read what the run’s requester may read | `ToolCtx` | `@rocketflare/kit-sdk/ai` |
| Write an agent | `AgentCtx` | `@rocketflare/kit-sdk/ai` |
| Make a side effect happen once per run | `AgentCtx.once` | `@rocketflare/kit-sdk/ai` |
| Tell open tabs a record an agent changed | `AgentCtx.nudge` | `@rocketflare/kit-sdk/ai` |
| Say which record a run is about (nudged on each state change, listed by) | `StartAgentRunInput.subject` | `@rocketflare/kit-sdk/agent-runs` |
| Run an agent after another run settles (a follow-up, as the same person) | `eventTrigger` on `KIT_RUN_SETTLED_EVENT` | `@rocketflare/kit-sdk/agent-runs` |
| Ledger a model call | `recordUsage` | `@rocketflare/kit-sdk/ai` |
| Trace a model call | `withAgentTrace` | `@rocketflare/kit-sdk/observability` |
| Restrict a row to groups | `sharedWithMyGroups` | `@rocketflare/kit-sdk/access` |
| Read or write who may see a row | `RequestCtx.visibility` | `@rocketflare/kit-sdk/http` |
| Read the reader’s groups and their types | `RequestCtx.groups` | `@rocketflare/kit-sdk/http` |
| Escape a handler with a snapshot | `RequestCtx.detached` | `@rocketflare/kit-sdk/http` |
| Read what other plugins contributed (`extensions(ctx, key)`) | `extensions` | `@rocketflare/kit-sdk/units` |
| Hand a library the whole schema (`allTables(ctx.db)`) | `allTables` | `@rocketflare/kit-sdk/db` |
| Declare a tenant-scoped table | `tenantRef` | `@rocketflare/kit-sdk/schema-symbols` |
| Give a table its RLS policy | `tenantIsolation` | `@rocketflare/kit-sdk/schema-symbols` |
| Add a nav item and a route | `UiPlugin` | `@rocketflare/kit-sdk/plugin-types` |
| Guard a nav item on a flag | `featureGuard` | `@rocketflare/kit-sdk/ui-wiring` |
| Call the API from a page | `api` | `@rocketflare/kit-sdk/ui-kit` |
| Declare contracts, jobs, subjects, flags | `SharedPlugin` | `@rocketflare/kit-contracts/plugins/api` |
| Answer a paginated list, in the contract | `paginatedResponse` | `@rocketflare/kit-contracts/plugins/api` |
| Add a CLI command | `CliPlugin` | `@rocketflare/kit-cli/plugins/api` |
| Call the API from a command | `requireClient` | `@rocketflare/kit-cli/plugins/api` |
| Prove tenant isolation | `request` | `@rocketflare/kit-testkit/integration` |
| Prove a cron task is dispatched (`runCron(cron, env, ctx, { unit: '<id>', tenants: [tenant.id] })`) | `runCron` | `@rocketflare/kit-testkit/integration` |
| Build a fake request context | `makeRequestCtx` | `@rocketflare/kit-testkit/unit` |
| Assert only your own entries in a shared registry | `expectOwnContributions` | `@rocketflare/kit-testkit/unit` |

**Every kit-sdk form takes the context, never the app**: `toolCtx`, `agentCtx`,
`chatModelAvailable`, `listAgents(ctx)`, `listBindableAgents(ctx, event)` (`/ai`); `publicCtx`,
`memberCan` (`/public`); `identityFor`, `provisionFor` (`/identity`); the knowledge writes and
`searchKnowledge` (`/knowledge`); `extensions(ctx, key)`, `extensionSources(ctx, key)` (`/units`);
`allTables(ctx.db)` (`/db`); `stepRealtime(ctx.platform.realtime)` (`/realtime-step`);
`useUiExtensions`, `useUiExtensionSources`, `useNavigationEntries` (`/ui-kit`). They refuse a
context a test assembled by hand without `platform`, `units` and `contracts`: build it with
`@testkit/unit`. A Workflow class is built outside any context: export a class factory the app's
worker barrel calls with `kit`, and build the context with `workflowCtxOn` (`/workflow`).

**Another plugin's tables.** `allTables(db)` holds every installed unit's tables at run time, but
its TYPE is the package's registry (`src/registry.test-d.ts`). A plugin it requires
(`requires.plugins`) is a dependency in its `package.json` (`workspace:*`) with its `./schema`
imported in the registry; `pnpm plugin convert` adds both when the plugin reads that plugin's
tables. A plugin it reads only when installed stays out of the registry and is read as optional:
`import type { githubAccounts } from '<scope>/plugin-github/schema'` (the package a
devDependency), then `const { githubAccounts: t } = allTables(db) as { githubAccounts?: typeof
githubAccounts }` and a check that `t` is there before the query (convert leaves an
`optional-peer-table` item for each such read).

## Exit codes (`pnpm plugin --help` is authoritative)

| Code | Meaning | What it usually is |
|---|---|---|
| 0 | ok | a plan printed, or an apply that landed |
| 1 | error | anything the script names and stops on |
| 2 | usage | a missing or unknown argument |
| 3 | unreachable with no cached mirror | a bad repo URL, or offline with nothing under `.upgrade/plugins/` — `--no-fetch` reuses the cache. For `list --available`, unreachable at all: it never answers from the cache |
| 5 | no plugin package at the SOURCE | the path or repo holds no `plugin.json` beside a `package.json`. A plugin copied as files (`rocketflare-plugin.json`) is refused here too: convert it (`pnpm plugin convert`) |
| 6 | a requirement is unmet | `requires.surfaces`, `requires.plugins` or a declared secret (`add`), or another plugin requires it (`remove`). **Nothing is written**. A kit outside the `"kit"` range, or a name the ledger lacks, is a warning, never this |
| 7 | the target path exists | most often "plugin '<id>' is already installed — `pnpm plugin upgrade <id>` moves it forward" (a published plugin; the app's own package, `packages/plugin-<id>`, is re-wired instead: `Rewire plugin <id>`, its barrels only) |
| 8 | applied, but the plugin fails `plugin check <id>` (`add`, `upgrade`) | the files are written; fix what the check names. Another plugin's failures are counted in its scope line and never set this code |

## The catalogue — `plugin list --available`

What can be installed, read live: `pnpm plugin list --available [--json]` mirrors each published
repository (`PLUGIN_CATALOGUES` in `packages/kit-tools/src/plugins/internal/plugin-lib.mjs` — the first-party
`rocketflare-dev/rocketflare-plugins`, then `rocketflare-dev/rocketflare-commercial-plugins`)
through the same `.upgrade/plugins/` mirror `add` uses, ALWAYS fetching, and reads every plugin
of its newest lockstep `X.Y.Z` tag, then each plugin whose own `<id>-vX.Y.Z` tag is at least as
new (or that the lockstep tag does not hold) at that tag instead (CONCEPTS §16). Every plugin manifest up to three directories deep is one plugin (never one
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

## The manifest — `plugin.json`, beside the package's `package.json`

A plugin package's manifest is `packages/plugin-<id>/plugin.json`, the same file in the plugin's
repository and in the host. **Every `pnpm plugin check` finding about a manifest names it.**
`packages/plugin-example-feature/plugin.json` is the worked example; its head:

```json
{
  "format": 1,
  "id": "example-feature",
  "label": "Example feature",
  "version": "0.52.3",
  "package": "@rocketflare/plugin-example-feature",
  "repo": "https://github.com/rocketflare-dev/rocketflare.git",
  "kit": ">=1.0.0 <2",
  "uses": {
    "@rocketflare/kit-sdk/http": ["createRouter", "requestCtx", "RequestCtx", "validate"],
    "@rocketflare/kit-sdk/schema-symbols": ["tenantIsolation", "tenantRef", "tenants", "timestamps"]
  },
  "scaffold": {
    "files": ["apps/web/src/plugins/example-feature/api/**", "apps/cli/src/plugins/example-feature/**"],
    "assembly": {
      "server": "apps/web/src/plugins/example-feature/server.ts",
      "ui": "apps/web/src/plugins/example-feature/ui.ts",
      "cli": "apps/cli/src/plugins/example-feature/index.ts"
    }
  },
  "requires": { "surfaces": [], "plugins": [] },
  "dependencies": { "apps/web": { "zod": "^4.6.7" } },
  "bindings": [],
  "crons": [],
  "apiPrefixes": [],
  "vars": [],
  "workerExports": [],
  "skills": ["example-feature"],
  "events": ["example-feature.note.created"],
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
- **`kit`** is a TOP-LEVEL semver range of the kit releases the plugin supports (`">=1.0.0 <2"`;
  `||` joins sets). A kit outside it is a warning in `add`, `upgrade`, `check` and an item in
  `kit:upgrade`'s report, never a refusal: the plugin's typecheck (`plugin check`) is the proof.
  An old `minKit` floor is refused by name; `pnpm plugin export` turns it into a range.
- **`uses`** is **DERIVED, never hand-written**: `{ "<entry>": ["<symbol>"] }`, the kit names
  this plugin imports, written by `pnpm plugin export` from its own files. `check` compares each
  with this kit's ledger (`packages/kit-tools/ledger/<package>.json`): a name it lacks fails, naming the import
  that replaces it when it moved; a deprecated one warns. A recorded `hashes` / `hashesFrom` is
  refused by name: re-export.
- **`requires.kit` and `requires.pluginApi` are gone**, and a manifest still carrying either fails
  LOUDLY naming the replacement rather than being ignored (`docs/CONCEPTS.md` §16).
- **`repo` is required** and `subdir` optional — a plugin you cannot fetch again cannot be upgraded.
  `repo` equal to the kit's own repository with an empty `subdir` means **vendored**: `upgrade`
  defers to `pnpm kit:upgrade` and `kit` is not checked at all, because the same release cut
  both.
- **`package`** is the workspace package name (`@rocketflare/plugin-<id>`); its `package.json`
  `exports` are the plugin's published entries.
- **`scaffold`** lists the files laid into the app in its names (`files`, `tests`) and the
  `assembly` files the barrel lines import.
- **`dependencies`** are the libraries the scaffold imports, installed into the HOST's packages
  (`pnpm --dir apps/web add …`); the package's own come from its `package.json`.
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
- **`workerExports`** are the Durable Object / Workflow class names the plugin's worker entry
  re-exports. **Nobody adds a line by hand**: that
  file is the sixth barrel's half, `plugin add` writes the barrel line, and `plugin check` fails if
  the file does not export every name declared here. Cloudflare resolves `class_name` against the
  named exports of `src/worker.ts` and nowhere else, which is the whole reason the barrel exists.
- **Paths** stay contained, and `add`, `upgrade` and `remove` refuse otherwise before writing:
  the package under `packages/plugin-<id>/`, scaffold and host files at their declared paths,
  `dependencies` keys as plain paths inside the repository, nothing under `.git/` and nothing
  through a symlink.
- **`dev`** is the plugin's dev wiring, read from the manifest by the kit at start-up
  (`packages/kit-tools/src/plugins/plugin-dev.mjs`, `docs/CONCEPTS.md` §16) — nothing is written into a kit file:
  `aliases` (`{ name: path inside the plugin }`) and `processes` (`{ name, color?, dev?, build? }`,
  each `[bin, ...args]` run from `apps/web`, `<pluginDir>` for the plugin's directory relative to
  `apps/web`, tree or package; `web`, `api` and `ui` are reserved names: `dev` beside the one dev
  server, `build` at the end of `pnpm build`). Nothing is proxied: the Worker runs inside Vite, a
  route is an `apiPrefixes` entry, and Vite answers `*.localhost` site hosts itself. `proxy` and
  `siteHosts` are retired: read as absent, a warning from `check` and the plans, dropped by
  `export` and `convert`. Preflight rows go in `src/plugins/<id>/preflight.md`.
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
  A skill directory that already exists in the host stops the install (exit 7). `remove` deletes
  the directory. `.claude/` at the root of a plugin repository is still that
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
  all and lists them for you to delete by hand. `from` is a folder of the package (`seed/`). Only
  the plugin's scaffold may import `apps/web/src/host/<id>/…`, as **`@/host/<id>/…`** (its own id
  only — `packages/kit-testkit/checks/config/plugins.test.ts`), so the assembly (`server.ts`) hands the engine what it
  reads there.
- **`schema.tables`** drives the "generate a migration" step and the cross-plugin collision check
  below — so a table missing from it is a table nothing verifies;
  `schema.rlsExcluded` is the plugin's half of `RLS_EXCLUDED_TABLES`, with a reason, for a table
  that has no `tenant_id`.
- **`migrations[]`** carries *descriptions*, never file names. A plugin ships no migration, ever.

## What `add` writes

The rule it enforces: **a plugin writes only its own package, its scaffold, the skills it
declares, its declared hooks in `.claude/settings.json` and the host files it seeds** — so an
install stays reversible with git (the seeded host files excepted: they are yours).

| What | Where | What happens |
|---|---|---|
| the package | `packages/plugin-<id>/` | copied byte for byte, never translated, after every file is checked against its `release.json` |
| the scaffold | the release's `scaffold/` | laid into the app at the same paths, in the app's names; the app's from then on |
| skills | `skills/<dir>/**` for a `<dir>` listed in `"skills"` | copied to `.claude/skills/<dir>/**` |
| host files | a `"hostFiles"` entry's `from` | copied to its `path` only where absent; then the developer's — `upgrade` and `remove` never touch it |
| barrel lines | the six barrels | one line each, importing the assembly file or the package subpath |
| records | `.rocketflare.json` | the surface; `kit:verify` holds the package to its own `release.json` |

A file the release lists that is missing, extra, a symlink or a case twin, a path that leaves the
package, or one the app's `.gitignore` would hide refuses the install before anything is written.

## What `check` verifies

One `✖` line per failure and exit 1 on any; silence plus `✔ n plugin(s) check out` otherwise.
`check <id>` shows that plugin's lines and exits on them alone (`✔ <id> checks out`): every plugin
is still read, so a collision is in scope for both sides, and a closing `(scoped to <id>; …)` line
counts the failures and warnings of the other plugins. `--json` adds `scope: { plugin, otherFindings }`.
**Every finding is `<file>:<line> <what is wrong> — <the exact change>`** — the line number only
where the complaint is AT a place in a file, never fabricated. Per installed plugin:

- the **manifest** `packages/plugin-<id>/plugin.json` exists — "the surface says installed, the
  tree says no" — and **parses**; a plugin copied into the tree (the shape before 1.0) fails
  `<id>:tree`, naming `pnpm plugin convert`;
- **the package** as `kit:verify` sees it: `plugin.json` and `package.json` agree on the id and
  version, the package is `private` and named `<scope>/plugin-<id>`, each export a subpath this
  kit wires or one the plugin's own files import (`./engine`: a warning when nothing of the
  plugin imports it), under `src/` and never `internal/`;
- **every manifest field this kit reads**: its `format`, a valid `"kit"` range, no `minKit`,
  `hashes`, `requires.kit` or `requires.pluginApi` (each refused by name), the scaffold and
  assembly paths, the `dev` block, its secrets' names;
- each **barrel line** it needs is there;
- **`requires`** still holds: every required surface is present and every required plugin is
  installed at or above its `minVersion`;
- **its imports, by name**: `uses` re-derived from the package's source. A name this kit's ledger
  (`packages/kit-tools/ledger/<package>.json`) lacks FAILS (`<id>:api:<entry>#<name>`), naming its replacement
  import when it moved; a deprecated one warns; an import outside the kit's plugin entries (an app
  path, `@rocketflare/shared/*`) warns; a recorded `uses` that differs from the source warns
  (re-run `pnpm plugin export <id> --in-place`). This kit outside the `"kit"` range warns
  (`<id>:kit-range`; not for a vendored plugin). The package's own `typecheck` script runs next
  and fails as `<id>:typecheck` (`--no-typecheck` skips it): it is the proof;
- **role names** in its code are ones the role matrix holds (`role-name`, a warning);
- **its tool names are ones every surface accepts and nobody else's** — 1–64 of `A–Z a–z 0–9 _ -`
  (MCP allows `.`, the chat models refuse it), never a core tool's name and never another installed
  plugin's; every tool answers `egress`, and the trifecta and `maxAutonomy` are read from the
  same values;
- **a multipart route stays under the 1 MB body cap**;
- **no two installed plugins declare the same table name.** The prefix convention is what keeps
  them apart and nothing derives a table name from an id, so the collision is the checkable half.
  TS2308 catches a duplicated EXPORT symbol, not a duplicated `pgTable('orders', …)`, and past
  that point drizzle-kit emits DDL for one name twice and a single generated `DROP TABLE` takes
  the other plugin's data. It fails for BOTH plugins.

**No tiers.** Every installed plugin is checked strictly: nothing left is a rule a RELEASED plugin
cannot retroactively satisfy, because `uses` is a measurement of the plugin's own code. `warn:` and
`note:` are for findings that are not faults in a plugin at all — a plugin declaring no `"kit"`
range, or a vendored one — and for a **deprecated member the kit still reads**. A later kit
release removes the old name with a porting-note step, and only then does it fail.

`pnpm plugin check --json` prints the same audit as data: `{ format, ok, plugins, failures,
warnings, notes }`. `failures` and `warnings` are separate lists so `ok` keeps meaning "this exits 0", and
each entry carries `file`, `line`, `problem`, `fix`, `kind` and `assert` as fields. CI runs the same
command a person runs.

## Version clashes, at `add` time

`plugin add` compares every declared dependency against the range the host's `package.json` already
has, and against every other installed plugin's declared range. A difference is printed under
**Dependency clashes** and becomes a **human** step, because `pnpm add` would overwrite the
existing range without a word — and the app's `package.json` is scaffold: a kit upgrade merges
only the kit's own changes into it, never a plugin's ranges. It warns rather than refusing: a clash is very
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
`requires` and `history[]`, which `pnpm plugin upgrade` reads (`docs/CONCEPTS.md` §16), recorded
in `.rocketflare.json`, committed, so the team and CI see it. A plugin package is always recorded
there (`--local` is refused for one). The reader is `readManifest()`
(`packages/kit-tools/src/repository/internal/manifest.mjs`).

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
(≤ 10 MB — `packages/kit-testkit/checks/config/plugins.test.ts` refuses more) REPLACES the 1 MB cap beneath the prefix for
every content type (JSON, form-encoded SAML POST, `application/scim+json`). The same test refuses a
public mount outside the plugin's own `/api/hooks/<id>` and any authed mount under `/api/hooks`.

**A webhook whose URL the vendor fixes** (`POST /api/<vendor>/webhook`, set in its console) is an
outside mount, not a public mount: `outsideMounts: [{ path: '/api/<vendor>/webhook', router,
access: 'public', reason: "the vendor's console fixes this URL", rateLimit?, bodyLimitBytes? }]`
in `withRoutes`. Same guard, same `publicCtx`; the handler verifies the HMAC before anything else.
An authed one (`access: 'authed'`, optional `gate`) gets auth and the unit's door. The app refuses
one on a kit route, another unit's prefix or another outside path at load; `plugin check` warns
each, naming the reason (`docs/CONCEPTS.md` §16, "Outside mounts").

## Identity and SSO

The contract is in `apps/web/src/plugins/KIT.md` (never write a session; prove the tenant first;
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
  otherwise, and `packages/kit-testkit/checks/config/plugins.test.ts` fails). Its `errors` give the login page copy for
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
  `eventCtx(ctx).startBoundAgent(key)`, which re-checks the opt-in (403 `agent_not_bindable`;
  a `startedBy: 'unit'` agent never opts in, whatever it declares).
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
