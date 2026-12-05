# Rocketflare 1.0, Phase A step 11: plugin preparation in both plugin repositories

The working design for step 11 of `hybrid-kit-1-0.md` (§15, §18 "Plugins: moving the two
repositories", §22). Written 2026-12-02 from a read of `kit/1.0-phase-a` at `6194c445` (step 8
done) and of every plugin at its latest tag. Step 11 prepares the twelve plugins for Phase B,
where each becomes a sealed package (`packages/plugin-<id>`, the **engine**) plus routes, pages,
nav and tests copied into the app as a domain (the **scaffold**). This step changes no plugin. It
measures them, designs the preparation, and adds the warnings that make the preparation visible.

**Paths** are relative to the repository root. A plugin's server tree is
`apps/web/src/plugins/<id>/`, written from `<id>/` where plain.

**Commercial plugins.** The commercial repository is private. Its two plugins (`sso`, `sites`) are
given here as counts and categories only.

**Method.** Each plugin was extracted from its tag with `git archive` into a scratch directory and
measured by throwaway scripts using the kit's own parser (`oxc-parser`, through
`scripts/lib/thin-rules.mjs`). All twelve were then installed with `pnpm plugin add` into one
scratch clone of `kit/1.0-phase-a`, as `kit.yml`'s plugins job installs them, and the baseline was
run there. The scratch database (`rocketflare_test_f8a30e24`) was dropped by name and the clone
deleted. **Kit 0.52.0** (`2f38331b`) was extracted the same way to settle which names exist on
both kits. The scripts were not committed; the rules they used are, in `scripts/lib/thin-rules.mjs`
and `scripts/lib/plugin-shape.mjs` (§8).

---

## 1. Measured: the twelve plugins

### Versions

| Plugin | Tag | minKit | Repository |
|---|---|---|---|
| analytics | `analytics-v3.17.0` | 0.50.0 | public |
| connectors | `connectors-v3.16.0` | 0.48.0 | public |
| freeagent | `freeagent-v3.17.0` | 0.48.0 | public |
| global-search | `3.14.0` (lockstep tag) | 0.31.0 | public |
| guide | `guide-v3.16.0` | 0.48.0 | public |
| inbox | `inbox-v3.16.0` | 0.48.0 | public |
| issue-reports | `3.14.0` (lockstep tag) | 0.29.0 | public |
| m365 | `3.14.0` (lockstep tag) | 0.29.0 | public |
| web-knowledge | `web-knowledge-v3.17.0` | 0.51.0 | public |
| sso | `sso-v0.11.0` | 0.49.0 | commercial |
| sites | `sites-v0.13.1` | 0.50.0 | commercial |
| example-feature | 0.1.0, vendored in the kit | 0.8.0 | kit |

Each repository's `main` holds the tagged version of every plugin. The plan's §18 says sso 0.12
and sites 0.11. Neither tag exists: the latest are sso 0.11.0 and sites 0.13.1.

### Size: files / lines by tree

| Plugin | server | ui | shared | cli | tests |
|---|---|---|---|---|---|
| analytics | 42 / 3512 | 15 / 1974 | 2 / 223 | 1 / 104 | 18 / 3883 |
| connectors | 22 / 3154 | 5 / 750 | 1 / 303 | 1 / 113 | 2 / 1330 |
| freeagent | 24 / 3778 | 5 / 550 | 2 / 318 | 1 / 60 | 4 / 1562 |
| global-search | 17 / 1552 | 13 / 1690 | 2 / 589 | – | 9 / 2097 |
| guide | 12 / 1087 | 13 / 1557 | 3 / 1288 | – | 8 / 1438 |
| inbox | 16 / 2377 | 5 / 654 | 1 / 241 | 1 / 66 | 4 / 1930 |
| issue-reports | 8 / 766 | 5 / 628 | 1 / 126 | – | 4 / 498 |
| m365 | 6 / 760 | – | 1 / 30 | – | 3 / 638 |
| web-knowledge | 20 / 1354 | 4 / 343 | 1 / 157 | 1 / 45 | 3 / 665 |
| sso | 42 / 6186 | 6 / 1336 | 1 / 427 | – | 40 / 5119 |
| sites | 131 / 31303 | 121 / 23512 | 25 / 4639 | 9 / 3979 | 91 / 31112 |
| example-feature | 17 / 1646 | 4 / 294 | 1 / 172 | 1 / 82 | 8 / 1436 |

`server` is the plugin's `apps/web/src/plugins/<id>/` tree without `ui/` and `tests/`.

### Routes, by the thin-route rule

The kit has no mechanical thin-route checker. Its routes are held to the convention in
`.claude/rules/api.md` ("Routes are thin": no database in a route, no security check in a route,
guards in services) by review. The rule was therefore written as code (`routeReasons`, §8) and
calibrated on the kit's own 46 route files and 182 handlers. It flags six files, which are
exactly the ones step 3 left fat on purpose: the protocol routers (`agui`, `mcp`, `oauth`,
`identity-events`, `ws`) and `health`'s database ping. Four handlers are fat.

A route file is one that makes a router (`createRouter()`, `new Hono()`). It is fat for:

- **query**: it imports `drizzle-orm` or a schema module, or calls `select`, `insert`, `update`,
  `delete`, `execute` or `transaction` on `db` or `tx`;
- **guard**: it calls `ctx.guard` or `ctx.can`;
- **access**: it reads `isAdmin`, `isOwner` or `isGlobalAdmin`, or compares a role with a role's
  name;
- **logic**: it holds 25 or more lines of helpers that register no handler;
- **long**: it has a handler of 40 or more lines.

The guard reason is the adaptation for plugins. The kit's routes call no guard (§8.1), but the
plugin API hands routes `ctx.guard`, so a plugin's route can guard itself. The rule says the guard
belongs in the service, so that a rewritten scaffold route cannot drop it.

| Plugin | route files / handlers | fat files | fat handlers | reasons |
|---|---|---|---|---|
| analytics | 2 / 12 | 2 | 9 | query, guard ×2, access, long |
| connectors | 2 / 8 | 2 | 8 | query, guard, access, long ×2 |
| freeagent | 2 / 7 | 2 | 7 | query, guard, long ×2 |
| global-search | 1 / 5 | 1 | 3 | guard, access |
| guide | 1 / 4 | 1 | 4 | access, long |
| inbox | 1 / 9 | 1 | 9 | query, guard, logic, long |
| issue-reports | 1 / 1 | 1 | 1 | guard |
| m365 | 0 | – | – | – |
| web-knowledge | 1 / 3 | 1 | 3 | guard |
| sso | 4 / 40 | 2 | 4 | – |
| sites | 30 / 90 | 29 | 53 | all five |
| example-feature | 3 / 10 | 1 | 7 | guard |

The kit's own reference plugin guards in its routes (7 of its 10 handlers). Every plugin author
copied that, so the reference is fixed first (§4, slice P1).

### Pages, by the thin-pages rule

A plugin's pages are every file a `lazy(() => import(…))` of its UI tree loads, except components,
hooks and lib, plus every file under `ui/pages/`. They are judged by `pageReasons`, the same rule
`pnpm kit:thin-pages` holds the kit's 78 pages to. The plugin's transport is `api` from
`@/plugins/api/ui`, and its route table is its `ui/index.ts`.

| Plugin | pages | fat | reasons |
|---|---|---|---|
| analytics | 3 | 0 | – |
| connectors | 2 | 1 | hook (a hook declared in the page) |
| freeagent | 2 | 1 | hook (the same) |
| global-search | 4 | 0 | – (its command palette is a lazily loaded component: `state`, `widget`) |
| guide | 8 | 4 | query ×2, state ×2, logic (a remark plugin under `pages/`) |
| inbox | 2 | 0 | – |
| issue-reports | 2 | 1 | logic (66 lines of helpers) |
| m365 | 0 | – | – |
| web-knowledge | 1 | 0 | – |
| sso | 2 | 1 | – |
| sites | 7 | 4 | – |
| example-feature | 1 | 0 | – |

### Platform reached past the context

There are no `cloudflare:` imports and no `caches` uses anywhere. `crypto.subtle` is web
standard and is not counted.

- **guide** reads the kit's `AI` binding (`services/sync.ts:66`), a `Pick<PluginBindings, 'AI'>`
  that chooses the platform embedder. Neither kit exports a "which platform model" helper.
- **web-knowledge** calls `AI.toMarkdown` (`services/fetch-page.ts:62`). Its replacement,
  `ctx.platform.converter`, exists on 1.0 only.
- **inbox** names `ForwardableEmailMessage` in four test spots. 1.0 has the neutral
  `PluginEmailMessage`; 0.52 has none.
- **One commercial plugin** reads its own three declared bindings (about 19 read sites through one
  accessor) and names their Cloudflare types in 5 source files. They are its own bindings, which
  is allowed, and the kit has no neutral type for a plugin-declared binding.

### Role names

The table counts comparisons and lists by name. Reads of the sanctioned `isAdmin` / `isOwner`
flags are in the last column.

| Plugin | by name | flags read |
|---|---|---|
| analytics | 3: `eq(tenantUsers.role, 'owner' / 'admin' / 'member')` in `cubes/tenant-users.ts` | 11 |
| inbox | 1: `eq(tenantUsers.role, 'owner')` in `services/knowledge.ts` | – |
| guide | 2 comparisons + 2 lists, in its shared `content.ts` / `index.ts` | 26 |
| example-feature | 1 list: `z.enum(['admin', 'member'])` in `api/sso.ts` | – |
| global-search | – | 3 |
| sso | 9 | 9 |
| sites | 3 | 8 |

The four public spots are the four the roles doc names (its "For slices 5–6, the replant and
step 11").

### Deprecated kit names called (call sites, source + tests)

| Plugin | name → replacement: sites |
|---|---|
| analytics | `recordActivity` → `recordActivityAs`: 5 · `showSuccessToast` / `successMessage` → delete: 4 + 4 · `dispatchScheduled` → `runCron`: 1 (test) · `JobOf` via `@rocketflare/shared/jobs` → `@rocketflare/shared/plugins/api`: 1 |
| connectors | `recordActivity` 3 · `dispatchScheduled` 1 (test) · `shared/jobs` 1 |
| freeagent | `recordActivity` 2 · `dispatchScheduled` 2 (test) · `shared/jobs` 1 |
| global-search | `recordActivity` 1 |
| guide | `dispatchScheduled` 1 (test) · `shared/jobs` 1 |
| inbox | `recordActivity` 2 · `shared/jobs` 1 |
| issue-reports | `@rocketflare/shared/ai/agents` 3 + 1 (test), a composer path that stays valid |
| web-knowledge | `recordActivity` 1 |
| sso | 3 names, 5 sites |
| sites | 10 names, 24 sites, 3 of them deep imports (recorded crossings) |
| m365, example-feature | none (the example already calls `recordActivityAs`) |

### Calls without an actor

The only `…As` pair on the plugin entries is `recordActivity` / `recordActivityAs`. So the actorless
calls are exactly the `recordActivity` sites above: 14 in the public plugins and 4 in the
commercial ones.

### Dependencies, tables, crons, jobs, bindings, guidance

- **Third-party dependencies:**
  - analytics: `d3`, `drizzle-cube`, `react-grid-layout`, `react-is`, `recharts`;
  - guide: `react-markdown`, `rehype-raw`, `rehype-sanitize`, `remark-gfm`;
  - inbox: `postal-mime`;
  - issue-reports: `react-markdown`, `remark-gfm`;
  - m365: `jose`;
  - the commercial plugins: 6 and 2.
- **Crons** (all hourly or slower):
  - analytics `15 * * * *`;
  - connectors `17 * * * *`;
  - freeagent `18 * * * *`;
  - guide `20 4 * * *`;
  - one commercial plugin hourly.
- **Requires:**
  - m365 requires connectors;
  - global-search, guide and inbox need the knowledge feature;
  - issue-reports needs agents.
- **Own bindings:** one commercial plugin, 3.
- **Shipped guidance:**
  - analytics ships 4 skills;
  - one commercial plugin ships 8;
  - guide ships 1 skill with scripts and 7 seeded host files;
  - the others ship 0 or 1.
- **Tables:** example-feature has one (`example_notes`). Installing the eleven others made the
  host generate eight plugin migrations in the scratch clone (`0049` to `0056`); issue-reports,
  guide and m365 add none.

### The first sort of every file

Each file was classed by where it lives and what it imports:

- **md**: the manifest, docs, skills and seeds;
- **engine**: services, db, jobs, crons, tools, agents, shared contracts, hooks, components;
- **scaffold**: routes, pages, nav, CLI commands;
- **t-eng / t-ex** (engine / scaffold test): a test that drives only services, or one that
  drives routes through `request(…)` or renders pages;
- **mixed**: a test that does both.

| Plugin | md | engine | scaffold | t-eng | t-ex | mixed | total |
|---|---|---|---|---|---|---|---|
| analytics | 45 | 42 | 11 | 11 | 2 | 5 | 116 |
| connectors | 30 | 22 | 4 | 0 | 1 | 1 | 58 |
| freeagent | 22 | 25 | 4 | 3 | 0 | 1 | 55 |
| global-search | 14 | 24 | 5 | 5 | 3 | 1 | 52 |
| guide | 22 | 16 | 16 | 6 | 1 | 1 | 62 |
| inbox | 21 | 17 | 3 | 1 | 0 | 3 | 45 |
| issue-reports | 19 | 9 | 3 | 2 | 2 | 0 | 35 |
| m365 | 25 | 4 | 0 | 2 | 1 | 0 | 32 |
| web-knowledge | 31 | 21 | 2 | 1 | 1 | 1 | 57 |
| sso | 20 | 40 | 6 | 35 | 1 | 4 | 106 |
| sites | 51 | 237 | 37 | 57 | 5 | 28 | 415 |
| example-feature | 3 | 17 | 4 | 5 | 2 | 1 | 32 |

**Tests by where they would run.** The engine package would run the t-eng tests, which need no
route. The scaffold needs t-ex. A mixed test splits. Across the public nine: 31 engine, 11
scaffold, 13 to split.

**Doubtful files, in every plugin:**
- the two declaration files: the `ServerPlugin` `index.ts` and the `UiPlugin` `ui/index.ts`. Both
  are engine by meaning but import the routes and pages;
- CLI commands: scaffold by shape, but they call scaffold routes, so they are sealed callers of the
  scaffold;
- dashboard templates (analytics);
- seeded host files (guide);
- test support files;
- the mixed tests.

**Engine files that import a scaffold file**, apart from the two declaration files:
- analytics: 2. Its `extensions.ts` and `services/dashboard-templates.ts` import its dashboards,
  because `onTenantCreated` seeds dashboard templates;
- one commercial plugin: 5;
- every other plugin: 0.

### The baseline (all twelve in one scratch clone of `kit/1.0-phase-a`)

`pnpm plugin add <repo>#<tag>` for each, `pnpm db:generate`, then:

- **`pnpm plugin check`**: exit 0, `ok: true`, 0 failures, 21 warnings, 1 note. Verbatim for
  the public plugins:
  ```
  analytics:deprecated:@/plugins/api:recordActivity :: uses recordActivity from @/plugins/api, which is deprecated || use recordActivityAs instead
  analytics:deprecated:@testkit/integration:dispatchScheduled :: uses dispatchScheduled from @testkit/integration, which is deprecated || use runCron instead
  web-knowledge:deprecated:@/plugins/api:recordActivity :: (the same)
  connectors:deprecated:@/plugins/api:recordActivity :: (the same)
  connectors:deprecated:@testkit/integration:dispatchScheduled :: (the same)
  freeagent:deprecated:@/plugins/api:recordActivity :: (the same)
  freeagent:deprecated:@testkit/integration:dispatchScheduled :: (the same)
  global-search:deprecated:@/plugins/api:recordActivity :: (the same)
  guide:deprecated:@testkit/integration:dispatchScheduled :: (the same)
  inbox:deprecated:@/plugins/api:recordActivity :: (the same)
  note: web-knowledge: tools(ctx) could not be called with the stub context (the egress check builds tools with no database), so its egress was read statically
  ```
  sso: 2 deprecated. sites: 2 deprecated, 7 recorded crossings.
- **`pnpm typecheck`**: exit 0.
- **Each plugin's own tests** (`node scripts/test.mjs api ui config apps/web/src/plugins/<id>/tests`):

  | Plugin | files | tests | time |
  |---|---|---|---|
  | example-feature | 8 | 67 | 14 s |
  | analytics | 16 | 135 | 9 s |
  | web-knowledge | 3 | 69 | 4 s |
  | connectors | 2 | 39 | 5 s |
  | freeagent | 4 | 36 | 4 s |
  | global-search | 9 | 97 | 7 s |
  | guide | 7 | 64 | 7 s |
  | inbox | 4 | 63 | 5 s |
  | issue-reports | 4 | 17 | 4 s |
  | m365 | 2 | 20 | 4 s |
  | sso | 11 | 252 | 10 s |
  | sites | 72 + 1 skipped | 1318 + 8 skipped | 31 s |

  Every test passed. This is the baseline each slice keeps green.

---

## 2. The crux: one plugin version on released 0.52 and on 1.0

**Answer: yes, without a kit backport.** Each slice splits the work into two groups.

**Group N (neutral): works on both kits, so ships now as a minor.**
- Thin routes. Move the query, the guard and the helpers into the plugin's own services, which
  take the whole kit context (`RequestCtx` / `JobCtx`). `ctx.guard` and `ctx.can` exist on both.
- Thin pages. Move the query and the state into the plugin's own hooks under `ui/hooks/`.
- The manifest sort (§3). 0.52's `pluginManifestProblems` ignores unknown manifest keys. This was
  verified on the 0.52 extract: a manifest with extra keys got only its usual "declares no minKit"
  report.
- The test split (by directory, which both kits walk recursively: `testDirs` / `testFiles` in
  `tests/helpers/isolation.ts`).
- Dropping `showSuccessToast` / `successMessage`. Both kits accept a request without them.
- Re-pointing `JobOf` from `@rocketflare/shared/jobs` to `@rocketflare/shared/plugins/api`. Both
  kits export it there.
- Each plugin's own entries (§3).

**Group B: names only 1.0 has.** These wait for the Phase B major, which needs a kit 1.0 anyway.
- `recordActivityAs`, `Actor`, `ctx.actor`;
- `seesAllRows`, `roleLabelIn`, roles from `ctx.contracts`, `withKitDefaultRoles`, `testContracts`;
- `runCron`;
- `ctx.platform` (`converter`, `ai`, `bucket`) and the confirmed-upload `storage`;
- `@rocketflare/shared/kit/*`;
- `PluginEmailMessage`;
- `AgentContext` from `@/plugins/api`, the replacement for one commercial plugin's crossing.

Why no backport is needed: by the owner's decision on step 8's open question 2, the plugin-named
deprecated rows stay in 1.0 and go with the plugin majors (Stage 8). A Group-N release therefore still installs on 1.0 and
passes `plugin check` with exit 0, with warnings. The Phase B major makes the Group-B renames,
which are mechanical and need no judgement: `recordActivity(db, x)` →
`recordActivityAs(db, x, ctx.actor)`, and `dispatchScheduled` → `runCron`.

One trap, measured: `Pick<RequestCtx, 'actor'>` does not compile on 0.52. A service that wants the
actor later must take the whole context now. On 1.0 that context reaches `Actor` through its
member, which also satisfies the actor rule (step 8 §3).

**The optional 0.53 shim**, if the owner wants Group B to ship before 1.0 as well. Every item is
signature-compatible and adds nothing a 0.52 plugin would notice:
- `recordActivityAs(db, input, actor)` delegating to `recordActivity`;
- the `Actor` type;
- an optional `ctx.actor`, always `undefined`;
- `seesAllRows = isAdminLevel`;
- a `runCron` alias;
- `roleLabelIn`.

**Recommendation: no 0.53.** It is a release whose only purpose is a release the plugins then make
again.

---

## 3. The manifest's engine / scaffold sort

### Field shape

Two new keys in `rocketflare-plugin.json`, beside `paths` and `anchor`:

```json
"scaffold": {
  "files": [
    "apps/web/src/plugins/<id>/api/routes/**",
    "apps/web/src/plugins/<id>/ui/pages/**",
    "apps/web/src/plugins/<id>/ui/nav.ts",
    "apps/cli/src/plugins/<id>/**"
  ],
  "tests": [
    "apps/web/src/plugins/<id>/tests/api/routes/**",
    "apps/web/src/plugins/<id>/tests/ui/pages/**"
  ],
  "mounts": {
    "server": "apps/web/src/plugins/<id>/api/mount.ts",
    "ui": "apps/web/src/plugins/<id>/ui/routes.ts"
  }
},
"entries": {
  "server": "apps/web/src/plugins/<id>/public.ts",
  "ui": "apps/web/src/plugins/<id>/ui/public.ts",
  "contracts": "packages/shared/src/plugins/<id>/index.ts",
  "cli": "apps/cli/src/plugins/<id>/public.ts"
}
```

- **Default rule.** Everything under `paths` is engine unless `scaffold.files` or
  `scaffold.tests` matches it. The manifest, docs, skills and seeds are classed by location (they
  already are, by `paths` and `skills`), so no third list is needed.
- **`mounts`** names the only two files through which the engine reaches the scaffold. The
  `ServerPlugin` index imports its routers only from `mounts.server`, and the `UiPlugin` index
  imports its lazy pages and nav only from `mounts.ui`. This settles the two doubtful declaration
  files: they stay engine, and their scaffold half is one file each.
- **`entries`** are what a scaffold file may import from the engine. `public.ts` stays the gated
  cross-unit entry (another unit reaches the plugin through it along `dependsOn`). The scaffold's
  entry is wider, because the scaffold is the plugin's own code, handed to the app to edit.

### Relation to `paths`, `anchor` and the registries

`paths` is unchanged: it still lists every file the plugin installs, and `plugin add` / `remove` /
`upgrade` still read only it. `anchor` is unchanged. The registries (`grants`, `jobs`, `crons`,
`tools`, `agents`, `uploadTargets`, `events`) are engine by definition and are never scaffold. In
Phase B:
- the engine (all of `paths` minus `scaffold.*`) becomes `packages/plugin-<id>`, sealed;
- `scaffold.files` and `scaffold.tests` are copied once into `apps/web/src/<id>/` as an app domain
  that `dependsOn` the plugin;
- `mounts` becomes the domain's own `routes` / `pages` registration.

### What `plugin check` validates (Phase A: warns; Phase B: fails)

1. Every `scaffold.*` glob lies under `paths`.
2. No engine file imports a scaffold file, except the two `mounts` files.
3. No scaffold file imports an engine file except through `entries` (or the declared kit entries).
4. Every `scaffold.tests` file imports a scaffold file or drives a route (`request(…)`), and every
   engine test imports neither.
5. Every scaffold route and page is thin (the warnings already built in §8).
6. Each `entries` file exists, and re-exports only engine files.

Rules 1 to 4 and 6 are built in K3 as warnings (§8 "As built — K3", with its departures). They
reuse the import graph `pluginImportFindings` already builds.

### How app edits are found at replant

At Phase B replant the scaffold is the app's. The plugin release that introduces the split
records, in its manifest, a `scaffold.hashes` map: file → SHA-256 of the released content, made by
the same `plugin export` that writes `uses` and `hashes` today.
- A file whose hash matches is unedited, and replant moves it into the domain silently.
- A differing file is an app edit. Replant moves it as is and lists it in the report.
- An engine file that differs from its release is a local edit to a sealed file. Replant refuses
  it with the file and the diff, and the app either drops the edit or keeps it as a domain
  override.
- No three-way merge, by §8's decision 11.

---

## 4. Phase A warnings that become Phase B failures

`M` marks a fix that is mechanical (a codemod could make it). Each row says which kit the fix runs
on: both, or 1.0 only. The first five rows existed before this step; the rest are new (§8).

| Key | Message (verbatim shape) | Fix | M | Kit |
|---|---|---|---|---|
| `<id>:deprecated:<entry>:<name>` | `uses <name> from <entry>, which is deprecated` | `use <replacement> instead` | yes | 1.0 (replacements are 1.0-only) |
| `<id>:deprecated:<member>` | `declares \`agentTools\`, which the kit renamed \`tools\`` | rename the member | yes | both |
| `<id>:recorded-crossing:…` | the crossing's reason | import from the declared entry | yes | 1.0 |
| `<id>:uses-drift:…` (no hashes) | used and not recorded | re-export with `plugin export` | yes | both |
| `<id>:hash:…` | a changed shape | re-export, check the call | no | both |
| `<id>:shape:fat-route:<file>` | `is a fat route: <reasons>; <n> of <m> handlers` | move the query, guard and helpers into a service taking `ctx` whole | no | both |
| `<id>:shape:fat-page:<file>` | `is a fat page: <reasons>` | server calls and cache into `ui/hooks/`, parts into `ui/components/` | no | both |
| `<id>:shape:platform:<file>` | `uses the platform directly: reads <B> off env` | through the context where it offers one | no | 1.0 (`ctx.platform`) |
| `<id>:shape:role-name:<file>` | `names roles: <n> comparison(s) …, <m> list(s) …` | ask the matrix: `ctx.can`, own `grants`, `isAdmin` / `seesAllRows` | no | partly both |
| `<id>:shape:actorless:<file>` | `calls <name> (<n>×), which records no actor` | `<name>As(…, ctx.actor)` | yes | 1.0 |
| `<id>:shape:deprecated-member:<file>` | `uses showSuccessToast (<n>×), which is deprecated` (also `successMessage`, `uploadPaths`, `uploadLimits`, `api.postForm`, `postForm`) | delete the toast options; declare `uploadTargets`; `upload(target, file)` | toasts yes, uploads no | both |
| `<id>:shape:<kind>:<file>` (K3: `unsorted`, `manifest-key`, `scaffold-outside-paths`, `scaffold-unmatched`, `mount`, `engine-imports-scaffold`, `scaffold-imports-engine`, `test-sort`, `entry`) | the rule broken | sort the manifest; import through `entries` / `mounts` | no | both |

`actorless` replaces `deprecated` where no ledger exists, so it appears **in a copy** (which has no
`docs/ledger/`) for exactly the calls the kit reports as deprecated. Verified: with `docs/ledger`
moved aside in the scratch clone, the six public plugins' `recordActivity` deprecations (one per
plugin) became 12 actorless findings, one per calling file (8 public, 4 commercial).

**Removal version.** The ledger rows carry `deprecated: { use }` and no removal version. Removal
versions come from `removableFrom(since)` in the kit-only `scripts/lib/ledger-diff.mjs`, which a
copy does not have. No released ledger exists yet (0.52.0 shipped none), so every current
deprecation is removable one minor after 1.0.0 at the earliest, and the plugin-named ones are kept until
the plugin majors (Stage 8) by decision. The warning text is therefore not extended with a version. That waits for the
first release that ships a ledger (step 8 L3's note).

---

## 5. Per-plugin slices

The order follows the task: the reference first, then a small commercial one, then the largest
public one, the other eight, and sites last. Every slice is a **minor** release made in the
plugin's repository by its owner, never by this step. Every slice:

- **must not change** route paths, methods, status codes, response bodies, error codes or who gets
  a 403; table names or columns (no migration); job types, cron expressions, event names, query-key
  roots, grants, tool names; the manifest `id`; `minKit`. An exception is a slice that names a
  newer kit symbol, and none in Group N does.
- **proves**:
  1. the plugin's own tests pass on a 0.52 scratch host **and** a `kit/1.0-phase-a` scratch host,
     at least the baseline counts above, with no test assertion edited except a moved file's
     imports;
  2. `pnpm plugin check` exit 0 on both, with the shape warnings below gone;
  3. `pnpm typecheck` on both;
  4. on 1.0, the same tests with an added app role (the roles slice 4 fixture).

Sizes count the work units Part 1 measured: a handler to thin, a page to thin, a call site to
touch, a test to move.

| # | Plugin | Version | Group-N work (from §1) | Size | Shape warnings after |
|---|---|---|---|---|---|
| P1 | example-feature | 0.1.0 → 0.2.0 (vendored, kit commit) | 7 guarded handlers into services; `sso.ts`'s role enum read from contracts (1.0 names allowed: the example ships with the kit); manifest `scaffold` / `entries`; 3 tests to split | S | 0 |
| P2 | sso | 0.11.0 → 0.12.0 | 4 fat handlers in 2 route files; 1 page; 5 files naming roles (Group B for most); manifest sort over 106 files, 35 engine tests | M | role-name only |
| P3 | analytics | 3.17.0 → 3.18.0 | 9 handlers in 2 files (query, guard, access, long); toasts 4 + 4; `JobOf` 1; the cube's fixed role counts become one grouped count by role; dashboards (open question 1); 5 mixed tests | L | 0 |
| P4 | connectors | 3.16.0 → 3.17.0 | 8 handlers in 2 files (one 97-line callback); 1 page hook to `ui/hooks/`; `JobOf` 1 | M | 0 |
| P5 | freeagent | 3.17.0 → 3.18.0 | 7 handlers in 2 files; 1 page hook; `JobOf` 1 | M | 0 |
| P6 | inbox | 3.16.0 → 3.17.0 | 9 handlers, 47 lines of helpers; `JobOf` 1; the `'owner'` pick (open question 4); 3 mixed tests | M | role-name until resolved |
| P7 | guide | 3.16.0 → 3.17.0 | 4 handlers (access, long); 4 pages (2 queries, 2 state, a remark plugin out of `pages/`); `JobOf` 1; audiences (Group B) | M | platform, role-name |
| P8 | global-search | 3.14.0 → 3.15.0 | 3 handlers (guard, access) | S | 0 |
| P9 | web-knowledge | 3.17.0 → 3.18.0 | 3 guarded handlers | S | platform (Group B) |
| P10 | issue-reports | 3.14.0 → 3.15.0 | 1 handler; 1 page's 66 lines of helpers to `ui/lib/` | S | 0 |
| P11 | m365 | 3.14.0 → 3.15.0 | manifest sort only (no routes, no pages) | XS | 0 |
| P12 | sites | 0.13.1 → 0.14.0 | 53 handlers in 29 files; 4 pages; 5 files with deprecated members, uploads included; 28 mixed tests; 5 engine → scaffold imports | XL (split into 3–4 releases by area) | role-name (Group B) |

The global-search, issue-reports and m365 slices also move them off the lockstep tag to per-plugin
tags (`<id>-v<version>`), as the others already are.

**Phase B (one major per plugin, after kit 1.0):**
- the Group B renames (mechanical: `recordActivityAs`, `runCron`, `PluginEmailMessage`);
- `ctx.platform.converter` (web-knowledge) and the platform model (guide);
- roles from `ctx.contracts` (guide audiences, sso);
- the recorded crossings (sites);
- the move into `packages/plugin-<id>` and the scaffold.

---

## 6. Findings from §22 and the "As built" notes, mapped

| Finding (source) | Goes to |
|---|---|
| A plugin context built over its own unit list (`units: []`) that starts a run throws `AgentDirectoryMissingError` (plan §22, twice) | Kit-side guidance: one sentence in the plugin guidance (`apps/web/src/plugins/KIT.md` since step 9's split), and the `rf-plugin` text in §10. No plugin does it. |
| `JobOf` / `AgentRun` composer imports to re-point to `kit/*` (step 6 §"What a published plugin sees") | Phase A: re-point `JobOf` to `@rocketflare/shared/plugins/api` (both kits) in P3–P7, P2, P12. `kit/*` is Phase B. |
| `bindableAgentListResponseSchema` has no hash; needs a kit-contracts home (step 6 open question 2, step 8 L4 and N-SDK notes) | Kit-side, Phase B: give it a kit-contracts home and a hash; P12 moves to it in its major. |
| `useContracts` not on the plugin UI entry (step 6 open question 2, step 7 U-notes) | Kit-side, Phase B (a 1.0-only name), then P12's major. |
| The 7 deprecated rows: plugin-named ones carried to 1.0, removed with the plugin majors (step 8 open question 2) | Group N removes the toast options; the rest are Phase B majors. |
| One commercial plugin's three recorded crossings (step 8 N-SDK) | P12's Phase B major. The replacement (`AgentContext` on `@/plugins/api`) is 1.0-only; then delete the crossings from `PUBLISHED_PLUGIN_CROSSINGS`. |
| A plugin release must record the kit release it was exported against (step 8, "After L3") | Plugin tooling, Phase B (§7). |
| Four places ignore an added role (roles doc, step 11 list) | analytics → P3 (neutral); inbox → P6 (open question 4); guide → P7 (Group B); example `sso.ts` → P1. |
| The `isAdmin` / `isOwner` flags change meaning for added roles (roles doc, risk 7) | Every slice's proof 4 (tests with an added role on 1.0). |
| Kit-only tests fail with the five non-canary plugins installed: their crons, and their docs naming kit-only scripts (roles doc) | Kit-side: no action for crons (kit composition tests are kit-only by rule). The docs that name kit-only scripts: the slice of each plugin whose docs do (not identified here, see §12). |
| Plugin-offered roles (roles doc, decisions) | Open question 5. |
| The example reference plugin guards in its routes (this step) | P1. |
| `guide` needs a "which platform model" helper; none on either kit (this step) | Kit-side, Phase B (`ctx.platform.ai`'s model). |
| A plugin-declared binding has no neutral type (this step) | Kit-side, Phase B: open question 3. |
| The plugin matrix counts `plugin check` warnings as a readiness signal (this step) | §7: the new warnings raise every count; the matrix's threshold needs to read `shape:` keys separately. |

---

## 7. The plugin repositories' tooling

**Today.** Both repositories:
- call the kit's reusable workflows at `@main` (`ci.yml` proves a plugin against the newest kit
  tag only; `plugin-matrix.yml` runs the compatibility matrix);
- release with their own `scripts/release-plugin.mjs`;
- have no name translator. The fork's `plugin-lib.mjs` translates names on `plugin add`; neither
  repository does.

**Now (step 11, with the slices):**
- **`ci.yml` proves on two kits.** It needs a second leg: the newest tag (0.52) **and**
  `kit/1.0-phase-a`, until 1.0 is tagged. This is the crux's proof made routine. It is the one
  workflow change in the kit's reusable `plugin-ci.yml`: a `kit-refs` input, defaulting to the
  newest tag.
- **The matrix keeps counting**, but reports `shape:` warnings as their own column. Otherwise the
  first run after this step reads as a regression in all twelve.
- **`release-plugin.mjs`** writes per-plugin tags, which only the three lockstep plugins still
  lack.

**Phase B:**
- each repository grows a `packages/` layout per plugin;
- `plugin export` writes `scaffold.hashes`;
- `release-plugin.mjs` records the kit release a plugin was exported against;
- `ci.yml` runs the engine's tests alone, without a host, for the t-eng half.

---

## 8. As built (kit side, Part 3)

- **`scripts/lib/thin-rules.mjs`** (new, ships to copies). The thin-pages rule's core moved out of
  the kit-only `kit-thin-pages.mjs`, with its page knowledge passed in as `rules` (`KIT_PAGE_RULES`
  by default), so a plugin's pages are judged by the same code. It adds `routeReasons`, the
  thin-route rule of §1, calibrated as stated there. `kit-thin-pages.mjs` re-exports what it
  exported, and `pnpm kit:thin-pages` still says 0 of 78 pages fat.
- **`scripts/lib/binding-reads.mjs`** (new, ships). The binding-read rule moved out of the
  kit-only `kit-boundaries.mjs`, which re-exports it. `pnpm kit:boundaries` is unchanged.
- **`scripts/lib/plugin-shape.mjs`** + `.d.mts` (new, ships): `shapeProblems(pluginId, sources,
  { kitBindings, ownBindings, actorForms })` and the six rules of §4. Test files are never judged.
- **`scripts/plugin.mjs`**: `checkShape` runs after `checkUses` for every installed plugin and adds
  each finding as a **warning** under `<id>:shape:<rule>:<file>`. `actorForms` are the names the
  plugin uses whose entry also has `<name>As` and that the ledger does not already report as
  deprecated. `ownBindings` come from the plugin's `plugin.json` `bindings`. The exit code is
  unchanged.
- **Removal versions**: not added (§4).
- **Tests**: `apps/web/tests/kit-only/plugin-check-shape.test.ts`, 11 cases on fixture plugins
  (`gamma`), none from a real plugin.
- **The twelve, after**: in the scratch clone, `plugin check` gave exit 0, `ok: true`,
  0 failures, 97 warnings (21 before):

  | Plugin | shape warnings (by rule) |
  |---|---|
  | example-feature | fat-route 1, role-name 1 |
  | analytics | fat-route 2, role-name 1, deprecated-member 2 |
  | web-knowledge | fat-route 1, platform 1 |
  | connectors | fat-route 2, fat-page 1 |
  | freeagent | fat-route 2, fat-page 1 |
  | global-search | fat-route 1 |
  | guide | fat-route 1, platform 1, fat-page 4, role-name 2 |
  | inbox | fat-route 1, role-name 1 |
  | issue-reports | fat-route 1, fat-page 1 |
  | m365 | – |
  | sso | fat-route 2, fat-page 1, role-name 5 |
  | sites | fat-route 29, fat-page 4, role-name 2, deprecated-member 5 |

**Not built, on purpose:**
- the manifest rules of §3, which need the new keys, and so a manifest-schema change and a
  decision (open question 2);
- the `ci.yml` two-kit leg, which is a workflow change in the reusable workflow and wants the
  owner's agreement first.

### As built — K3 (`ac1f464a`, `eeb45812`)

- **Schema.** `rocketflare-plugin.json` (and a vendored `plugin.json`) may carry
  `scaffold { files, tests, mounts { server, ui }, hashes }` and
  `entries { server, ui, contracts, cli }`, in the shape of §3. A key of the wrong TYPE fails like
  any manifest field (`sortManifestProblems`, called from `pluginManifestProblems`); everything
  else is a warning. `paths` is unchanged and `add` / `upgrade` / `remove` read only it.
- **Code.** `scripts/lib/plugin-sort.mjs` + `.d.mts` (new, ships): `classify`, `sortProblems`,
  `scaffoldHashes`, `withScaffoldHashes`. `scripts/plugin.mjs`: `checkSort` runs after
  `checkShape`; `plugin export` and `export <id> --in-place` write `scaffold.hashes` (SHA-256 of
  every scaffold file, sorted, key order kept). Exit codes unchanged.
- **Keys**, all `<id>:shape:<kind>:<file>` warnings: `unsorted` (one per plugin declaring
  neither key, on the manifest), `manifest-key` (an unknown sub-key), `scaffold-outside-paths`
  (rule 1), `scaffold-unmatched` (a glob matching no file), `mount` (a mount that is missing or
  not scaffold), `engine-imports-scaffold` (rule 2), `scaffold-imports-engine` (rule 3),
  `test-sort` (rule 4), `entry` (rule 6: missing, or re-exporting a scaffold file).
- **Departures from §3.** Rule 4 is "a scaffold test imports a scaffold file or NAMES ITS OWN
  MOUNT (`/api/<id>`, `/api/hooks/<id>`); an engine test does neither", not "drives a route":
  an engine test may call a KIT route (`/api/tenants` to create an organisation) without being
  scaffold. `scaffold-unmatched` and `manifest-key` are new. Scaffold tests are held to the
  entries rule like scaffold files.
- **Found while sorting P1, fixed here (`eeb45812`).** (a) The shape check took only the UI entry
  as a page's route table, so a page loaded lazily from `ui/routes.ts` was a reused `widget`
  (fat page). It now takes the file that lazily loads the page. (b) `tests/config/plugins.test.ts`
  held only `ui/index.ts` to the main-bundle allowlist; a manifest's `scaffold.mounts.ui` is
  statically imported by the entry and is now held to it too (proved by adding a `zod` import to
  `ui/routes.ts`: the test fails naming it).
- **0.52.0 accepts the keys.** In a worktree at tag `0.52.0`: its own `example-feature`
  exported, `scaffold` (with `hashes`) and `entries` added, `plugin remove --apply` then
  `plugin add <path> --apply`: the manifest was copied verbatim with both keys, the post-apply
  check and `plugin check` exit 0, `--json` `ok: true`, 0 warnings. 0.52's `plugin export` also
  carries both keys through (P1's proof below).
- **Tests.** `apps/web/tests/kit-only/plugin-check-sort.test.ts`, 14 cases on a fixture plugin
  `gamma`; one more in `plugin-check-shape.test.ts` (a page loaded from the UI mount); a
  freshness test of `example-feature`'s `scaffold.hashes` in `surface.test.ts`.

### As built — P1 (`a84e23f1`, `82bb79a3`, `f2f32485`)

`example-feature` 0.1.0 → 0.2.0, vendored. `plugin check`: 0 warnings for it (before: fat-route 1,
role-name 1). None wait for a 1.0-only name.

- **Characterisation first** (`a84e23f1`, `tests/api/routes/notes-order.test.ts`, 8 tests,
  green on the old code, unchanged after): a non-uuid id is 404 `Not found: id` / `not_found` on
  GET, PATCH and DELETE; a missing uuid is 404 `Note not found` before any 403; a PATCH `{}` is
  400 `Invalid json` / `validation_failed` before the id is read; the own-row 403 messages and
  code; a member's 403 and the owner's 200 on an unowned note; the list's keys, order and
  `pageSize=0` → 400; POST 201 with the row's keys, GET equal to it, DELETE 204 with an empty
  body; ping 202 `[jobId, type, enqueuedAt]`; ping-link `{ url, expiresInSeconds: 600 }`. The
  plugin's existing 75 tests were run before and after with no assertion edited.
- **Routes, before → after** (lines per handler; each now validates, makes one call, answers):

  | Route | Before | After | Service (`services/notes.ts`) |
  |---|---|---|---|
  | `POST /ping` | 15: guard, enqueue, shape the answer | 4 | `pingExampleQueueAs(ctx)` |
  | `POST /ping-link` | 16: guard, sign, build the URL | 3 | `mintExamplePingLinkAs(ctx)` |
  | `GET /notes` | 8: guard, page query | 4 | `listExampleNotesAs(ctx, query)` |
  | `POST /notes` | 22: guard, insert, nudge, emit | 4 | `createExampleNoteAs(ctx, input)` |
  | `GET /notes/:id` | 20: guard, uuid, get, 404 | 3 | `getExampleNoteAs(ctx, rawId)` |
  | `PATCH /notes/:id` | 22: guard, uuid, get, own row, update, nudge | 9 | `updateExampleNoteAs(ctx, rawId, patch)` |
  | `DELETE /notes/:id` | 10: the same, delete | 3 | `deleteExampleNoteAs(ctx, rawId)` |

  `api/routes.ts` 185 → 90 lines. Each service takes `RequestCtx` whole, guards, checks the raw
  id after the role (the same envelope `ctx.uuid` answers, so the bytes match on both kits),
  finds the row, then applies the own-row rule. The page (`ExampleFeaturePage.tsx`) was already
  thin; it now imports its hooks from `ui/public.ts`.
- **Role name** (`api/sso.ts`): both `z.enum(['admin','member'])` became one
  `z.custom<IdpAppRole>` (a short non-empty string). The kit's `signIn` validates the role
  against the app's roles on both kits, so an unknown role is now refused at the callback
  (`oauth_failed`) rather than 400 at `/start`. Development only; in the porting note.
- **The sort.** `scaffold.files`: `api/**`, `ui/pages/**`, `ui/routes.ts`, the CLI tree.
  `scaffold.tests`: `tests/api/routes/**`, `tests/ui/routes/**`. `mounts`: `api/mount.ts`
  (re-exports the two routers), `ui/routes.ts` (the lazy page, nav, guard). `entries`:
  `public.ts` (7 services, the table, the event's activity type, the signing constants),
  `ui/public.ts` (the 4 hooks), the shared contracts. 12 scaffold hashes. `api/notes.ts`,
  `api/hooks.ts`, `api/sso-policy.ts` moved to `services/`; `EXAMPLE_SSO_START_PATH` moved to
  `shared.ts`. No `entries.cli`: the CLI tree imports only the shared contracts.
- **The test split** (11 files, 75 tests, as before): `example-feature.test.ts` (22) → engine
  9 (hooks, tool, MCP, picker; rows written straight to the table) + `routes/notes.test.ts` 13
  (gate, CRUD, isolation, ping, public link, the event via POST); `identity.test.ts` (19) →
  engine 8 (`provisionFor`) + `routes/sso.test.ts` 11; `sso-required.test.ts` and
  `ui/feature-flag-nav.test.tsx` moved under `routes/`. The isolation template the kit points to
  (`plugin check`'s `isolation` fix text, `.claude/rules/kit/testing.md`) is now
  `routes/notes.test.ts`.
- **Both kits.** The tree swapped into the 0.52.0 worktree (all four trees). `plugin check` fails
  on four names, all already in the vendored example before P1 and none added by it:
  `recordActivityAs` (`events/note-created.ts`), `testContracts` and
  `@rocketflare/shared/kit/jobs` (`tests/config/contracts.test.ts`), `testKitUi`
  (`tests/ui/notes-query-keys.test.ts`, a file 0.52 does not have). With those three files taken
  from 0.52's own example (the last one deleted) and the manifest re-made by 0.52's
  `plugin export` + `plugin add <path> --apply` (both keys kept, 12 scaffold hashes): `plugin
  check` exit 0, 0 warnings; `pnpm typecheck` green; the plugin's api/ui/config tests 10 files,
  73 tests green; `tests/config/plugins.test.ts` + `isolation-contract.test.ts` green; Biome
  clean. **Decision: those four stay 1.0-only (Phase B for a published plugin; the vendored
  example ships with the kit, so it keeps them). No backport needed: everything P1 added runs on
  0.52.**

### The plugins with K3 + P1 (scratch clone of this branch)

Installed as `kit.yml` does: the five public at their tags from GitHub, sites 0.13.1 and sso
0.11.0 from the local private checkout at their tags, `db:generate --name plugin-<id>-<ver>`
after each. UI built first. `plugin check` exit 0, `ok: true`, 0 failures.

| Plugin | Warnings before (branch base) → after | What was added |
|---|---|---|
| example-feature | 2 → 0 | (P1; with the base's scripts the new tree shows 1 fat page, the false positive fixed above) |
| analytics 3.17.0 | 7 → 8 | `unsorted` |
| web-knowledge 3.17.0 | 3 → 4 | `unsorted` |
| inbox 3.16.0 | 3 → 4 | `unsorted` |
| connectors 3.16.0 | 5 → 6 | `unsorted` |
| guide 3.16.0 | 9 → 10 | `unsorted` |
| sites 0.13.1 | 49 → 50 | `unsorted` |
| sso 0.11.0 | 10 → 11 | `unsorted` |

Every other warning is identical before and after (the K2 shape counts of §8 hold). Typecheck
green. Each plugin's own api/ui/config tests: example-feature 11 files /
75 tests, analytics 16 / 135, web-knowledge 3 / 69, inbox 4 / 63, connectors 2 / 39, guide 7 / 64,
sites 73 / 1326, sso 11 / 252 — 2023 in all, every one green. Installs reported `Plugin analytics@3.17.0`, `web-knowledge@3.17.0`,
`inbox@3.16.0`, `connectors@3.16.0`, `guide@3.16.0`, `sites@0.13.1`, `sso@0.11.0`.

**The whole web suite with the two canaries only** (a second scratch clone, analytics 3.17.0 and
web-knowledge 3.17.0, UI built first): `pnpm test web` green — api 198 files / 2316 tests
(2 skipped), the rest 440 files / 6481 tests (9 skipped), the driver project under neon 3 / 20.

**A renamed copy.** A scratch clone of this branch renamed (`rename.mjs my-app --domain
example.com --force --skip-install`), installed, `plugin-api-doc.mjs` (up to date), `lint:fix`:
`pnpm plugin check` exit 0, 0 warnings, with no `docs/ledger/` and no kit-only tests; `pnpm gate`
green (web api 2225 tests, the rest 4333, driver 20, cli 282, evals 47; UI bundle discipline
holds).

### As built — kit fixes after P2

Eleven findings from preparing the published plugins, each a commit with its fixture tests on
`kit/s11-kit-fixes` (warnings only unless stated; exit codes unchanged).

1. **`test-sort` reads what a test requests** (`requestedPaths`, `plugin-sort.mjs`). Before, any
   quoted `/api/<id>` counted, so an engine test asserting `plugin.publicMounts[0][0]` was flagged
   and `` `/api/<id>${path}` `` was missed. Now a path counts when handed to a call that is not an
   assertion, a test title or a string or collection method: literal, constant, template (an
   origin first is skipped), `+`, `for … of`, object constant, `new URL` / `new Request`. A UI test
   is sorted by its imports alone (an engine component's test stubbing its hook's path is engine).
   Mutation table: 10 route-driving styles caught, 7 data uses left alone; with the request read
   removed, the 10 fail.
2. **`plugin export`: no silent `hashes`, and the anchor copy agrees.** `hashes` are refreshed
   only where the installed manifest has them; `--hashes` records, `--no-hashes` drops. The
   anchor in the exported tree is written from the same manifest (Biome-formatted, as `add`
   leaves it), so the repository's two copies no longer drift. `export example-feature
   --in-place` leaves its manifest byte-identical.
3. **`plugin upgrade` removes what a release no longer ships**: unchanged since install
   (compared with the installed release's bytes as `add` wrote them) → removed with its emptied
   directories; changed by the app → listed, left. Rehearsal: sso 0.11.0 → `prep/sso`: the plan
   listed 17, `--apply` removed 17, the tree equals a fresh install (151 files, 0 differing, 0 empty
   directories).
4. **`config-type.test.ts`** pins `OIDC_ROLE_MAP` to `IdpAppRole` and the kit's default set
   separately: with the two roles of ROLES.md §5 added, `pnpm typecheck` is clean (the old pin:
   1 error); the map typed `string`, or a fifth built-in role, fails it.
5. **Own routes by where the router lives** (`mountTable`): `mounts` / `publicMounts` literal
   tuples, the router name followed to its file, longest prefix first; `/api/<id>`,
   `/api/hooks/<id>` and unmounted `apiPrefixes` are scaffold by default.
6. **`entries.*` may be a list of files**; rule 3 accepts any, rule 6 checks each; a string stays
   valid. The checks never assume an entry's file name (`entry.ts` works as `public.ts` does).
7. **`role-name` by context** (`roleUses`, `plugin-shape.mjs`): a word counts where the other side
   of its comparison, another argument, the `.includes` receiver or its binding mentions `role`.
   `shapeExceptions [{ rule, file, reason }]` records a misread use; `check` shows the reason as a
   note and warns on an entry that excuses nothing. In the seven-plugin baseline only guide's two
   (audience labels) went.
8. **Isolation evidence follows helpers** (`isolationEvidenceFollowing`): a tenant-making helper
   in the file or in a test-support file it imports (two hops, the plugin's tests tree) counts per
   call.
9. **Not built — a question** (open question 9 below): test-support files and the sort.
10. **`deprecated-member` reads the kit client's options only** (`requestOptionKeys`):
    `successMessage` / `showSuccessToast` count in the options argument of `api.<method>` (`api`
    from the kit's UI entry, any local name), an object constant passed there, or an object typed
    `ApiRequestOptions`; a plugin's own contract field of that name does not.
11. **`fat-route` finds every handler** (`routeReasons`): a path written as a string, a template
    literal, a constant or any expression; `on(method, path, …)`; a chain on `createRouter()`.
    The kit's 46 route files: still the same 6 fat files and 4 fat handlers, 182 → 186 handlers
    (`oauth.ts`'s `on([...], path, …)`). A plugin whose routes use template-literal paths went
    from "0 of 0 handlers" on 7 files to 167 handlers read, 110 fat (was 90 read, 53 fat).

**The seven, before → after** (scratch clones of `kit/1.0-phase-a` and of this branch, installed
as `kit.yml` does from the local checkouts at their tags, `db:generate` after each): `plugin
check` exit 0, `ok: true`, 0 failures on both. Warnings: analytics 8 → 8, web-knowledge 4 → 4,
inbox 4 → 4, connectors 6 → 6, guide 10 → 8 (`shape:role-name` 2 → 0), sites 50 → 50, sso 11 → 11.
No warning is new. The sort rules (1, 5, 6) do not run on these releases: none declares the sort.

### As built — kit fixes, second batch

Eight defects found by preparing the published and commercial plugins (`prep/*`), one commit
each with fixture tests and a porting fragment, on `kit/s11-kit-fixes-2`; plus two found on the
way.

1. **A mount prefix may be a constant** (`constantResolver`, `plugin-sort.mjs`). `mountTable`
   read only a string literal as a mount's prefix, so `[[API_ROOT, router]]` gave no own route.
   Now a literal, template, `+`, or a `const` in the file or imported from a plugin file (through
   re-exports, two hops) resolves; anything else still answers "unresolved".
2. **`plugin upgrade` replaces what nobody edited** (`cmdUpgrade`). `add` formats what it copies
   and writes the anchor from `rocketflare-plugin.json`; upgrade diffed the releases' raw bytes, so
   an unedited install got `.rej` files (the anchor in 8 of 11 plugins). A changed file whose disk
   bytes are the installed release's (raw, or formatted like `add`) is now written whole from the
   target and formatted; the anchor is never patched, written from the target's manifest; the
   unversioned notes (`README.md`, `unreleased.md`) follow the target as `add` copies them.
3. **A moved branch is read where it is** (`ensureMirror`, `releaseRef`). The bare mirror fetched
   into `refs/remotes/origin/*`, leaving the branch heads as cloned; it now fetches onto the
   heads. A name both a tag and a branch at different commits is refused, naming
   `refs/tags/<x>` / `refs/heads/<x>`. `plugin upgrade <id> --rehearse <path|url>` reads the
   releases from another repository (a local checkout, a fork) in a mirror of its own; the record
   keeps its repo and the history notes the rehearsal. `plugin add <path>@<ref>` already reads the
   ref, not the working tree.
4. **`plugin export` writes both manifests as the same bytes** (`cmdExport`): Biome-formatted as
   the host formats `plugin.json`, so the root copy no longer differs from the anchor in layout.
5. **A test-support file takes the class of its tests** (`testSupportClasses`, `isTestSupport`):
   a file under `tests/` that is not a test and declares none is sorted by the tests reaching it
   (followed through other support files). Reached by a scaffold test, it is scaffold-side and
   held to the entries rule; reached by an engine test, engine-side; an engine test reaching one
   under `scaffold.tests` is a `test-sort` warning. Open question 9, option (a).
6. **`plugin check --source`** warns, once per plugin (`<id>:scaffold-hashes`), when
   `scaffold.hashes` no longer match the scaffold files (`(gone)`, `(new)`, changed), with the
   export command. Never in a plain check: in an app a differing scaffold file is the app's edit,
   which is what the hashes exist to find. Tests and docs under a scaffold glob stay hashed: the
   replant copies them into the app and needs each one's hash to tell an edit from the release.
   (The upgrade's rehearsal flag is `--rehearse`, not `--source`, for this reason.)
7. **The plugin matrix refuses a `--plugins-ref` with `/` or `:`** before cloning:
   `plugin add <repo>@<ref>` reads such a ref as part of the repository path, and the matrix
   installs with older kits' `plugin.mjs`, so the ref must be a plain name.
8. **The toml patcher wrote no cron the toml names in a comment** (`appendToArray`,
   `patch-toml.ts`). The kit's crons comment quotes the analytics plugin's `"15 * * * *"`, so
   `add` reported the cron written and never wrote it, in every copy with analytics: its
   fact-table refresh never ran. Found while measuring item 9.
9. **Kit-only tests indifferent to installed plugins** (`added-plugins.ts`: `ADDED_CRONS`,
   `withoutAddedCrons`). With the nine public `prep/*` plugins installed, six kit-only tests
   failed on what the plugins add, not on the kit: an agent key that is a plugin's bare id
   (`issue-reports`) read as the kit's (`contract-builders`, `contracts-composition`); the
   plugins' crons read as the kit's (`cron-rules` ×2); throwaway hosts inheriting an installed
   `connectors`' barrel lines, colliding with a fixture plugin of that name (`plugin-host-seams`
   ×2, and a third once item 8 wrote the crons). Two more failures were the clone's missing
   per-checkout test database, not plugin-related. After: every kit-only test passes with all nine installed; the CI
   canaries alone (analytics 3.17.0, web-knowledge 3.17.0) triggered none before, only because
   item 8 hid analytics' cron, and trigger none after.

**Upgrade rehearsal, previous release → `prep/<id>`** (scratch clones of `kit/1.0-phase-a` and
of this branch; each plugin installed at its tag, committed, upgraded with `--apply`, then compared
with a fresh `add` of the prepared branch; m365 over connectors 3.16.0):

| Plugin | Rejects before → after | Removed | Tree vs fresh install, after |
|---|---|---|---|
| analytics 3.17.0 | 1 (anchor) → 0 | 7 | 125 = 125 files, 0 differ |
| connectors 3.16.0 | 1 (anchor) → 0 | 3 | 67 = 67, 0 differ |
| freeagent 3.17.0 | 2 (anchor, a config test) → 0 | 2 | 64 = 64, 0 differ |
| guide 3.16.0 | 3 (anchor, shared index, a config test) → 0 | 3 | 62 = 62, 0 differ |
| inbox 3.16.0 | 1 (anchor) → 0 | 4 | 50 = 50, 0 differ |
| web-knowledge 3.17.0 | 1 (an api test) → 0 | 2 | 63 = 63, 0 differ |
| global-search 3.14.0 | 1 (anchor) → 0 | 3 | 57 = 57, 0 differ |
| issue-reports 3.14.0 | 1 (anchor) → 0 | 1 | 42 = 42, 0 differ |
| m365 3.14.0 | 0 → 0 | 0 | 31 = 31, 0 differ |
| sso 0.11.0 | 0 → 0 | 17 | 117 = 117, 0 differ |
| sites 0.13.1 | 0 → 0 | 50 | 459 = 459, 0 differ |

Before, every row also differed from a fresh install in `upgrades/unreleased.md` (and two in
`upgrades/README.md`); the "before" upgrades ran with `--no-fetch` over a hand-pointed mirror,
which `--rehearse` replaces.

**Sort warnings with the prepared branches** (`sortProblems` over each branch's code, base lib
→ this branch): all nine public plugins 0 → 0 (and 0 with `prep/all` installed together); the
commercial SSO plugin 0 → 0; the commercial sites plugin 0 → 1 — a `scaffold-imports-engine` on
a scaffold-only test-support fixtures file that imports the plugin's tables past its entries
(the server entry re-exports them). That is the hole open question 9 named, now seen; the fix is
the plugin's, one import through its entry.

**Export, three prepared branches** (analytics, inbox, guide: installed from `prep/<id>`,
exported to a copy of the plugin directory): exit 0; root and anchor byte-identical; the anchor
equal to the committed anchor; the root equal in value to the committed root, differing in layout
only (52–56 lines, short arrays collapsed as the anchor already had them).

**The seven released tags** (`plugin check`, base → this branch): exit 0, `ok: true`, 0 failures on both; warnings analytics 8 → 8, web-knowledge 4 → 4, inbox 4 → 4, connectors 6 → 6, guide 8 → 8, sites 48 → 48, sso 11 → 11, the same ids on both sides. No warning is new.

### Recipe for P2–P12

For each plugin, in its repository, on a branch from its latest tag:

1. **Two hosts.** A scratch clone of `kit/1.0-phase-a` (or 1.0) and a worktree at `0.52.0`, each
   with the plugin installed from the branch by path (`plugin add <path> --apply`) and
   `db:generate --name plugin-<id>-<ver>`. Run the plugin's tests on both and write the counts
   down: that is the baseline.
2. **Characterise before you move.** For every route you will thin, a test under
   `tests/api/routes/` pinning what the existing tests do not: every status and error code and
   message on the failure paths, the ORDER of the checks (bad id vs no role vs missing row vs not
   the owner vs invalid body), the response keys, empty bodies. It must pass on the old code.
3. **Thin the routes.** One service per handler, `xAs(ctx: RequestCtx, …)`, in `services/`,
   taking the raw path id. Order inside: guard, id shape (answer exactly what `ctx.uuid` answers,
   or call it), find, own row, write, nudge / emit. Keep each status in the route. A route that
   reads a body keeps its `validate()`; the validation 400 then comes before everything, as it
   did.
4. **Thin the pages** the shape check names: server calls and cache to `ui/hooks/`, reusable
   parts to `ui/components/`, helpers to `ui/lib/`.
5. **Doors.** `public.ts` re-exporting exactly what the routes and their tests import (services,
   tables, constants); `ui/public.ts` for the page's hooks; `api/mount.ts` re-exporting the
   routers; `ui/routes.ts` holding the lazy pages, nav and guard (only the UI-entry allowlist).
   Point `index.ts` / `ui/index.ts` at the mounts. A constant both halves need goes in
   `shared.ts`.
6. **Sort the manifest** as `example-feature/plugin.json`; then `pnpm plugin export <id> <dir>`
   (or `--in-place` when vendored). The export writes the same manifest, as the same
   Biome-formatted bytes, to `rocketflare-plugin.json` and to the anchor
   `apps/web/src/plugins/<id>/plugin.json`; commit both. Edit nothing under `scaffold` after
   the last export: `pnpm plugin check --source` names any file whose hash went stale. A release for 0.52 carries NO top-level `hashes` (0.52 publishes no plugin ledger): the
   export adds none to a manifest that has none, and `--no-hashes` drops ones an earlier export
   wrote. It keeps `uses` and `scaffold.hashes` (the plugin's own files, not the kit's).
7. **Split the tests.** An API test that REQUESTS one of the plugin's scaffold routes (hands the
   path to `request`, `app.request`, `fetch`, a helper, `new URL` — a path in an assertion is data)
   or imports a scaffold file goes under `tests/{api,ui}/routes/`; a UI test goes there when it
   imports (renders) a scaffold file, whatever its fetch stub names. A route under one of
   `apiPrefixes` whose router the engine's index mounts from an engine file is an engine route.
   The rest stays engine and writes its rows straight to the tables. Split by `describe`, never
   edit an assertion; keep the isolation case in the routes half (that is the template the kit
   points to); a tenant-making helper may live in a shared fixtures file. Such a file takes the
   class of the tests that reach it: used by a scaffold test, it imports the engine only through
   the entries; used by an engine test, it lives outside `scaffold.tests`.
8. **Check.** `plugin check` on both hosts: 0 `shape:` warnings but those whose fix names a
   1.0-only member (`platform`, a role-name fix needing `ctx.contracts`, `actorless`). Typecheck
   and the plugin's tests on both, counts ≥ the baseline, plus the characterisation file.
9. **Release** a minor; the 0.52 host is the proof no backport is needed. An app upgrading to it
   on this kit needs no manual `git rm`: `plugin upgrade` removes the files the release moved or
   deleted when they are unchanged since install (on 0.52 they are still left in place), and
   replaces, rather than patches, every file unchanged since install. Before the release,
   rehearse it in a scratch clone with the previous tag installed: `pnpm plugin upgrade <id>
   --rehearse <plugin checkout> --to <branch> --apply` must leave no `.rej` (a branch whose name
   has `/` is fine here; `plugin add <repo>@<ref>` and the matrix need a plain name).

Traps seen in P1: an api file's `describe` that drives a route AND a hook must be split by `it`;
the UI test of the nav guard is scaffold (it imports `ui/routes.ts`); a page loaded from
`ui/routes.ts` needs this branch's shape check (an older kit's reports it as a widget — a
warning only).

### Corrections to the design

- §3's field shape: `ui/nav.ts` is not a separate file — the nav, guard and lazy routes are one
  file, the UI mount `ui/routes.ts`; scaffold UI tests are `tests/ui/routes/**`, not
  `tests/ui/pages/**`; `api/**` rather than `api/routes/**`, because the public mount and the
  dev-only SSO routes are scaffold too.
- §5 P1: "7 guarded handlers" is right; "`sso.ts`'s role enum read from contracts (1.0 names
  allowed)" was unnecessary — a neutral `z.custom<IdpAppRole>` works on both kits, since the
  kit's `signIn` already validates. "3 tests to split" was 2 split + 2 moved + 1 written. Size S
  held for the code; the test split and the both-kits proof were most of the work.
- §5's proof list item 1 ("no test assertion edited except a moved file's imports") held; an
  engine half that used a route to create rows now inserts them, which changes setup, not an
  assertion.
- §2's crux holds for P1, with one qualification: the vendored example already carried four
  1.0-only names before this step, so "the same tree on both kits" is true of P1's changes, not
  of the vendored example as a whole.

---

## 9. App-owned plugin authors

**Are the docs enough?** For Phase A, yes. A copy's own plugin gets the same warnings from
`pnpm plugin check`, read from its source; `thin-rules`, `binding-reads` and `plugin-shape` ship.
Each warning names its fix. What is missing is the *why* in one place.

**What `rf-plugin` should say**, after its `check` step: "Warnings under `shape:` are the shape
the plugin needs before plugins move into packages. They never fail now. Fix routes and pages
first, because the move copies them into your app as scaffold. Leave a `role-name` or `platform`
warning whose fix names a context member your kit lacks until you upgrade." This belongs to
step 9's split of the skill text. That branch is merged, so a one-paragraph follow-up suffices
(open question 6).

---

## 10. Open questions

1. **Analytics' dashboards are seeded by the engine** (`onTenantCreated`). Are they engine or
   scaffold? **Recommend** scaffold content that the engine seeds through its own `extensions`
   registry, so the scaffold contributes and the engine never imports it. Blocks P3's manifest
   sort, not its thin routes.
2. **Manifest keys now or in Phase B?** **Recommend** adding `scaffold` / `entries` to the
   manifest schema now, with the §3 checks as warnings. Old kits ignore the keys (verified), so
   P1 can declare them and prove the rules. Blocks the manifest half of every slice. **Settled: built now (K3); 0.52.0 accepts the keys.**
3. **A neutral type for a plugin's own bindings?** **Recommend** a Phase B `PluginBindings<K>` that
   names a binding by capability (object store, key-value, image) rather than by Cloudflare type.
   Blocks nothing now.
4. **Inbox picks the tenant's owner by role name.** **Recommend** the matrix's `holdsIn` (1.0) in
   its major; on 0.52 there is no neutral equivalent, so it stays a warning. Blocks P6's last
   warning only.
5. **May a plugin offer a role?** **Recommend** no for 1.0: grants only, roles are app data.
   Blocks nothing.
6. **`rf-plugin`'s text (§9)**: **recommend** a follow-up commit after this step, against the
   merged guidance split. Blocks nothing.
7. **A 0.53 shim (§2)?** **Recommend** no. Blocks nothing, since Group N needs none.
8. **The plugin CI's second kit leg (§7)**: **recommend** yes, before P1. Blocks the proof of
   every slice being routine rather than manual.
9. **Test-support files and the sort.** A test-to-test import is exempt from rules 3 and 4, so
   a scaffold test can reach engine internals through a fixtures file with no warning. Two
   options: (a) sort a support file by what imports it — imported by a scaffold test, it is
   scaffold-side and held to the entries rule, and imported by both an engine and a scaffold test
   it must import the engine only through the entries; (b) keep support files unsorted, but follow
   a scaffold test's imports through them and count an engine file reached past the entries as
   that test's `scaffold-imports-engine`. Which is right depends on where a support file goes in
   Phase B (copied with the scaffold, or published by the engine package as test kit).
   **Settled: (a), built (kit fixes, second batch, item 5).** A support file reached by a scaffold
   test is copied with the scaffold, so it must reach the engine as any scaffold file does. Its
   first catch is in the commercial sites plugin's prepared branch (a fixtures file importing
   tables past the entry); that plugin's fix, not the kit's.
10. **Which ledger a plugin's `hashes` were taken against.** Export no longer adds `hashes`
    silently (§8, kit fixes 2), but a manifest that carries them still does not record the kit
    ledger they came from, so a changed hash only warns. **Recommend** recording it when the
    first kit that publishes a plugin ledger is released: a `hashesFrom` naming that release, and
    `plugin check` reading L3's records between it and the installing kit. Until then a plugin
    for 0.52 carries none. A stale `scaffold.hashes` (the plugin's own files) is a separate
    matter, now caught at the source by `plugin check --source` (second batch, item 6). Blocks
    nothing.
11. **`plugin export`'s formatting.** **Settled the other way (second batch, item 4):** both
    copies are written as the same Biome-formatted bytes, as `plugin add` leaves the anchor. The
    one-time cost falls on manifests an earlier export wrote raw: their short arrays collapse once
    (52–56 lines on each of three prepared branches, content equal); a re-export after that
    changes nothing. Blocks nothing.
12. **The kit's crons comment quotes a plugin's expression** (`"15 * * * *"`). The patcher is
    fixed (second batch, item 8), but every copy with analytics installed before it lacks that
    cron in both tomls, and nothing told it: the fragment says to run `pnpm provision
    declarations`. **Recommend** also a `plugin check` failure when an installed plugin's cron is
    missing from either toml (provisioning's deploy check already reads the parsed list). Blocks
    nothing in this step; it is the analytics plugin's data at stake.
13. **Upgrading from a tag to a branch named with `/`** works only through the upgrade (`--to`);
    `plugin add <repo>@prep/x` reads the ref as part of the path. **Recommend** leaving it: release
    refs are tags, and the matrix now refuses such a ref with the reason.

---

## 11. Slices of this step (kit side)

| Slice | What | State |
|---|---|---|
| K1 | Measure the twelve; baseline in one scratch clone; this document | Done |
| K2 | `thin-rules.mjs`, `binding-reads.mjs`, `plugin-shape.mjs`; `plugin check` shape warnings; fixture tests; porting fragment | Done |
| K3 | Manifest `scaffold` / `entries` keys and the §3 checks as warnings | Done (§8) |
| K4 | `plugin-ci.yml` `kit-refs` input (two kits) | After open question 8 |
| K5 | `rf-plugin` and plugin guidance text (§6 first row, §9) | After open question 6 |

---

## 12. Claims not verified

- The baseline on **0.52**: each plugin's tests were run on the 1.0 scratch clone only. Their
  release CI ran them on 0.52 (or earlier), which is not the same proof.
- That every Group-N change compiles on 0.52 was checked by name, against the 0.52 extract's
  exports, not by building a changed plugin.
- The test sort (t-eng / t-ex / mixed) is by import heuristics; a slice reclassifies what it
  moves.
- Which plugins' docs name kit-only scripts (§6) was not re-measured here.
- The plugin matrix's threshold logic was read, not run, with the new warnings.
- The commercial plugins' numbers come from the same scripts. Their internals are not described.
