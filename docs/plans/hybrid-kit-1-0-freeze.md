# Rocketflare 1.0.0: the freeze sheet (draft for the owner)

Written 2026-12-05 against `main` at `96c16167` (PR #328 merged). Stage 7 of
`hybrid-kit-1-0-finish.md` asks for it: what 1.0.0 freezes, the decisions to take before the tag,
the release mechanics, and what may wait. Nothing here is decided until the owner says so. Every
number was measured on that commit unless it says otherwise. Copies are named by letter; the
pilot is "the pilot".

The one rule behind every row in Part 1: **after 1.0.0 an app's tools read files that a newer or
older kit-tools wrote.** A format is safe to freeze when it carries a version number, its reader
refuses a higher one, and it accepts keys it does not know. The table says, for each, whether that
holds.

## 1. What freezes at 1.0.0

### 1.1 Files

| Format | Real example | Version field | Written by → read by | Unknown keys | A 1.x may |
|---|---|---|---|---|---|
| `.rocketflare.json` | [`.rocketflare.json`](../../.rocketflare.json) (the kit's: `app: null`); an app's is a fixture, `packages/kit-tools/tests/config/fixtures/upgrade-kit.ts` | `format: 1` (`KIT_MANIFEST_FORMAT`, `release-manifest.mjs:1122`; absent reads as 1) | rename, detach (`kit.commit`), `kit:upgrade` (`kit`, `history`, `format`), `kit:own` (`ownership`, `overrides`), `plugin` (`surfaces`), the replant (`replanted`) → verify, upgrade, own, guard, db-roles, bootstrap (`defaultPlugins`), plugin | kept: `planManifest` carries every key; `ownership.mjs:24` keeps unknown record fields; `replantedProblems` allows extra fields | add keys and optional fields. The upgrade treats `format`, `app`, `kit`, `ownership`, `overrides`, `defaultPlugins`, `history`, `localEdits`, `guard`, `surfaces`, `replanted` as the app's (`upgrade-plan.mjs:118`); any other key is the kit's and follows the release |
| ↳ `ownership` | the shape in `packages/kit-tools/src/upgrade/ownership.mjs:7-24` | the file's | `kit:own` → verify, test tiers, guard, upgrade | kept on rewrite | add a field; never a new `mode` without a format bump (a reader refuses an unknown mode) |
| ↳ `overrides` | `ownership.mjs:26-28` | the file's | by hand → verify | as above | the same |
| ↳ `replanted` | `packages/kit-tools/tests/config/replanted.test.ts` | the file's | the replant, once → `db:migrate`'s role phase | allowed | add a field |
| ↳ `defaultPlugins` | `[]` in the kit | the file's | by hand → bootstrap step `6/10` | n/a (`{ id, repo, ref?, subdir? }`) | add optional entry fields |
| ↳ `surfaces` | 13 in the kit's file | the file's | `plugin add`, rename → upgrade, plugin, examples | read by field | add fields |
| `.rocketflare.local.json` | none committed (git-ignored sidecar) | **none** | `plugin --local` → `repository/internal/manifest.mjs` (only `surfaces` merges) | ignored | low risk; see §1.3 |
| `.rocketflare.lock.json` | none committed (the kit has none); fixtures `tests/config/fixtures/upgrade-kit.ts:233`, `sealed-tree.ts` | `format: 1` (`FORMAT`, `release-manifest.mjs:60`) | rename, `kit:own`, `kit:upgrade`, `kit:verify --save`, `plugin add/upgrade/remove` → verify, upgrade, own | kept (`buildLock` `extra`, `release-manifest.mjs:937`) | add keys; raise `format` only when a key changes meaning |
| `packages/kit-tools/release.json` | [the kit's](../../packages/kit-tools/release.json) | `format: 1` | `pnpm kit:manifest` → verify, upgrade (`--verify-release` too) | accepted | add keys |
| a plugin's `release.json` | none shipped yet: fixture `tests/config/fixtures/plugin-package.ts:72` (`buildPluginRelease`) | `format: 1`, a `plugin` key in place of `kit` | `pnpm plugin export` → `plugin add/upgrade`, verify, own | accepted; a newer format refused (`plugin-package-attacks.test.ts:325`) | add keys. **First real use is Stage 8's sso 1.0.0**: it freezes before any plugin package has shipped |
| `plugin.json` (package plugins) | [`packages/plugin-example-feature/plugin.json`](../../packages/plugin-example-feature/plugin.json) | `format: 1` (`PLUGIN_MANIFEST_FORMAT`, `plugin-package.mjs:118`; absent is 1) | the plugin's author, `plugin export` (`uses`, `hashes`, `hashesFrom`) → `plugin add/upgrade/check` | accepted, except `claudeHooks`, `hostFiles`, `coreEdits`, which are refused (`plugin-package.mjs:406`) | add keys |
| `rocketflare-plugin.json` (tree plugins) | the published plugins' (`plugins/analytics/rocketflare-plugin.json` in the plugins repository) | **none** | authors → `plugin` | — | not frozen: tree-plugin support goes in the first minor after the last plugin major (finish plan, Stage 8.3) |
| `packages/kit-tools/api.json` | [the kit's](../../packages/kit-tools/api.json): 197 entries, 125 aliases, 3,959 members (789 of them re-export pointers), 431 reached kit-internal types, `removed: {}` | `format: 1`, `shapeVersion: 1` | `pnpm kit:ledger` → `plugin check/add/upgrade/list`, `kit:upgrade` | ignored at every level (`api-table.mjs:67`) | add keys and members |
| `patches/<package>.patch` + its record | none committed; fixture `tests/config/fixtures/upgrade-kit.ts:280` | none: it is `git diff` output (`unified-diff.mjs:1-12`) | `kit:own <pkg> patch --save` → upgrade, `kit:own release`. Record: `ownership.<pkg>` (`mode: patch`, `kind`, `reason`, `since`) and `lock.packages.<pkg>.patched` | n/a | nothing: a standard format. No binary hunks, no renames, no fuzz |
| `.upgrade/` layout | `packages/kit-tools/src/upgrade/release-tree.mjs:6-14`, marked "fixed in 1.0.0" | the folder names | upgrade, `plugin` (`.upgrade/plugins/`), the tree lock (`.upgrade/tree.lock`) | — | add folders; never move `kit.git/`, `<v>/tree/`, `<v>/state.json`: the first half of an upgrade is the app's old code and reads them |
| `report.json` / `report.md` | `upgrade-report.mjs:1-7`, "fixed in 1.0.0" | `format: 1` (`PLAN_FORMAT`, `upgrade-plan.mjs:104`) | the target's upgrader → the `rf-upgrade` skill | n/a (no code reader) | add fields, never rename one |
| `state.json` | `upgrade-run.mjs:645` | `format: 1` | `--apply` → a re-run | — | add fields |
| `--json` outputs | `kit:verify --json` (`REPORT_FORMAT`, `verify-lib.mjs:74`), `kit:own --json` (`PLAN_FORMAT`, `own-lib.mjs:86`), `gate --list --json` (`schema: 1`, `gate-lib.mjs:16`) | yes | the commands → agents, runners | — | add fields |
| `pnpm plugin … --json` | `addPlanJson`, `plugin-lib.mjs:2531`; `plugin upgrade`'s `plan.json` (`plugin.mjs:2348`) | **none** | `plugin` → the `rf-plugin` skill | — | see §1.3 |
| `ROUTE-CASES.md` keys | [`packages/kit-testkit/ROUTE-CASES.md`](../../packages/kit-testkit/ROUTE-CASES.md): 26 contracts, 134 written cases, plus the generated `:sign-in` / `:session-only` per route | none (generated; keys are the contract) | `route-cases.test.ts` → an app's `RouteHost.waive` | an unknown waiver key fails the suite (by design) | add cases. A renamed case keeps its old key for one release (`ROUTE_CASE_ALIASES`, empty today) |
| The public ledger | `docs/ledger/<package>.json` (kit-only: it never reaches an app; the tag's copy is the baseline) | `schemaVersion: 1`, `shapeVersion: 1` | `pnpm kit:ledger` → `release-check`, `kit:release`, the upgrade's "Export changes" (from the two release trees) | — | add rows; change or remove only by the rule in `docs/upgrades/unreleased/README.md` |
| Porting notes (`docs/upgrades/X.Y.Z.md` front matter) | `docs/upgrades/0.52.4.md`; the rules: `docs/upgrades/README.md` | none | `kit:release` → the 1.x upgrader reads `breaking`, `manual`, `migrations` and the "How to apply" / "Conflicts to expect" sections (`upgrade-plan.mjs:1565-1583`) | other keys ignored | add keys. Safe without a version: the TARGET release's upgrader reads every note, so the reader is never older than the note |
| Migrations (app rule) | [`apps/web/migrations/meta/_journal.json`](../../apps/web/migrations/meta/_journal.json) (drizzle-kit v7, 50 files, the last `0049_kit-ai-usage-unit-call.sql`) | drizzle's own | `db:generate` (after an upgrade: `drizzle-kit generate --name kit-<version>`) → `db:migrate` | — | one journal, the app's; the kit ships table definitions and SQL supplements (re-applied on every `db:migrate`, no tracking table), never migration files. A supplement is named by unit id; an app never edits an applied migration |

**Ledger counts today** (rows by tier, `docs/ledger/*.json`):

| Package | Rows | Public | Kit-internal |
|---|---|---|---|
| kit-contracts | 1,160 | 1,106 | 54 |
| kit-core | 1,271 | 673 | 598 |
| kit-ui | 602 | 578 | 24 |
| kit-testkit | 500 | 456 | 44 |
| kit-sdk | 435 | 435 | 0 |
| kit-ai | 626 | 291 | 335 |
| kit-agents | 333 | 141 | 192 |
| kit-tools | 705 | 127 | 578 |
| kit-cli | 110 | 110 | 0 |
| kit-evals | 98 | 98 | 0 |
| kit-mcp | 64 | 34 | 30 |
| kit-platform-cloudflare | 77 | 21 | 56 |
| **Kit total** | **5,981** | **4,070** | **1,911** |
| `plugin-entries.json` | 3,358 rows over 144 entries | — | — |

The plugin surface (`docs/plugin-surface.json`, names only) is **920 members** over 11 entries;
the plan's last figure was 916 (§22, line 2653). `docs/KIT-API.md:39-45` still prints the
narrowed counts of an earlier tree (contracts 1102, core 648, AI 228, agents 139): refresh that
table from the ledger before the tag, or say which release it describes.

### 1.2 Commands, flags and exit codes

The bins live in `packages/kit-tools/bin/` (sealed); the root `package.json` script names are
scaffold, but the kit's skills and guidance call them, so the names freeze too.

| Command | Flags | Exit codes |
|---|---|---|
| `pnpm kit:verify` (`verify.mjs`) | `--json`, `--save`, `--walk`, `--root <dir>` | 0 clean · 1 differences · 2 cannot verify **or** usage (one code for both) |
| `pnpm kit:upgrade` (`upgrade.mjs`) | `--to X.Y.Z`/`--to=`, `--apply`, `--no-gate`, `--no-fetch`; `--verify-release <dir>` | 0 planned, applied or already there · 1 refused or failed · 2 usage |
| `pnpm kit:own` (`own.mjs`) | `<pkg>/<file> copy-out [--to]`, `<pkg> patch --reason [--kind fix\|change]`, `patch --save`, `eject --reason`, `--all eject`, `<piece> release [--discard]`, `--apply`, `--json` | 0 planned, applied or nothing to do · 1 refused · 2 usage |
| `pnpm plugin` (`plugin.mjs`) | `add`, `upgrade`, `remove`, `list [--available]`, `check`, `export [--in-place\|--hashes\|--no-hashes]`, `convert`; `--apply`, `--json`, `--accept-changed=<entry>#<name>` | 0 ok · 1 error · 2 usage · 3 unreachable, no mirror · 4 applied with rejects · 5 no manifest at the source · 6 requirement unmet · 7 target exists · 8 applied but fails `plugin check` (`plugin.mjs:541`) |
| `pnpm gate` (`gate.mjs`) | `[step…]`, `--skip`, `--keep-going`, `--changed[=<ref>]`, `--list [--json]`; steps `verify, lint, typecheck, test, build` | 0 pass · 1 a step failed · 2 usage |
| `node scripts/replant.mjs` | check, inventory, plant, status, refresh, carry, rewrite, guidance, tests, next, done, finish | 0 ok · 1 refused or failed · 2 usage. **Kit-only**: it runs from a workbench at the tag, so it is versioned with the kit, not frozen for apps |

**The hand-over** (`upgrade-run.mjs:17-25`): the app's own upgrader fetches and verifies the
target, then runs `node .upgrade/<v>/tree/packages/kit-tools/bin/upgrade.mjs <argv> --no-fetch`
with `KIT_UPGRADE_ROOT=<app root>` (`UPGRADE_ROOT_ENV`, `upgrade-lib.mjs:102`), copying a patched
kit-tools to `.upgrade/<v>/handover/` first. Frozen: the bin path, the variable's name, and that
every later upgrader accepts every flag 1.0.0 can pass on (`--to`, `--apply`, `--no-gate`,
`--no-fetch`). The 0.x side of it is frozen too: every 1.x tag must keep `scripts/upgrade.mjs`,
the refuser a 0.x upgrader hands over to (`docs/CONCEPTS.md` §13, line 3246).

### 1.3 Freeze risks found

1. **`kit:upgrade` refuses a flag it does not know before the hand-over**
   (`upgrade-run.mjs:116`). The first half of every upgrade is the app's own 1.0.0 code, so a
   flag added in 1.0.1 (the in-flight `--repo`) can never be used for an app's first upgrade off
   1.0.0. *Add before tagging:* pass unknown `--flags` through to the target's upgrader, which
   refuses them if it does not know them either; and land `--repo` itself in 1.0.0.
2. **`pnpm plugin … --json` has no version field** (`addPlanJson`; `plugin upgrade`'s
   `plan.json`), and the `rf-plugin` skill reads it. *Add before tagging:* `format: 1` on both
   (additive, one line each).
3. **`pnpm plugin`, bootstrap and rename do not check `.rocketflare.json`'s `format`**; only
   verify, upgrade, own, the guard and db-roles call `kitManifestProblem`. Low risk, since an
   upgrade swaps kit-tools and the file together; *add* the check to `plugin`'s and bootstrap's
   reader so a hand-copied newer file is refused rather than rewritten.
4. **`.rocketflare.local.json` has no `format`.** Low: it is git-ignored, local and merged for
   `surfaces` only. Optional.
5. **No golden example of the frozen files is committed.** The lock, a patch, a plugin
   `release.json` and `report.json` exist only as fixtures built by code, so a change to the
   writer changes the fixture with it and no test notices. *Add before tagging:* one committed
   golden file per format, read by today's reader in a test (a later reader must still read
   1.0.0's bytes).
6. **`kit:verify` exits 2 for both "cannot verify" and a usage error.** A runner cannot tell
   them apart. Leave it (documented in the bin) or split usage to 3 now; after the tag it is
   frozen.

None of the formats rejects unknown keys, except where intended: an unknown ownership `mode`,
the three retired `plugin.json` keys, and an unknown route-case waiver key.

## 2. Decisions to settle before the tag

| # | Decision | Recommendation | Evidence |
|---|---|---|---|
| D1 | `actor` (on `ToolCtx`, `AgentCtx`, `PluginContext`) and `AgentToolContext`'s `contracts`, `platform`, `units` become required | **Carry to 1.1**, declared per member (`breaking`, `member`), which the deprecation rule allows once 1.0.0's ledger carries the `@deprecated` tags. Before the tag, change the six "becomes required at 1.0" texts to "in a 1.x minor" | Making the six fields required (`kit-sdk/src/ai.ts:154,161,168,253,376`, `types.ts:100`) and typechecking the workspace: **35 distinct sites fail**, 19 in kit source (kit-sdk 14: `jobs.ts`, `email.ts`, `http.ts`, `emit.ts`, `identity.ts`, `workflow.ts`, `ai.ts`; kit-testkit 5) and 16 in kit tests; **0** in `apps/web/src`, `apps/cli` or the example plugin. The cause runs below kit-sdk: kit-core's `AuthContext.actor` (`http/types.ts:53`) and the job consumer's (`jobs/internal/consumer.ts:92`) are optional, and a job whose envelope has no stamp has no actor today, so it needs its unit's system actor first. Published plugins hand-build these contexts in their tests, and their majors come after 1.0 (Stage 8). Texts to change: `docs/KIT-API.md:102`, `docs/CONCEPTS.md:1040,3619,4947`, `apps/web/src/plugins/KIT.md:125`, and the kit-sdk doc comments |
| D2 | The 7 deprecated ledger rows | **Carry all 7 to the first minor after the last plugin major**, with the 82 stubs and the 24 deprecated `@/plugins/api` adapter rows (Stage 8.3). Remove none at 1.0 | Rows: `kit-contracts/./org/tenants#roleLabel` → `roleLabelIn`; `kit-core/./activity/activity#recordActivity` → `recordActivityAs`; `kit-core/./http/middleware/body-limit#MAX_PLUGIN_UPLOAD_LIMIT_BYTES` (no replacement); `kit-core/./http/middleware/internal/permissions#isAdminLevel` (kit-internal) → `seesAllRows`; `kit-sdk/./auth#isAdminLevel`; `kit-sdk/./events#recordActivity`; `kit-testkit/./integration#dispatchScheduled` → `runCron`. Published plugins still call three of them: `recordActivity` (plugins repo 21 files, commercial 9), `dispatchScheduled` (13 + 6), `isAdminLevel` (3 + 4). Only `roleLabel` and `MAX_PLUGIN_UPLOAD_LIMIT_BYTES` have no published caller, and the kit's own scaffold still calls `roleLabel` (`apps/web/src/ui/pages/home/HomeTeam.tsx:9,31`): **fix that page before the tag** whatever is decided |
| D3 | The start-up ceiling (197 500) and the bundle ceilings | **Start-up: 196 000. Home: 26 500.** Both are scaffold values (`apps/web/vite.config.ts:101,106`), so they are the kit's defaults for a new app, not a frozen API | `pnpm web build:ui` today: start-up 5 files, **192 209** gzip bytes of app and kit JavaScript (plugins now leave the count, so the "seven plugins measured 196 825" reason for 197 500 no longer applies); Home beyond start-up **25 769** against a ceiling of 25 800, 31 bytes of room, so any change to Home fails the build. 196 000 leaves 2 %, 26 500 leaves 3 %. The Worker bundle has no size ceiling of its own (only `bundle.mjs`'s 200 MiB archive limit) |
| D4 | The release carries the first API table as the baseline | **Yes, as built**: `kit:release` sees no ledger at 0.52.4, prints "1.0.0's ledger is the baseline", and writes no `exports` table into the note (`scripts/release.mjs:823`). `api.json` ships with `removed: {}`. Refresh `docs/KIT-API.md`'s counts table first (§1.1) | `release.mjs:47-52, 823-825`; `docs/KIT-API.md:85` |
| Q3 | Does copy-out make sense for server exports? | **Settled (B2): allowed** for any public module; a module whose identity matters (`instanceof`, a registry) is refused and pointed at patch (`own-lib.mjs:187,917`). Record the answer in plan §21 | `hybrid-kit-1-0-phase-b2.md:456,747` |
| Q4 | What does a package's composition smoke hold? | **Settled (B2): the conformance set is the smoke** (51 files, 1,264 tests, 26 s summed then); no new smoke. Record it | `hybrid-kit-1-0-phase-b2.md:748` |
| Q6 | Offer a refresh for an untouched copied-out file? | **Settled (B2): report only**, never a silent refresh (`plan.copyOuts`, `upgrade-plan.mjs:883`). Record it | `hybrid-kit-1-0-phase-b2.md:452,749` |
| Q8 | How do unseen apps report what they patch or copy out? | **1.1** (B2 put it there). Nothing in 1.0 depends on it | `hybrid-kit-1-0-phase-b2.md:750` |
| Q9 | How is "copy, don't import" restated publicly? | **At the tag, in words only**: the README already says it ("Getting started", lines 30-34: sealed packages, scaffold, "cut loose is not cut off"). Carry the same wording into the 1.0.0 note and the website PR (§3) | `README.md:30-34` |

## 3. Release mechanics

In order. Kit-only steps are the maintainer's; the tag is the owner's.

1. **The fragments.** 181 fragments in `docs/upgrades/unreleased/` today, `unreleased.md` empty.
   27 are `breaking: true`, 47 `manual: true`, 13 carry `exports`, and one sets `replant: true`
   (`release-1-0-replant.md`; `REPLANT_RELEASE = '1.0.0'`, `upgrade-lib.mjs:150`).
   `kit:release` folds them mechanically; then rewrite the note's "What changed" by hand, before
   the release commit, as a guide by area (below). "How to apply" is one line: a 0.x app
   replants (`docs/REPLANT.md`); `kit:upgrade` refuses to cross 1.0.0.
2. `pnpm kit:release 1.0.0`: it refuses an untracked file under `packages/kit-*`, a case-only
   rename, a stale ledger or manifest, and a CI plugin (`.github/ci-plugins.json`: analytics and
   web-knowledge at 3.18.0) whose `minKit` or ref is not ready; it dispatches the plugin matrix and
   warns on a failure. It stamps the root `package.json`, `.rocketflare.json` `kit.version`,
   every sealed package's `package.json` (each is 0.52.3 today) and the example's `plugin.json`.
3. `node packages/kit-tools/bin/upgrade.mjs --verify-release .` between the release commit and
   the tag.
4. **`scripts/install.sh`** (kit-only; the site serves a byte copy at
   `rocketflare-www/public/install.sh`):
   - `:27` clones `main` with `--depth 1`. Clone the newest release tag instead
     (`--branch <tag>`, the tag found with `git ls-remote --tags`). Until the tag, `main` is the
     1.0 tree labelled 0.52.4 (`.rocketflare.json`, `release.json`), so an app born from it today
     is refused by its own upgrader ("an app below 1.0.0 replants", `upgrade-run.mjs:189`).
   - `:32-34` the `scripts/` fallback for a 0.x clone: dead once the script clones a 1.x tag;
     delete it.
   - The site's copy is **already broken**: it still runs `bash scripts/detach.sh` and
     `bash scripts/bootstrap.sh`, which `main` no longer has. Redeploy the site's copy now, not at
     the tag.
5. **The website** (`rocketflare-www`; not edited here). Pages that name 0.x paths or the 0.x
   upgrade: `public/install.sh`; `src/data/get-started.ts` (`DETACH_CMD`, `BOOTSTRAP_CMD`, the
   sources comment); `src/pages/llms.txt.ts:49-50`; `src/pages/concepts/agent-first.astro:179-183`
   (`scripts/bootstrap.sh`, `scripts/rename.mjs`, `/rf-upgrade` "rewrites its changes into your
   names"); the source lists in `concepts/deployment.astro`, `database.astro`, `domains.astro`,
   `plugins.astro`; `src/pages/changelog.astro` and `src/data/releases.ts` (the 1.0.0 entry, and
   the "nothing to merge" story); `compare/build-your-own.astro:105`. New: a "1.0: sealed
   packages and scaffold" explanation (Q9) and a replant page for 0.x apps.
6. **The 0.x maintenance line.** `0.52` exists on the remote at tag 0.52.4. The policy (open
   question 7) is not yet written down with a date: `docs/CONCEPTS.md:3253` says only "Fixes for
   0.x apps ship on a 0.x maintenance line", and `.claude/rules/kit-maintainer.md:142-144` says
   the branch is cut from 0.52.2. Proposed line for CONCEPTS §13: "0.52 takes security fixes only,
   until <date>; a 0.x app crosses to 1.x by replanting."
7. **[owner]** `git tag -m "Release 1.0.0" 1.0.0 && git push origin main 1.0.0`. A release tag
   never moves: every app's upgrade refuses a moved tag (`movedTag`, `upgrade-run.mjs:266`).

**The 1.0.0 note's "What changed", by area** (the fragments group under these; the counts are of
fragments naming the area):

1. **What 1.0 is**: sealed packages and scaffold; the four words (example, scaffold, surface,
   public API); a 0.x app replants (`decision-1-0-words`, `kit-packages-moved`,
   `release-1-0-replant`, `leaving-the-kit`).
2. **Owning kit code**: `kit:verify`, the lock, `kit:own` copy-out / patch / eject / release,
   the guard's sealed tier, package tests in the app's gate (`kit-own`, `copy-gate-tiers`,
   `tests-in-their-packages`, `package-tests-*`).
3. **Upgrading from 1.0**: the 1.x upgrader, never merges; the hand-over; the report; files that
   run code (`kit-upgrade-1x`, `upgrade-*`).
4. **The public API**: the narrowed names, the ledger, the deprecation rule, the deprecated
   names and their replacements (`narrow-*`, `*-retyped`, `deprecation-rule`, `actor-sdk`).
5. **Server seams** (api, 86): the platform interface and its adapters, units and hooks, one
   host, thin routes, actors on every context, `startAgentRun`, telemetry, model-call options,
   `ctx.ai.structured`, the email-domain fence (`platform-*`, `units-*`, `thin-*`,
   `record-actors`, `job-actor`, `route-start-agent-run`, `app-telemetry-seam`,
   `model-call-options`, `unit-ai-structured`, `email-domain-admission`).
6. **Roles as app data**: the matrix, conditions, added roles, the roles conformance suite
   (`roles-*`, `extensible-roles`).
7. **UI** (36): the UI assembly, thin pages, the start-up set, the sign-in frame slot, nav
   badges and menu links (`ui-*`, `thin-pages`, `auth-frame-slot`, `nav-badges-rows-user-menu`).
8. **Plugins** (19): plugin packages, the API table and `hashes`, `plugin convert`, the checks
   (`plugin-*`, `example-feature-package`).
9. **Tests and the gate** (40): the test kit, conformance suites and waivers, gate tiers
   (`testkit-tooling`, `route-conformance-waivers`, `platform-conformance-*`).
10. **Database and tooling** (db 9, config 43): SQL supplements, the fixed role and the
    replanted rename, the tools as a package (`migrator-sql-supplements`,
    `replanted-role-rename`, `tools-testkit-evals-moved`).
11. **Fixes**: the field fixes listed one line each (modals, search, sessions, Neon, Resend…).

## 4. Open items: what blocks the tag

| Item | Blocks? | Why |
|---|---|---|
| Upgrader fixes (in flight, `kit/upgrader-1x-fixes`): `kit:upgrade`'s commit compare and `--repo` | **Must** | They run in the first half of an upgrade, before the hand-over: that half is the app's own 1.0.0 code for its first upgrade, and no later release can fix it there (risk 1, §1.3) |
| Upgrader fixes: K-R3, `kit:release` refuses a patch release that adds or deprecates an export | Not the tag; **before 1.0.1** | Kit-repository release tooling; 1.0.1 is the first release held to the ledger |
| Upgrader fixes: report noise | No | The target release's upgrader writes the report, so a later release fixes it for every app |
| Freeze risks 1, 2 and 5 (§1.3) | **Must** | Each is a format or a flag the tag freezes |
| Freeze risks 3, 4 and 6 | No | Additive later, or a documented quirk |
| A rehearsal of a real network upgrade: tag 1.0.0 and a 1.0.1 on a private scratch repository, make an app from the first, `kit:upgrade` to the second over https | **Must** | Never exercised (§22 "Not exercised anywhere": a real network fetch of a kit release). The fetch, the tag check and the base verification are frozen into every 1.0.0 app |
| `HomeTeam.tsx` calls the deprecated `roleLabel` (D2) | **Must** | The kit's own scaffold would ship calling a deprecated name |
| 0.x maintenance policy line and `kit-maintainer.md`'s "0.52.2" (§3.6) | **Must** | Stage 2 asked for it; the guidance is wrong today |
| The six "required at 1.0" texts, if D1 is carried (D1) | **Must** | Otherwise 1.0.0 ships a promise it broke |
| `docs/KIT-API.md` counts table (§1.1) | **Must** | It says "in this release" |
| The site's `install.sh` (§3.4) | **Now**, before the tag | The one-line install is broken on `main` today |
| Local CI matrix, `pnpm ci:local` (in flight, `kit/gate-matrix`) | No | A maintainer convenience; CI does not depend on it |
| Stage 6's 1.1 list: `validate()` naming failing fields, image content blocks, worker secrets declared by an app or a domain, extending a kit skill from the app, B4 Part 9.3's 1.1 list | No | Each is additive (a new seam or an optional field), so a minor can carry it under the rule |
| Open PRs #293 (`onTenantDeleting`) and #294 (`TENANT_CREATION`), both on the 0.x layout | No | Additive (a new optional hook, a new optional var); rebase onto 1.0 for 1.1 |
| A session open across a replant keeps old hook paths (Stage 6 note) | No | Wording in `finish` and the report; ship in 1.0.x |
| Neon checks never verified (owner role renaming a role, branch inheritance) | No | A replant concern for the copies, not the tag; recorded in Stage 5 |
| Plan text: §22 "Where the work is" still says `main` is the 0.52 line | No | Kit-only plan; update when this sheet is accepted |

## 5. Owner decisions needed

1. **D1**: carry "`actor` and the three `AgentToolContext` fields become required" to 1.1, and
   reword the six "at 1.0" texts before the tag? *Recommended: yes.*
2. **D2**: keep all 7 deprecated rows through 1.0, removing them with the stubs and adapters in
   the first minor after the last plugin major? *Recommended: yes* (and fix `HomeTeam.tsx`'s
   `roleLabel` now).
3. **D3**: set the start-up ceiling to 196 000 and Home's to 26 500? *Recommended: yes.*
4. **D4**: 1.0.0's ledger and `api.json` as the baseline, with no exports table in its note?
   *Recommended: yes.*
5. Record open questions 3, 4 and 6 as settled by B2, and 8 as 1.1? *Recommended: yes.*
6. Q9: restate "copy, don't import" with README's wording in the 1.0.0 note and the website PR,
   at the tag? *Recommended: yes.*
7. Fix freeze risks 1, 2 and 5 (unknown upgrade flags passed on, `format` on `plugin --json`,
   golden format files) before the tag? *Recommended: yes.*
8. Rehearse a real network upgrade on a private scratch repository before the tag?
   *Recommended: yes.*
9. `install.sh` clones the newest release tag rather than `main`, and the site's copy is
   redeployed now? *Recommended: yes.*
10. 0.x maintenance: "0.52 takes security fixes only until <date>". *Recommended: yes; the owner
    names the date.*
11. `kit:verify` keeps exit 2 for both "cannot verify" and usage? *Recommended: yes* (changing it
    now costs a guidance edit for no app that needs it).
