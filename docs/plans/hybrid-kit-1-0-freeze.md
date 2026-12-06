# Rocketflare 1.0.0: the freeze sheet

What 1.x promises not to break. First written 2026-12-05 for the sealed model and decided by the
owner that day; revised 2026-12-06 (C6) for the simpler model (`hybrid-kit-1-0-finish.md`, "The
simpler model"), and checked against the code on `kit/track-c`. Each claim names the symbol that
holds it. Copies are named by letter; the pilot is "the pilot".

The rule behind every row: **after 1.0.0 an app's tools read files that a newer or older
kit-tools wrote.** A format is safe to freeze when it carries a version number, its reader
refuses a higher one, and it accepts keys it does not know.

Still standing from the 2026-12-05 decisions (commit `a6dd16bd9`) and the A6 review: there is no
1.1 destination (chosen work is 1.0 work, the rest was dropped); the `0.52` branch takes security
fixes only until every copy is replanted; counts come from the ledger, never from a hand-kept
table.

## 1. The promises

1. **An upgrade merges kit package files and never merges scaffold.** A package file the app has
   not changed is replaced by the release's; one it edited is merged three ways (`git merge-file`
   over the base release's file, the app's and the target's); a clean result is written. A
   scaffold file the app has not changed is replaced; one it changed is left alone with the kit's
   diff (`planPackages`, `planScaffold`, `upgrade-plan.mjs`).
2. **A conflict is held, never lost.** The app's file is kept and recorded in
   `.rocketflare.lock.json` `held: { "<path>": { "base": "<release>", "reason": "…" } }`. Every
   later upgrade merges it again from `base`, so a change it missed is offered again; the entry
   goes when the file takes a release cleanly (`buildLock`, `sortedHeld`, `release-manifest.mjs`).
3. **`report.json` is the contract with the agent.** `format: 1` (`PLAN_FORMAT`). Its `items` come
   in a fixed order: held package files first, then plugins, then the migration's items and a
   failed format step, then other package files kept, then scaffold diffs, then porting-note
   steps and dependencies (`planItems`). The tool's last line counts the items left and says the
   gate has not run (`itemsLine`). "Done" is the `/rf-upgrade` skill's: the gate green and every
   held file with a reason.
4. **An upgrade refuses only when it cannot act safely:** a release that fails its integrity
   checks, a dirty tree, the tree lock held, an unreadable `.rocketflare.json` or lock, a path it
   may not write. Everything else is an item.
5. **A plugin declares the kit releases it supports** with one npm range, `plugin.json` `kit`
   (`">=1.0.0 <2"`, `kitRangeProblem`). `plugin check` checks the names it imports against the
   ledger and runs its own typecheck. No per-member hashes.
6. **`kit:verify` reports, and its exit codes are fixed:** 0 clean or differences reported, 1
   differences under `--strict`, 2 cannot verify or a usage error (`bin/verify.mjs`). Edited and
   held files are listed apart (`--json`, `format: 2`, `REPORT_FORMAT`).
7. **A plugin's `dev` block is `aliases` and `processes`** (`plugin-dev.mjs`). `proxy` and
   `siteHosts` are retired: read as absent, with a warning (`RETIRED_DEV_FIELDS`). Nothing in
   `plugin.json` or `.rocketflare.json` names a toml path, `wrangler` or `CLOUDFLARE_ENV`, so the
   later `@cloudflare/vite-plugin` v2 move needs no format change.
8. **The public surface and the ledger rule.** The public set is what the kit's consumers import
   plus a deliberate list (`docs/KIT-API.md`). A public row stays for the major; a change to its
   shape is declared in the release note; a removal needs the row deprecated in a released ledger
   at least one minor earlier (`docs/upgrades/unreleased/README.md`, `release-check`). 1.0.0's
   ledger is the first baseline.
9. **`.rocketflare.json`'s keys keep their meaning** (§2.1), and the hand-over holds (§3).

## 2. Formats

### 2.1 Files

| Format | Example | Version | Written by → read by | Unknown keys | A 1.x may |
|---|---|---|---|---|---|
| `.rocketflare.json` | [the kit's](../../.rocketflare.json) (`app: null`); an app's: `packages/kit-tools/tests/config/fixtures/golden/rocketflare.json` | `format: 1` (`KIT_MANIFEST_FORMAT`; absent reads as 1; a newer one refused, `kitManifestProblem`) | rename, detach (`kit.commit`), `kit:upgrade` (`kit`, `history`, `format`), `plugin` (`surfaces`), the replant (`replanted`), the app (`secrets`, `allowedSecretNames`, `defaultPlugins`, `guard`) → verify, upgrade, guard, db-roles, bootstrap, provision, preflight, plugin | kept | add keys and optional fields. The app's keys, never taken from a release (`APP_KEYS`): `format`, `app`, `kit` (but `version` and `commit`), `defaultPlugins`, `secrets`, `allowedSecretNames`, `history`, `kitOnlyScripts`, `localEdits`, `guard`, `surfaces`, `replanted`. Any other key (`guidance`, `core`) follows the release |
| ↳ `replanted` | `packages/kit-tools/tests/config/replanted.test.ts` | the file's | the replant, once → `db:migrate`'s role phase | allowed | add a field |
| ↳ `defaultPlugins` | `[]` in the kit | the file's | by hand → bootstrap step `6/10` | `{ id, repo, ref?, subdir? }` | add optional entry fields |
| ↳ `surfaces` | the kit's file | the file's | `plugin add`, rename → upgrade, plugin, examples | read by field | add fields |
| `.rocketflare.local.json` | none committed (git-ignored) | `format: 1` (`SIDECAR_FORMAT`; a newer one refused) | `plugin --local` → only `surfaces` merges | ignored | add keys |
| `.rocketflare.lock.json` | `packages/kit-tools/tests/config/fixtures/golden/rocketflare.lock.json` | `format: 1` (`FORMAT`, `release-manifest.mjs`), `hash: "sha256"` | rename, `kit:upgrade`, `plugin add/upgrade/remove` → verify, upgrade, plugin | kept (`buildLock`'s `extra`) | add keys; raise `format` only when a key changes meaning. Keys: `kit.version`, `manifest` (the release manifest's hash), `packages.<id>.shipped` (each package's digest as shipped), `scaffold` (each scaffold file's hash as born or last upgraded), `held` (absent when empty) |
| `packages/kit-tools/release.json` | [the kit's](../../packages/kit-tools/release.json) | `format: 1` | `pnpm kit:manifest` → verify, upgrade (`--verify-release` too) | accepted | add keys. Keys: `kit`, and per package `{ name, version, digest, dependencies, devDependencies, files }` |
| a plugin's `release.json` | `packages/kit-tools/tests/config/fixtures/golden/plugin-release.json` | `format: 1`; `plugin` in place of `kit`, plus `scaffold` | `pnpm plugin export` → `plugin add/upgrade`, verify | accepted; a newer one refused | add keys. First real use: the plugin majors after the tag |
| `plugin.json` | [`packages/plugin-example-feature/plugin.json`](../../packages/plugin-example-feature/plugin.json) | `format: 1` (`PLUGIN_MANIFEST_FORMAT`; absent is 1; another refused) | the author, `plugin export` (`uses`) → `plugin add/upgrade/check` | accepted, except `coreEdits` (refused) and `minKit`, `hashes`, `hashesFrom` (refused by name until `plugin export` rewrites them) | add keys |
| `.upgrade/` layout | `release-tree.mjs`'s header, "fixed in 1.0.0" | the folder names | upgrade, `plugin` (`.upgrade/plugins/`), the tree lock (`.upgrade/tree.lock`) | — | add folders; never move `kit.git/`, `<v>/tree/` or `<v>/state.json`: the first half of an upgrade is the app's old code and reads them |
| `report.json` / `report.md` | `packages/kit-tools/tests/config/fixtures/golden/report.json` | `format: 1` (`PLAN_FORMAT`) | the target's upgrader → the `rf-upgrade` skill | n/a | add fields and item kinds; never rename one. Top-level keys: `format`, `status`, `from`, `to`, `commit`, `fromCommit`, `source`, `refusals`, `runsCode`, `packages`, `held`, `items`, `plugins`, `scaffold`, `manifestKeys`, `regenerated`, `dependencies`, `database`, `exportChanges`, `notes`, `commands`, `writes`, `diffs`, `authentication`, `undo`. Each item is `{ kind, files, … }`; the kinds: `conflict`, `held`, `held-base-missing`, `plugin`, `migration-destructive`, `migration-review`, `migration-prompt`, `format-failed`, `package-warning`, `package-kept-removed-by-kit`, `package-deleted-by-app`, `package-app-file-there`, `scaffold-changed-by-app`, `scaffold-own-since-birth`, `scaffold-kept-removed-by-kit`, `scaffold-deleted-by-app`, `scaffold-app-file-there`, `porting-note`, `dependency` |
| `state.json` | `upgrade-run.mjs` | `format: 1` | `--apply` → a re-run | — | add fields |
| `--json` outputs | `kit:verify --json` (`format: 2`), `gate --list --json` (`schema`, `GATE_LIST_SCHEMA_VERSION`), `pnpm plugin … --json` (`format: 1` first, `PLUGIN_JSON_OUTPUT_FORMAT`; the `rf-plugin` skill stops above 1) | yes | the commands → agents, runners | — | add fields |
| `ROUTE-CASES.md` keys | [`packages/kit-testkit/ROUTE-CASES.md`](../../packages/kit-testkit/ROUTE-CASES.md) | none (generated; the keys are the contract) | `route-cases.test.ts` → an app's `RouteHost.waive` | an unknown waiver key fails the suite, by design | add cases; a renamed case keeps its old key for one release (`ROUTE_CASE_ALIASES`) |
| The public ledger | `docs/ledger/<package>.json` (kit-only; the tag's copy is the baseline) | `schemaVersion: 1`, `shapeVersion: 1` | `pnpm kit:ledger` → `release-check`, `kit:release`, `plugin check` (by name), the upgrade's "Export changes" | — | add rows; change or remove one only by the rule (promise 8) |
| Porting notes (`docs/upgrades/X.Y.Z.md`) | `docs/upgrades/0.52.4.md`; the rules in `docs/upgrades/README.md` | none | `kit:release` → the 1.x upgrader reads `breaking`, `manual`, `migrations`, "How to apply" and "Conflicts to expect" | ignored | add keys. Safe without a version: the TARGET release's upgrader reads every note |
| Migrations (the app's rule) | [`apps/web/migrations/meta/_journal.json`](../../apps/web/migrations/meta/_journal.json) | drizzle's own | `db:generate` (after an upgrade `drizzle-kit generate --name kit-<version>`, run without a terminal, its SQL checked for destructive statements) → `db:migrate` | — | one journal, the app's; the kit ships table definitions and SQL supplements, never migration files |

**Ledger counts at this revision** (`docs/ledger/*.json`; the release's are the tag's ledger):
6,017 rows, 4,095 public, 1,922 kit-internal. No whole row is deprecated; three deprecated
members remain (`agentTools` → `tools` on the unit types; `ApiRequestOptions`'
`showSuccessToast` and `successMessage`; `PluginConfirmedUpload.bucket` → `storage`).

**Golden examples:** `packages/kit-tools/tests/config/fixtures/golden/` holds
`rocketflare.json`, `rocketflare.lock.json`, `plugin-release.json` and `report.json`.
`golden-formats.test.ts` builds each with the real writer, compares shapes, and reads each back
with today's reader; `GOLDEN_WRITE=1` rewrites them when a change is deliberate. The fixture
upgrade leaves `report.json`'s lists empty, so the item shapes are pinned by
`upgrade-merge.test.ts` and `upgrade-merge-attacks.test.ts`, not by the golden file.

### 2.2 Commands, flags and exit codes

The bins live in `packages/kit-tools/bin/`. The root `package.json` script names are scaffold,
but the kit's skills call them, so the names freeze too.

| Command | Flags | Exit codes |
|---|---|---|
| `pnpm kit:verify` (`verify.mjs`) | `--json`, `--strict`, `--walk`, `--root <dir>` | 0 clean or reported · 1 differences under `--strict` · 2 cannot verify, or usage |
| `pnpm kit:upgrade` (`upgrade.mjs`) | `--to X.Y.Z`, `--apply`, `--repo <path\|url>`, `--no-fetch`, `--no-gate` (accepted, does nothing); `--verify-release <dir>` | 0 planned, applied or already there · 1 refused or failed · 2 usage |
| `pnpm plugin` (`plugin.mjs`) | `add`, `upgrade`, `remove`, `list [--available]`, `check [<id>] [--no-typecheck]`, `export <dir> [--check]`, `export <id> --in-place`, `convert <id>`; `--apply`, `--json` | 0 ok · 1 error · 2 usage · 3 unreachable, no mirror · 4 applied with rejects · 5 no plugin package at the source · 6 a requirement unmet · 7 the target exists · 8 applied, but fails `plugin check` |
| `pnpm gate` (`gate.mjs`) | `[step…]`, `--skip <step>`, `--keep-going`, `--changed[=<ref>]`, `--failed`, `--list [--json]`; steps `verify`, `lint`, `typecheck`, `test`, `build` | 0 pass · 1 a step failed · 2 usage |
| `pnpm test` | `TEST_KIT_PACKAGES=<id>[,<id>…]\|all` adds kit package tests to one run | the runner's |
| `node scripts/replant.mjs` | check, inventory, plant, status, refresh, carry, rewrite, guidance, tests, plugins, next, done, finish | kit-only: run from a workbench at the tag, versioned with the kit, not frozen for apps |

## 3. The hand-over

The app's own upgrader checks the ground, fetches and verifies the target, then runs
`node .upgrade/<v>/tree/packages/kit-tools/bin/upgrade.mjs <argv> --no-fetch` with
`KIT_UPGRADE_ROOT=<app root>` (`UPGRADE_ROOT_ENV`). An app's edits to kit-tools never run in that
second half: the upgrader is the mirror's, and the app's kit-tools files are merged like any
other package's. Frozen: the bin path, the variable's name, and that every later upgrader accepts
every flag 1.0.0 can pass on (`--to`, `--apply`, `--repo`, `--no-gate`, `--no-fetch`). A flag the
app's upgrader does not know is passed on; the target refuses it if it does not know it either.
Every 1.x tag keeps `scripts/upgrade.mjs`, the refuser a 0.x upgrader hands over to.

## 4. Out: removed before the freeze, promised by nothing

None of these shipped in a release except `neverPort`, `manual` and `minKit` (0.x); the rest
existed only on the 1.0 branches before 2026-12-05. A 1.x reader that meets one does what the
second column says.

| Gone | What a 1.x reader does on meeting it |
|---|---|
| `.rocketflare.json` `ownership` and `overrides`, and 0.x's `neverPort` and `manual` | ignores them; `kit:upgrade` removes them with their `$` notes (`RETIRED_KEYS`) |
| `patches/<package>.patch` and the lock's `patched` digests | nothing reads them: a patched file is an edit on disk, which verify lists and the upgrade merges |
| `pnpm kit:own` (copy-out, patch, eject, release), `kit:verify --save`, the `.upgrade/<v>/handover/` copy of a patched kit-tools | — (no such command or folder) |
| `packages/kit-tools/api.json`, `docs/ledger/plugin-entries.json`, `--accept-changed`, `--hashes`, `--no-hashes` | — |
| `plugin.json` `minKit`, `hashes`, `hashesFrom` | refused by name by `plugin check`; `plugin export` turns `minKit` into a `kit` range and drops the hashes |
| `plugin.json` `dev.proxy`, `dev.siteHosts` | read as absent, with a warning; `plugin export` drops them |
| Tree plugins (`rocketflare-plugin.json`), the `@/plugins/api` barrel, the `packages/shared` stubs | `pnpm plugin add` exits 5 on a tree plugin; `pnpm plugin convert` turns an installed one into a package |
| `TEST_SEALED_PACKAGES` | not read: `TEST_KIT_PACKAGES` is the only name |
| A clean `kit:verify` before an upgrade; the guard refusing a package edit | the upgrade merges edits; the guard pauses the first edit to a path once and lets the retry through |

## 5. Decisions

Taken by the owner on 2026-12-05; the second column says where each stands now.

| # | Decision | Now |
|---|---|---|
| D1 | `actor` on the contexts, and `AgentToolContext`'s `contracts`, `platform`, `units`, become required | **Done in 1.0** (C1; decision 7 brought it before the tag): `PluginContext.actor` and `AgentToolContext`'s `units`, `contracts`, `platform` and `actor` are required |
| D2 | The 7 deprecated ledger rows | **Removed in 1.0** (C1), with the legacy barrel's adapters and the 82 stubs. Three deprecated members remain (§2.1) |
| D3 | The start-up ceiling (197 500) and Home's (26 500) | Unchanged: scaffold values in `apps/web/vite.config.ts`, the kit's defaults for a new app, not a frozen API |
| D4 | The release carries the first baseline | 1.0.0's ledger is the baseline (`kit:release` prints so, and the 1.0.0 note carries no exports table). There is no `api.json` |
| Q3, Q6 | Copy-out of server exports; a refresh for an untouched copied-out file | **Moot**: copy-out is gone |
| Q4 | A package's composition smoke | The conformance set is the smoke; no new one |
| Q8 | How unseen apps report what they patch | Dropped |
| Q9 | "Copy, don't import" restated publicly | Yes, in README's words; the text for the note follows |

**Copy, don't import: the text for the 1.0.0 note** (at the head of the note's "What changed"):

> Take a copy, cut it loose from this repository's history, and make it your own. The kit's code
> comes as packages (`packages/kit-*`): the same bytes in every app until you edit one, used
> through their public API. Everything else is scaffold: routes, pages and wiring you rename,
> delete and rewrite freely. Cut loose is not cut off: `/rf-upgrade` merges a later release into
> the package files you edited, replaces each scaffold file you have not changed, never merges a
> scaffold file you did, and never brings back what you deleted.

**The freeze risks found on 2026-12-05,** all settled: unknown flags pass to the target (done,
with `--repo`); `format: 1` opens every `pnpm plugin … --json` (done); `pnpm plugin`, bootstrap
and the rename refuse a newer `.rocketflare.json` (done); `.rocketflare.local.json` carries
`format` (done); golden examples (done, four now); `kit:verify` keeps exit 2 for both "cannot
verify" and usage (decided).

## 6. Release mechanics

In order. Kit-only steps are the maintainer's; the tag is the owner's.

1. **The fragments.** `kit:release` folds `docs/upgrades/unreleased/` into the note; then its
   "What changed" is rewritten by hand as a guide by area (below). "How to apply" is one line: a
   0.x app replants (`docs/REPLANT.md`); `kit:upgrade` refuses to cross 1.0.0.
2. `pnpm kit:release 1.0.0`: it refuses an untracked file under `packages/kit-*`, a case-only
   rename, a stale ledger or manifest, and a CI plugin (`.github/ci-plugins.json`) that does not
   resolve at its pin or whose `kit` range does not admit the version; it dispatches the plugin
   matrix. It stamps the root `package.json`, `.rocketflare.json` `kit.version`, every kit
   package's `package.json` and the example's `plugin.json`.
3. `node packages/kit-tools/bin/upgrade.mjs --verify-release .` between the release commit and
   the tag.
4. **`install.sh`** (kit-only; the website serves a copy): until the tag it clones the `0.52`
   branch; at the tag it clones the newest release tag (`--branch <tag>`, from
   `git ls-remote --tags`), and the 0.x `scripts/` fallback goes.
5. **The website:** the pages that name 0.x paths or the 0.x upgrade, the 1.0.0 changelog entry,
   a page on packages and scaffold (Q9) and one on the replant.
6. **No network rehearsal before the tag** (owner, 2026-12-05): the first real network upgrade is
   an app's first upgrade off 1.0.0. The end-to-end proof (finish plan, Stage 7) is local.
7. **[owner]** `git tag -m "Release 1.0.0" 1.0.0 && git push origin main 1.0.0`. A tag never
   moves: every app's upgrade refuses a moved one.

**The 1.0.0 note's "What changed", by area:**

1. **What 1.0 is:** kit packages and scaffold; the four words (example, scaffold, surface, public
   API); a 0.x app replants (`decision-1-0-words`, `kit-packages-moved`, `release-1-0-replant`).
2. **Editing kit code:** an edit is direct; `kit:verify` reports; the guard steers; package tests
   on request (`verify-reports`, `guard-steers-packages`, `package-tests-*`,
   `tests-in-their-packages`).
3. **Upgrading from 1.0:** the merge upgrade and `held`; the hand-over; the report and its items;
   files that run code (`kit-upgrade-1x`, `upgrade-*`).
4. **The public API:** the used set plus the deliberate list, the ledger, the deprecation rule
   (`narrow-*`, `*-retyped`, `deprecation-rule`, `actor-sdk`, `deprecated-rows-removed`).
5. **Server seams:** the platform and its adapters, units and hooks, one host, thin routes, actors
   on every context, `startAgentRun`, telemetry, model-call options, `ctx.ai.structured`, the
   email-domain fence.
6. **Roles as app data:** the matrix, conditions, added roles, the roles conformance suite.
7. **UI:** the assembly, thin pages, the start-up set, the sign-in frame slot, nav badges and menu
   links.
8. **Plugins:** one shape on kit-sdk, the `kit` range, `plugin convert`, the checks (`plugin-*`,
   `example-feature-package`).
9. **Dev:** one process on `@cloudflare/vite-plugin` (`one-dev-process`).
10. **Tests and the gate:** the test kit, conformance suites and waivers, the gate.
11. **Database and tooling:** SQL supplements, the fixed role and the replanted rename,
    `pnpm kit:regen`.
12. **Fixes**, one line each.

## 7. What blocks the tag

| Item | State |
|---|---|
| C3 to C6 (local on `kit/track-c`) | Built, gate green; `pnpm ci:local` once, then the push |
| C7: the pilot re-cut on the new model | To do |
| The end-to-end proof: a renamed scratch copy, one edited package file and one edited page, upgraded across a real release | To do |
| Every plugin re-proved on `main` | Plugin CI per pull request; once more before the tag |
| The owner's review of this sheet | To do |
| After the tag | The plugin majors (public 4.0.0, `sso` 1.0.0, `sites` 1.0.0), then `ci-plugins.json` and the plugin repositories' CI move to the release |
