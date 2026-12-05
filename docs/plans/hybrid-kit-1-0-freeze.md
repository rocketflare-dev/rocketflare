# Rocketflare 1.0.0: the freeze sheet

Written 2026-12-05 against `main` at `96c16167` (PR #328 merged). Stage 7 of
`hybrid-kit-1-0-finish.md` asks for it: what 1.0.0 freezes, the decisions to take before the tag,
the release mechanics, and what may wait. **The owner decided it on 2026-12-05** (Part 5 lists each
decision, who took it and what was done; the tidy landed on `kit/f-freeze-tidy`). Every number was
measured on that commit unless it says otherwise. Copies are named by letter; the
pilot is "the pilot".

The one rule behind every row in Part 1: **after 1.0.0 an app's tools read files that a newer or
older kit-tools wrote.** A format is safe to freeze when it carries a version number, its reader
refuses a higher one, and it accepts keys it does not know. The table says, for each, whether that
holds.

## 1. What freezes at 1.0.0

### 1.1 Files

| Format | Real example | Version field | Written by → read by | Unknown keys | A 1.x may |
|---|---|---|---|---|---|
| `.rocketflare.json` | [`.rocketflare.json`](../../.rocketflare.json) (the kit's: `app: null`); an app's is a fixture, `packages/kit-tools/tests/config/fixtures/upgrade-kit.ts` | `format: 1` (`KIT_MANIFEST_FORMAT`, `release-manifest.mjs:1122`; absent reads as 1) | rename, detach (`kit.commit`), `kit:upgrade` (`kit`, `history`, `format`), `kit:own` (`ownership`, `overrides`), `plugin` (`surfaces`), the replant (`replanted`) → verify, upgrade, own, guard, db-roles, bootstrap (`defaultPlugins`, `secrets`), plugin; the app (`secrets`, `allowedSecretNames`) → provision, bootstrap, preflight, plugin | kept: `planManifest` carries every key; `ownership.mjs:24` keeps unknown record fields; `replantedProblems` allows extra fields | add keys and optional fields. The upgrade treats `format`, `app`, `kit`, `ownership`, `overrides`, `defaultPlugins`, `secrets`, `allowedSecretNames`, `history`, `kitOnlyScripts`, `localEdits`, `guard`, `surfaces`, `replanted` as the app's (`upgrade-plan.mjs:118`); any other key is the kit's and follows the release |
| ↳ `ownership` | the shape in `packages/kit-tools/src/upgrade/ownership.mjs:7-24` | the file's | `kit:own` → verify, test tiers, guard, upgrade | kept on rewrite | add a field; never a new `mode` without a format bump (a reader refuses an unknown mode) |
| ↳ `overrides` | `ownership.mjs:26-28` | the file's | by hand → verify | as above | the same |
| ↳ `replanted` | `packages/kit-tools/tests/config/replanted.test.ts` | the file's | the replant, once → `db:migrate`'s role phase | allowed | add a field |
| ↳ `defaultPlugins` | `[]` in the kit | the file's | by hand → bootstrap step `6/10` | n/a (`{ id, repo, ref?, subdir? }`) | add optional entry fields |
| ↳ `surfaces` | 13 in the kit's file | the file's | `plugin add`, rename → upgrade, plugin, examples | read by field | add fields |
| `.rocketflare.local.json` | none committed (git-ignored sidecar) | `format: 1` (`SIDECAR_FORMAT`, `repository/internal/manifest.mjs`; absent reads as 1; a newer one refused) | `plugin --local` → `repository/internal/manifest.mjs` (only `surfaces` merges) | ignored | add keys (risk 4, done) |
| `.rocketflare.lock.json` | none committed (the kit has none); fixtures `tests/config/fixtures/upgrade-kit.ts:233`, `sealed-tree.ts` | `format: 1` (`FORMAT`, `release-manifest.mjs:60`) | rename, `kit:own`, `kit:upgrade`, `kit:verify --save`, `plugin add/upgrade/remove` → verify, upgrade, own | kept (`buildLock` `extra`, `release-manifest.mjs:937`) | add keys; raise `format` only when a key changes meaning |
| `packages/kit-tools/release.json` | [the kit's](../../packages/kit-tools/release.json) | `format: 1` | `pnpm kit:manifest` → verify, upgrade (`--verify-release` too) | accepted | add keys |
| a plugin's `release.json` | none shipped yet: fixture `tests/config/fixtures/plugin-package.ts:72` (`buildPluginRelease`) | `format: 1`, a `plugin` key in place of `kit` | `pnpm plugin export` → `plugin add/upgrade`, verify, own | accepted; a newer format refused (`plugin-package-attacks.test.ts:325`) | add keys. **First real use is Stage 8's sso 1.0.0**: it freezes before any plugin package has shipped |
| `plugin.json` (package plugins) | [`packages/plugin-example-feature/plugin.json`](../../packages/plugin-example-feature/plugin.json) | `format: 1` (`PLUGIN_MANIFEST_FORMAT`, `plugin-package.mjs:118`; absent is 1) | the plugin's author, `plugin export` (`uses`, `hashes`, `hashesFrom`) → `plugin add/upgrade/check` | accepted, except `claudeHooks`, `hostFiles`, `coreEdits`, which are refused (`plugin-package.mjs:406`) | add keys |
| `rocketflare-plugin.json` (tree plugins) | the published plugins' (`plugins/analytics/rocketflare-plugin.json` in the plugins repository) | **none** | authors → `plugin` | — | not frozen: tree-plugin support goes in the first minor after the last plugin major (finish plan, Stage 8.3) |
| `packages/kit-tools/api.json` | [the kit's](../../packages/kit-tools/api.json): 197 entries, 125 aliases, 3,959 members (789 of them re-export pointers), 431 reached kit-internal types, `removed: {}` | `format: 1`, `shapeVersion: 1` | `pnpm kit:ledger` → `plugin check/add/upgrade/list`, `kit:upgrade` | ignored at every level (`api-table.mjs:67`) | add keys and members |
| `patches/<package>.patch` + its record | none committed; fixture `tests/config/fixtures/upgrade-kit.ts:280` | none: it is `git diff` output (`unified-diff.mjs:1-12`) | `kit:own <pkg> patch --save` → upgrade, `kit:own release`. Record: `ownership.<pkg>` (`mode: patch`, `kind`, `reason`, `since`) and `lock.packages.<pkg>.patched` | n/a | nothing: a standard format. No binary hunks, no renames, no fuzz |
| `.upgrade/` layout | `packages/kit-tools/src/upgrade/release-tree.mjs:6-14`, marked "fixed in 1.0.0" | the folder names | upgrade, `plugin` (`.upgrade/plugins/`), the tree lock (`.upgrade/tree.lock`) | — | add folders; never move `kit.git/`, `<v>/tree/`, `<v>/state.json`: the first half of an upgrade is the app's old code and reads them |
| `report.json` / `report.md` | `upgrade-report.mjs:1-7`, "fixed in 1.0.0"; since then `fromCommit` (the commit the app is on, so a release cut again is named) and `source` (`{ repo, override }`: the repository read, and whether `--repo` chose it) | `format: 1` (`PLAN_FORMAT`, `upgrade-plan.mjs:104`) | the target's upgrader → the `rf-upgrade` skill | n/a (no code reader) | add fields, never rename one |
| `state.json` | `upgrade-run.mjs:645` | `format: 1` | `--apply` → a re-run | — | add fields |
| `--json` outputs | `kit:verify --json` (`REPORT_FORMAT`, `verify-lib.mjs:74`), `kit:own --json` (`PLAN_FORMAT`, `own-lib.mjs:86`), `gate --list --json` (`schema: 1`, `gate-lib.mjs:16`) | yes | the commands → agents, runners | — | add fields |
| `pnpm plugin … --json` | `addPlanJson`, `catalogueJson` (`plugin-lib.mjs`); `plugin upgrade`'s `plan.json`, the `remove` and `check` documents (`plugin.mjs`) | `format: 1` (`PLUGIN_JSON_OUTPUT_FORMAT`, the first key; risk 2, done) | `plugin` → the `rf-plugin` skill, which stops on a number it does not know | — | add fields |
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
the plan's last figure was 916 (§22, line 2653). `docs/KIT-API.md`'s counts table described an
earlier tree; it now says so (before and just after the narrowing, on the layout before the
packages) and points at the ledger for the release's counts, which are never stale (done,
2026-12-05; CONCEPTS §21's line likewise).

**Golden examples** (risk 5, done): `packages/kit-tools/tests/config/fixtures/golden/` holds one
example of each file today's writers produce: `rocketflare.lock.json`, `kit-alpha.patch`,
`ownership-patch.json`, `plugin-release.json`, `report.json` and `rocketflare.json`.
`golden-formats.test.ts` builds each with the real writer (`kit:own` patch and `--save`,
`installPlugin`, a real `kit:upgrade` plan, the kit's own `.rocketflare.json` stamped as the rename
stamps it) and compares shapes (every key and each value's type; keys that are data, such as
package ids, compared as records), and reads each example back with today's reader. A writer that
renames, drops, retypes or adds a field fails it; `GOLDEN_WRITE=1` rewrites the examples when a
change is deliberate. Limit: `report.json`'s lists are empty in the fixture upgrade, so their
element shapes are not pinned. Re-recorded once, on purpose, for additive fields: `report.json`'s
`fromCommit` and `source`, and `.rocketflare.json`'s `secrets` and `allowedSecretNames` (each with
its `$` note); the `rocketflare.json` example carries the kit's example surfaces under neutral
names (`sample-<n>`), since a kit package's test names no example.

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

Each is marked with what was done (owner, 2026-12-05).

1. **`kit:upgrade` refuses a flag it does not know before the hand-over**
   (`upgrade-run.mjs:116`). The first half of every upgrade is the app's own 1.0.0 code, so a
   flag added in 1.0.1 (the in-flight `--repo`) can never be used for an app's first upgrade off
   1.0.0. *Add before tagging:* pass unknown `--flags` through to the target's upgrader, which
   refuses them if it does not know them either; and land `--repo` itself in 1.0.0.
   **Decided: fix before the tag.** Built by the upgrader-fixes branch (`kit/upgrader-1x-fixes`),
   with `--repo`; not touched here.
2. **`pnpm plugin … --json` has no version field** (`addPlanJson`; `plugin upgrade`'s
   `plan.json`), and the `rf-plugin` skill reads it. *Add before tagging:* `format: 1` on both
   (additive, one line each). **Done:** `format: 1` opens every `pnpm plugin … --json` document
   (add, upgrade's `plan.json`, remove, check, the package plan, `list --available`); the
   `rf-plugin` skill reads it first and stops above 1.
3. **`pnpm plugin`, bootstrap and rename do not check `.rocketflare.json`'s `format`**; only
   verify, upgrade, own, the guard and db-roles call `kitManifestProblem`. Low risk, since an
   upgrade swaps kit-tools and the file together; *add* the check to `plugin`'s and bootstrap's
   reader so a hand-copied newer file is refused rather than rewritten. **Done:** `readManifest`
   throws `ManifestFormatError` (so `pnpm plugin` stops with exit 1 naming it), the bootstrap's
   first step refuses it as a prerequisite, and the rename refuses it with exit 1.
4. **`.rocketflare.local.json` has no `format`.** Low: it is git-ignored, local and merged for
   `surfaces` only. Optional. **Done** (cheap): written with `format: 1`, absent reads as 1, a
   newer one refused like the manifest.
5. **No golden example of the frozen files is committed.** The lock, a patch, a plugin
   `release.json` and `report.json` exist only as fixtures built by code, so a change to the
   writer changes the fixture with it and no test notices. *Add before tagging:* one committed
   golden file per format, read by today's reader in a test (a later reader must still read
   1.0.0's bytes). **Done:** §1.1, "Golden examples".
6. **`kit:verify` exits 2 for both "cannot verify" and a usage error.** A runner cannot tell
   them apart. Leave it (documented in the bin) or split usage to 3 now; after the tag it is
   frozen. **Decided: keep exit 2 for both.**

None of the formats rejects unknown keys, except where intended: an unknown ownership `mode`,
the three retired `plugin.json` keys, and an unknown route-case waiver key.

## 2. Decisions (taken by the owner, 2026-12-05)

The recommendation column now leads with the decision and what was done.

| # | Decision | Decided, and done | Evidence |
|---|---|---|---|
| D1 | `actor` (on `ToolCtx`, `AgentCtx`, `PluginContext`) and `AgentToolContext`'s `contracts`, `platform`, `units` become required | **Decided: every context the kit builds carries them now; the types become required with the plugin majors.** Done: a job with no stamp runs as its unit's system actor, cron tasks as theirs (`JobContext.actor`, `TaskContext.actor` required), `requestCtx` reads `actorOfAuth(auth)`, `toolCtx`/`agentCtx` fall back to the public actor, a plugin Workflow's steps run as its unit, sign-in provisioning as the public actor. Proof: with the six fields made required, `pnpm -r typecheck` found 0 kit source sites (was 19) and 0 app sites; 10 sites remain in 4 kit test files that hand-build plugin-style contexts on purpose. The fields are back to optional, `@deprecated No replacement: … required with the plugin majors`; the "at 1.0" texts say "with the plugin majors"; `kit-sdk/tests/config/kit-contexts-carry-actor.test.ts` pins it; fragment `actor-on-every-context` | Making the six fields required (`kit-sdk/src/ai.ts:154,161,168,253,376`, `types.ts:100`) and typechecking the workspace: **35 distinct sites fail**, 19 in kit source (kit-sdk 14: `jobs.ts`, `email.ts`, `http.ts`, `emit.ts`, `identity.ts`, `workflow.ts`, `ai.ts`; kit-testkit 5) and 16 in kit tests; **0** in `apps/web/src`, `apps/cli` or the example plugin. The cause runs below kit-sdk: kit-core's `AuthContext.actor` (`http/types.ts:53`) and the job consumer's (`jobs/internal/consumer.ts:92`) are optional, and a job whose envelope has no stamp has no actor today, so it needs its unit's system actor first. Published plugins hand-build these contexts in their tests, and their majors come after 1.0 (Stage 8). Texts to change: `docs/KIT-API.md:102`, `docs/CONCEPTS.md:1040,3619,4947`, `apps/web/src/plugins/KIT.md:125`, and the kit-sdk doc comments |
| D2 | The 7 deprecated ledger rows | **Decided: keep all 7 through 1.0**; they go with the plugin majors (Stage 8), with the 82 stubs and the 24 deprecated `@/plugins/api` adapter rows. Remove none at 1.0. (`HomeTeam.tsx` still calls `roleLabel`: not in the owner's instructions, so left; see Part 4) | Rows: `kit-contracts/./org/tenants#roleLabel` → `roleLabelIn`; `kit-core/./activity/activity#recordActivity` → `recordActivityAs`; `kit-core/./http/middleware/body-limit#MAX_PLUGIN_UPLOAD_LIMIT_BYTES` (no replacement); `kit-core/./http/middleware/internal/permissions#isAdminLevel` (kit-internal) → `seesAllRows`; `kit-sdk/./auth#isAdminLevel`; `kit-sdk/./events#recordActivity`; `kit-testkit/./integration#dispatchScheduled` → `runCron`. Published plugins still call three of them: `recordActivity` (plugins repo 21 files, commercial 9), `dispatchScheduled` (13 + 6), `isAdminLevel` (3 + 4). Only `roleLabel` and `MAX_PLUGIN_UPLOAD_LIMIT_BYTES` have no published caller, and the kit's own scaffold still calls `roleLabel` (`apps/web/src/ui/pages/home/HomeTeam.tsx:9,31`): **fix that page before the tag** whatever is decided |
| D3 | The start-up ceiling (197 500) and the bundle ceilings | **Decided: the owner does not mind the ceilings; leave them, but Home's goes to 26 500.** Done: `apps/web/vite.config.ts` Home 25 800 → 26 500, start-up left at 197 500, with a comment naming the decision. (The recommendation was start-up 196 000, Home 26 500.) Both are scaffold values (`apps/web/vite.config.ts:101,106`), so they are the kit's defaults for a new app, not a frozen API | `pnpm web build:ui` today: start-up 5 files, **192 209** gzip bytes of app and kit JavaScript (plugins now leave the count, so the "seven plugins measured 196 825" reason for 197 500 no longer applies); Home beyond start-up **25 769** against a ceiling of 25 800, 31 bytes of room, so any change to Home fails the build. 196 000 leaves 2 %, 26 500 leaves 3 %. The Worker bundle has no size ceiling of its own (only `bundle.mjs`'s 200 MiB archive limit) |
| D4 | The release carries the first API table as the baseline | **Decided: yes, as built** (accepted): `kit:release` sees no ledger at 0.52.4, prints "1.0.0's ledger is the baseline", and writes no `exports` table into the note (`scripts/release.mjs:823`). `api.json` ships with `removed: {}`. `docs/KIT-API.md`'s counts table now points at the ledger (§1.1) | `release.mjs:47-52, 823-825`; `docs/KIT-API.md:85` |
| Q3 | Does copy-out make sense for server exports? | **Decided: settled by B2, recorded here: allowed** for any public module; a module whose identity matters (`instanceof`, a registry) is refused and pointed at patch (`own-lib.mjs:187,917`). Record the answer in plan §21 | `hybrid-kit-1-0-phase-b2.md:456,747` |
| Q4 | What does a package's composition smoke hold? | **Decided: settled by B2, recorded here: the conformance set is the smoke** (51 files, 1,264 tests, 26 s summed then); no new smoke. Record it | `hybrid-kit-1-0-phase-b2.md:748` |
| Q6 | Offer a refresh for an untouched copied-out file? | **Decided: settled by B2, recorded here: report only**, never a silent refresh (`plan.copyOuts`, `upgrade-plan.mjs:883`). Record it | `hybrid-kit-1-0-phase-b2.md:452,749` |
| Q8 | How do unseen apps report what they patch or copy out? | **Decided: dropped.** Nothing in 1.0 depends on it | `hybrid-kit-1-0-phase-b2.md:750` |
| Q9 | How is "copy, don't import" restated publicly? | **Decided: yes, in README's words.** The text for the 1.0.0 note is prepared below ("Copy, don't import") | `README.md:30-34` |

**Copy, don't import: the text for the 1.0.0 note** (README's wording, "Getting started"; paste
it at the head of the note's "What changed"):

> Take a copy, cut it loose from this repository's history, and make it your own. The kit's code
> comes as sealed packages (`packages/kit-*`): the same bytes in every app, used through their
> public API. Everything else is scaffold: routes, pages and wiring you rename, delete and rewrite
> freely. Cut loose is not cut off: `/rf-upgrade` replaces the sealed packages with a later
> release's, and each scaffold file you have not changed, never merges, and never brings back what
> you deleted.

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
   - **Decided (owner, 2026-12-05):** until the tag the website's copy clones the `0.52` branch
     (the coordinator is making that change in the website now). **At the tag, `install.sh` must
     switch to the newest release tag**, in the kit's copy and the website's.
   - **Checked: an app born from `main` before the tag.** Nothing blocks its bootstrap: the
     bootstrap, the rename and the gate never call the upgrader, and `kit:verify` checks the
     sealed packages against `release.json` (0.52.4, matching). The SessionStart update check is
     silent while no tag is newer than 0.52.4. Two things go wrong later, and only for such an
     app: `pnpm kit:upgrade` refuses it ("an app on 0.52.4 … replants", `upgrade-run.mjs`
     `FIRST_UPGRADABLE`), and once 1.0.0 is tagged the update check tells it 1.0.0 is a replant,
     though it already holds the 1.0 tree. Pointing `install.sh` at `0.52` until the tag means
     no such app is made; one made by hand from `main` would need its `kit.version` and
     `kit.commit` set to the 1.0.0 release by hand and its lock re-saved (`kit:verify --save`).
     Nothing to build: written up here.
5. **The website** (`rocketflare-www`; not edited here). Pages that name 0.x paths or the 0.x
   upgrade: `public/install.sh`; `src/data/get-started.ts` (`DETACH_CMD`, `BOOTSTRAP_CMD`, the
   sources comment); `src/pages/llms.txt.ts:49-50`; `src/pages/concepts/agent-first.astro:179-183`
   (`scripts/bootstrap.sh`, `scripts/rename.mjs`, `/rf-upgrade` "rewrites its changes into your
   names"); the source lists in `concepts/deployment.astro`, `database.astro`, `domains.astro`,
   `plugins.astro`; `src/pages/changelog.astro` and `src/data/releases.ts` (the 1.0.0 entry, and
   the "nothing to merge" story); `compare/build-your-own.astro:105`. New: a "1.0: sealed
   packages and scaffold" explanation (Q9) and a replant page for 0.x apps.
6. **The 0.x maintenance line.** `0.52` exists on the remote at tag 0.52.4. **Decided (owner,
   2026-12-05): "0.52 takes security fixes only until every copy is replanted."** Done: CONCEPTS
   §13.8 says it (cut from tag 0.52.4), and `.claude/rules/kit-maintainer.md` now says the branch
   was cut from 0.52.4, not 0.52.2.
7. **No network rehearsal before the tag** (owner, 2026-12-05). The first real network upgrade
   is an app's first upgrade off 1.0.0; what was proved is the fixture upgrades over `file://`
   remotes and the release check (`--verify-release`).
8. **[owner]** `git tag -m "Release 1.0.0" 1.0.0 && git push origin main 1.0.0`. A release tag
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

As of 2026-12-05, after the owner's decisions.

| Item | Blocks? | State |
|---|---|---|
| The work the owner chose for 1.0 (finish plan, Stage 6 "Decided"): API sugar, app extensions, model validation (`validate()` naming fields, image content blocks), the upgrader fixes (`--repo`, unknown flags passed on, the commit compare, report noise, patch-versus-minor) | **Must** | In flight on parallel branches: `kit/f-api-sugar`, `kit/f-app-extensions`, `kit/f-model-validation`, `kit/upgrader-1x-fixes`. The upgrader fixes run in the first half of an upgrade, which is the app's own 1.0.0 code for its first upgrade (risk 1) |
| Freeze risks 2–5 (§1.3) | — | **Done** (`kit/f-freeze-tidy`) |
| Freeze risk 6 | — | **Decided: keep exit 2** |
| D1: the contexts carry their actor; the "at 1.0" texts | — | **Done** (`kit/f-freeze-tidy`) |
| D3: Home's ceiling | — | **Done**: 26 500 |
| 0.x maintenance line and `kit-maintainer.md`'s "0.52.2" | — | **Done** |
| `docs/KIT-API.md` counts table | — | **Done**: points at the ledger |
| "1.1" as a destination in the plans and guidance | — | **Done**: chosen work is 1.0, plugin-bound work goes with the plugin majors, the rest is dropped and the plans say so. The actor rule's deprecated-exemption reason is now `deprecated: carried to the plugin majors` |
| A rehearsal of a real network upgrade | No | **Decided: none before the tag** (§3.7) |
| The site's `install.sh` | **Now** | The website's copy points at `0.52` until the tag (in hand by the coordinator); at the tag it must clone the newest release tag (§3.4) |
| `HomeTeam.tsx` calls the deprecated `roleLabel` (D2) | Should | Not in the owner's instructions of 2026-12-05, so left; a one-line change to `roleLabelIn` before the tag keeps the kit's own scaffold off a deprecated name |
| Local CI matrix, `pnpm ci:local` (in flight, `kit/gate-matrix`) | No | A maintainer convenience |
| Open PRs #293 (`onTenantDeleting`) and #294 (`TENANT_CREATION`), both on the 0.x layout | No | Not chosen for 1.0, so dropped as 1.0 work; each may be rebased onto 1.0 as its own PR later |
| A session open across a replant keeps old hook paths (Stage 6 note) | No | Wording in `finish` and the report; ship in 1.0.x |
| Neon checks never verified (owner role renaming a role, branch inheritance) | No | A replant concern for the copies, not the tag; recorded in Stage 5 |
| Plan text: §22 "Where the work is" still says `main` is the 0.52 line | No | Kit-only plan; update when the tag is cut |

## 5. Decided

The owner's answers of 2026-12-05 to the questions this sheet put, and what was done.

1. **D1** (`actor`, and `AgentToolContext`'s `contracts`, `platform`, `units`): every context the
   kit builds carries them now; the published types stay optional, `@deprecated`, and become
   required **with the plugin majors**. Done, with the typecheck proof and a pinning test (§2).
2. **D2**: keep all 7 deprecated rows through 1.0; they go with the plugin majors (Stage 8).
3. **D3**: the owner does not mind the bundle ceilings; leave them, Home's set to 26 500 with a
   note. Done.
4. **D4**: accepted. 1.0.0's ledger and `api.json` are the baseline, and the 1.0.0 note carries
   no exports table.
5. **Q3, Q4, Q6**: settled by B2, recorded in §2. **Q8**: dropped. **Q9**: README's wording, the
   text prepared in §2 for the 1.0.0 note.
6. **Freeze risks**: 1 is the upgrader-fixes branch's; 2, 3, 4 and 5 are done; 6 is decided
   (keep exit 2).
7. **No network rehearsal** before the tag.
8. **`install.sh`**: the website's copy points at the `0.52` branch now; at the tag it switches
   to the newest release tag.
9. **0.x maintenance**: "0.52 takes security fixes only until every copy is replanted." Recorded.
10. **"1.1" is gone as a destination.** What the owner chose is 1.0 work, built now in parallel;
    what cannot happen before the plugin majors (the 7 deprecated rows, the 24 plugin-API
    adapters, the required context fields) goes with them (Stage 8); everything else is dropped,
    and the plans say so.
