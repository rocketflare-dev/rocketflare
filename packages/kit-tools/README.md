# @rocketflare/kit-tools

The tooling a copy of the kit runs: one command per pnpm script in `bin/`, and the libraries those
commands share in `src/`. The gate and the test run, the bootstrap and the rename, the edit guard
the agent hooks call, installing and checking plugins, the database migrator and roles, the
provisioning of a deployment, the seed, the design tools and the local dev stack.

**Not here:** the app's own entries, which hand kit-tools what only the app knows (its database
over its whole schema, its units, its brand): `apps/web/scripts/seed.ts`,
`apps/web/scripts/agent-replay.ts`, `apps/web/scripts/tool-egress.ts`. The kit repository's own
maintainer tooling (the release cutter, the ledger, the boundary check, the codemod, the nudges)
stays under `scripts/` and never reaches a copy. So does the 0.x refuser, the script a 0.x
copy's `kit:upgrade` hands its run to, read from the release it fetched. A 1.x copy's
`kit:upgrade` is `bin/upgrade.mjs`, here.

## Where it sits

Imports: `@rocketflare/kit-agents`, `@rocketflare/kit-ai`, `@rocketflare/kit-contracts`,
`@rocketflare/kit-core`, `@rocketflare/kit-sdk`.

Imported by: `@rocketflare/kit-testkit` (the test database per checkout, the plugin surface, the
source roots). The app imports it from its script entries, its tests and its eval setup.

kit-tools runs in Node only: no Worker or browser bundle reaches it, so it may read the file
system, spawn processes and import `postgres`. The scans that hold shipped code to the Worker's
rules (Node APIs, the driver seam, theme and class names) leave it out by name.

## Folders

| Folder | What lives there |
|---|---|
| (root) | the registry its own typecheck compiles against (`registry.test-d.ts`) |
| `database/` | migrations, the database roles, SQL helpers, the migration check, and the `with:` rule a package’s queries keep |
| `deploy/` | the deploy bundle the deploy workflow packs, attaches and fetches |
| `design/` | the UI and brand tools: the design lint, contrast, the design documents and their renderer, a brand being tried, the page identity, the UI build report |
| `dev/` | local development: the tunnel and cloudflared, the agent replay and the tool egress report the app’s entries call |
| `gate/` | the gate and the test run: its steps, what a change reaches, Biome, the test database per checkout |
| `guard/` | the edit guard the agent hooks run: its tiers (generated, sealed, open, steer), rules and the seam advice a sealed refusal gives |
| `plugins/` | installing, checking, converting and removing units: the plugin library and its checks (shape, order, surface, dev wiring), turning a tree plugin into a package, the rules a unit’s source keeps (boundaries, binding reads, thin routes and pages), and the examples |
| `plugins/package/` | a plugin that is a sealed package (a `plugin-<id>` folder under packages/): its release fetched and checked, the plans for add, upgrade and remove, and its export and check |
| `provision/` | creating what a deployment needs: Cloudflare resources and DNS, Neon, Resend, R2 uploads, tokens and secrets, the toml patches |
| `repository/` | reading and writing the checkout: the manifest, where kit files and sources are, what a module exports, the module specifiers in a source and their rewriting, git, a path that came from elsewhere, the small JSON, TOML and YAML readers |
| `seed/` | the seed library the app’s `apps/web/scripts/seed.ts` hands its database and units to: demo data, features, run events |
| `setup/` | a new checkout: the bootstrap’s steps, its prerequisites, the rename, the local dev ports and the Workers AI switch |
| `upgrade/` | the update check, the release manifest, the lock file and `kit:verify`, the ownership record and `kit:own`, the unified diffs a patch is made of, `kit:upgrade` (a release fetched and checked, the plan, the run, the report and the rules for the files that run code), the upgrade library the other commands share (release notes, globs, the rename’s kit-only stripping) and the guidance split |

The commands sit beside `src/`, in `bin/`: one file per command, run by its path, never imported
by name. Every command, and the scripts that run it:

| Command | Run by |
|---|---|
| `bin/bootstrap.mjs` | `pnpm bootstrap`, `pnpm preflight` (`--check`) |
| `bin/bootstrap.sh` | `install.sh` and a machine with no Node yet: prerequisites, then `bootstrap.mjs` |
| `bin/bundle.mjs` | the deploy workflow: pack, attach, fetch and prune the deploy bundle |
| `bin/cf-provision.sh` | `pnpm web provision:cloudflare`, and `pnpm provision cloudflare <env>` |
| `bin/cfld.mjs` | `pnpm dev:tunnel`, `pnpm web cfld` |
| `bin/check-ui-bundle.mjs` | `build:ui`, after `vite build` |
| `bin/db-generate.ts` | `pnpm db:generate` |
| `bin/db-roles.ts` | `pnpm web db:roles`, and the role and grant phases of `db:migrate` and `db:migrate:ci` |
| `bin/deployer.mjs` | the deploy workflow's external-deployer path |
| `bin/design-docs.mjs` | `pnpm design:docs` |
| `bin/design-lint.mjs` | `pnpm design:lint` |
| `bin/detach.sh` | `install.sh`, `/rf-start` and `/rf-setup`: a fresh clone detached from the kit's history |
| `bin/dev-db.mjs` | `pnpm dev:db:up`, `dev:db:down`, `dev:db:status`, and the environment of `pnpm web dev:api` |
| `bin/dev-server.mjs` | `pnpm dev`, `dev:stop`, `dev:status` |
| `bin/examples.mjs` | `pnpm examples` |
| `bin/gate.mjs` | `pnpm gate` |
| `bin/guard.mjs` | the Claude Code hooks in `.claude/settings.json` |
| `bin/own.mjs` | `pnpm kit:own`: copy a module out, record a patch, eject a package, or release one, each planned first and carried out with `--apply` |
| `bin/migrate.ts` | the migration step of `db:migrate` and `db:migrate:ci`: the app's migrations, then the SQL supplements its schema barrel exports, on every run |
| `bin/plugin-api-doc.mjs` | after a change to the plugin surface; CI runs it with a diff check |
| `bin/plugin-builds.mjs` | `build:ui`, after the UI bundle check |
| `bin/plugin.mjs` | `pnpm plugin` |
| `bin/plugin-convert.mjs` | `pnpm plugin convert <id>`, through `bin/plugin.mjs`: a tree plugin into a plugin package (packages/plugin-<id>) and its scaffold, planned first and written with `--apply` |
| `bin/provision.ts` | `pnpm provision` |
| `bin/release-check.mjs` | the deploy workflow (`--deployable`, `--gated`, `--tag`) and the kit's CI (`--unreleased`) |
| `bin/rename.mjs` | `/rf-adapt`: a fresh copy renamed to the app |
| `bin/security-sandbox.mjs` | `pnpm security:sandbox` |
| `bin/test-db-connection.ts` | `pnpm web db:check` |
| `bin/test-db-prune.ts` | `pnpm test:db:prune` |
| `bin/test.mjs` | `pnpm test`, and every `test:*` script of the web app |
| `bin/test-tiers.mjs` | after a hand edit to `.rocketflare.json` `ownership`: which packages' tests run, and `--write` rewrites the tsconfig includes and Biome's skip list to match |
| `bin/tunnel-dev.mjs` | `pnpm dev:tunnel`, as cfld's child |
| `bin/unit-doors.mjs` | after a unit's published functions change; a removal recipe runs it |
| `bin/update-check.mjs` | the `SessionStart` hook: a newer kit release, once per session |
| `bin/upgrade.mjs` | `pnpm kit:upgrade`: the plan for a later release, written with `--apply`; `--verify-release <dir>` checks a release commit before its tag |
| `bin/verify.mjs` | `pnpm kit:verify`, the gate's first step: the sealed packages against `release.json` |
| `bin/wrangler-dev.mjs` | `pnpm web dev:api` |

## Public, kit-internal and private

Every module has one of three tiers, and its path shows which:

- **Public:** listed in `package.json` `exports` and not under an `internal/` folder. The app's
  script entries and tests import it by name (`@rocketflare/kit-tools/seed/seed`,
  `@rocketflare/kit-tools/database/migrate`, `@rocketflare/kit-tools/dev/agent-replay`).
- **Kit-internal:** listed in `exports` under an `internal/` folder. Another kit package or the
  kit's own tests import it (`@rocketflare/kit-tools/plugins/internal/surface`,
  `@rocketflare/kit-tools/database/internal/sql`); an app does not.
- **Private:** not listed in `exports`. The commands import them by a relative path
  (`../src/gate/gate-lib.mjs`), and so does the kit repository's own tooling under `scripts/`.

A module written in JavaScript (`.mjs`) carries its types beside it (`.d.mts`), under the same
subpath.

## How it works

A command is a thin file in `bin/`: it parses its arguments, finds the repository from its own
place (`path.resolve(import.meta.dirname, '../../..')`, and `apps/web` under it) and calls its
library. Nothing depends on the directory the command runs from: a script in `apps/web/package.json`
names it from there (`node ../../packages/kit-tools/bin/test.mjs`), the root `package.json` from
the root, and a command that runs another one, or a tool inside `apps/web`, names it by the
repository path.

The commands keep working after the rename: they read the app's names from `.rocketflare.json`
and `apps/web/src/brand.ts`, never from a literal. The rename never touches a sealed package
(`packages/kit-*`, `SEALED_PACKAGE_PATH` in `src/setup/internal/rename-lib.mjs`): every app holds
the same bytes, under the kit's own names.

### The API table

`api.json` (beside `release.json`) lists every kit member a plugin may import, keyed
`<entry>#<name>` as a plugin's manifest spells it in `uses`: the plugin entries and the public
entries of `kit-sdk`, `kit-contracts`, `kit-testkit` and the CLI's plugin API. Each has the
ledger's signature hash, the members it names (`refs`), and a state. A member is current,
deprecated (`use`, `since`) or listed under `removed` (`in`, `use`). Kit-internal types a member
reaches sit under `through`. `format` is the file's version; a reader ignores keys it does not
know. To keep the file small, entries are grouped, a member with only a hash is written as its
hash, a re-export points at the member it re-exports, and an entry that re-exports a package entry
whole is written as that entry's name.

The kit generates it with each release; an app never edits it, and `kit:upgrade` replaces it
with the release's. `src/plugins/internal/api-table.mjs` reads it, and its `compareWithApiTable`
is the one comparison `pnpm plugin check|add|upgrade|list` make (`docs/KIT-API.md`, "What a
plugin's `uses` and `hashes` mean").

### The release manifest and `kit:verify`

`release.json` (beside `src/`) is the release manifest: for each of the twelve sealed packages its
name, version, resolved third-party dependencies (from `pnpm-lock.yaml`), a digest, and the sha256
of every file, as git stores it (a symbolic link as its target). A package's digest is the sha256
of its `<hash>  <path>` listing in byte order, the same as `git ls-files | LC_ALL=C sort | xargs
shasum -a 256 | shasum -a 256` run inside the package. The files counted are every file git
lists under `packages/kit-*/` (tracked, or untracked and not ignored), or, with no git, every file
a walk finds less `node_modules`, `dist` and the other build output; `release.json` leaves itself
out. It is generated, never edited.

`.rocketflare.lock.json` is a copy's record of itself (the kit repository has none): the hash of
the `release.json` it verifies against, each package's digest as shipped (and as patched, when
`.rocketflare.json` `ownership` records a patch), and the sha256 of every scaffold file as born or
as the last upgrade wrote it (`isScaffoldPath`: every file outside the sealed packages, less
`.rocketflare.json`, the lock, `pnpm-lock.yaml`, `CHANGELOG.md`, `apps/web/migrations/`,
`patches/` and the generated files, `GENERATED_FILES`; the root `package.json` hashes with its
`version` read as `0.0.0`, so the app numbering its releases is not a change). The rename writes
it; `kit:verify --save` rewrites its package half; `kit:upgrade` rewrites all of it. Both formats carry `format: 1`; a reader keeps keys it does not know and refuses a
newer format. One module reads and writes both: `src/upgrade/release-manifest.mjs`.

`pnpm kit:verify` (`src/upgrade/verify-lib.mjs`) runs four checks: (1) a sealed package's files
are the release's bytes, none changed, missing or added; (2) a patched package is the release plus
`patches/<package>.patch`, applied in memory (`src/upgrade/unified-diff.mjs`); (3) an ejected
package is the app's and is skipped; (4) `pnpm-lock.yaml` resolves each sealed package's
dependencies to the release's versions, except a name the app overrides. It exits 0 when clean, 1
on a difference (naming each file and the ways out: undo it, copy the file out, record a patch, or
eject the package), and 2 when it cannot verify (no manifest, a newer format of `release.json`, the
lock or `.rocketflare.json`, line endings git rewrote, or an `ownership` or `overrides` it cannot
read). The files it counts include git-ignored ones inside a package (an ignored `x.js` beside
`x.ts` would shadow it), less build output and dependencies. A patch part whose path leaves its
package, or renames a file, makes the patch unreadable. For each dependency resolved to another
version than the release's it prints the pin, `pnpm --filter ./packages/<id> update
<dep>@<version> && git checkout -- packages/<id>/package.json && pnpm install` (`pinCommand`: pnpm
writes the range, git restores it, the lockfile keeps the version), and the alternative, a
`.rocketflare.json` `overrides` entry with the reason. `--json` prints the report; `--save`
records the tree in the lock. It needs no git: without it, it walks the folders. A sealed
package's versions checked are its `dependencies` (optional and peer included: the app runs the
package on them); a patched package's `devDependencies` are checked too, because its tests run in
the app's gate, unless its patch changes its `package.json`. A package opened for a patch with no
`patches/<package>.patch` yet is checked as sealed, with a note, and an edit in it asks for
`kit:own <package> patch --save`.

**Plugin packages.** A sealed package is any folder under `packages/kit-*` or
`packages/plugin-*` (one rule, `SEALED_PACKAGE_RE` in `src/upgrade/release-manifest.mjs`, built
from the two prefixes in `src/repository/source-roots.mjs`). An installed plugin is sealed by its
own release manifest, the `release.json` at the plugin package's root: the kit manifest's format with `plugin:
{ id, name, version }` in place of `kit`, exactly one package (`plugin-<id>`), and `scaffold`, the
app path → sha256 of each file under the package's `scaffold/` (those files are also in the
package's `files`, so they are sealed where they ship; the map says where `plugin add` lays them).
It leaves itself out of its own list, as the kit's does. `buildPluginRelease` writes it; a plugin
release generates it, never a person. The lock gains `plugins`, by id: `{ version, source: { repo,
commit }, manifest, shipped, patched?, scaffold }`, where `manifest` is the sha256 of the plugin's
`release.json` bytes, `shipped` the package digest as released, and `scaffold` the hashes as born.
A kit upgrade carries `plugins` through untouched; the lock stays `format: 1` (a reader keeps a key
it does not know). A plugin folder the kit's own manifest lists (the vendored example) is the
kit's. A folder with neither a `release.json` nor a lock row is the app's own plugin: not sealed,
not checked, left to the app.

`kit:verify` checks each installed plugin package against its own manifest (checks 1–3 and the
dependency check, as for a kit package), and first that manifest against the lock: a lock row with
no folder is `package-missing`, a manifest with no lock row `unknown-plugin`, a manifest that does
not hash as the lock records (or whose digest is not the shipped one) `manifest-changed`, one that
is gone `manifest-missing`, and one it cannot read (a path with `..`, absolute, a case twin, a
scaffold path inside `packages/` or on a record the app keeps, a listed file or the manifest
reached through a symlink, a digest that does not match its own files) `manifest-unreadable`. The
report names each plugin package with its id and version (`plugin-orders (sealed, plugin orders
1.2.0)`), lists the app's own plugins as unsealed and not checked, and `--json` carries `kind:
'kit'|'plugin'` on every package and a `plugins` list (`{ id, package, version, state }`).

### The ownership record and `kit:own`

`.rocketflare.json` `ownership` is what the app has taken from the sealed packages, and
`overrides` the third-party versions it resolves instead of the release's. One module holds their
schema, reader and writer (`src/upgrade/ownership.mjs`); `kit:verify`, the test tiers, the guard
and `kit:own` all read through it, and a malformed record stops each of them rather than being
guessed at:

```json
{
  "ownership": {
    "kit-mcp": { "mode": "patch", "kind": "fix", "reason": "…at least 20 characters, why…", "since": "1.0.0" },
    "kit-ai": { "mode": "eject", "reason": "…", "since": "1.0.0" },
    "kit-ui/src/components/PageHeader.tsx": { "mode": "copy-out", "to": "apps/web/src/ui/own/kit-ui/components/PageHeader.tsx", "since": "1.0.0" }
  },
  "overrides": { "hono": { "version": "4.14.0", "reason": "…", "since": "1.0.0" } }
}
```

A key is a package id (patch, eject: the whole package, never part of one) or `<package>/<file>`
(copy-out). `since` is the kit version the record was made on; `kind` is `fix` (a kit bug, worth
reporting upstream) or `change`. Unknown fields are kept. `.rocketflare.json` itself carries
`format: 1` (`KIT_MANIFEST_FORMAT`; absent reads as 1): `kitManifestProblem` makes `kit:verify`,
`kit:upgrade`, `kit:own`, `pnpm plugin` (through `readManifest`), the bootstrap's first step and
the rename refuse a newer one, and the guard stay silent rather than misread it. The `plugin
--local` sidecar, `.rocketflare.local.json`, carries its own `format: 1` (`SIDECAR_FORMAT`), checked
the same way. Every `pnpm plugin … --json` document and `plugin upgrade`'s `plan.json` open with
`format: 1` (`PLUGIN_JSON_OUTPUT_FORMAT`). 1.0.0's example of each frozen file is in
`tests/config/fixtures/golden/`, and `golden-formats.test.ts` fails when a writer's shape moves.

`pnpm kit:own` (`bin/own.mjs` over `src/upgrade/own-lib.mjs`): `<package>/<file> copy-out [--to
<path>]`, `<package> patch --reason "…" [--kind fix|change]` then `<package> patch --save`,
`<package>|--all eject --reason "…"`, and `<piece> release [--discard]`. With no piece it lists the
records. Every mode prints its plan and writes nothing until `--apply` (the convention of `pnpm
plugin` and `pnpm examples`), `--json` prints the plan as data (`format: 1`), a second run of the
same command is a no-op, and in the kit repository it refuses. Exit codes: 0 planned, applied or
nothing to do; 1 refused (the reason and what to run instead); 2 a usage error. An applied plan
writes its files, the record, the lock's package half, the test tiers (`gate/test-tiers.mjs`,
for patch and eject), formats what it wrote with Biome, and runs `kit:verify`.

An installed plugin's package is owned the same way, by its folder name: `kit:own plugin-orders
patch|eject|release`, `kit:own plugin-orders/src/server.ts copy-out` (home `apps/web/src/own/
plugin-orders/`), the patch at `patches/plugin-orders.patch` and its digest in the lock's
`plugins.orders.patched`. Its shipped bytes come from the tree, the patch, or git; a plugin has no
upgrade mirror yet. A plugin package whose manifest does not hash as the lock says is refused
until `kit:verify` is clean. The app's own plugin has nothing to own (`kit:own` says so).

- **copy-out** copies a public `src/` module to `<home>/own/<package>/<file less src/>`, the
  home being `apps/web/src` for server and shared code, `apps/web/src/ui` for kit-ui,
  `apps/cli/src` for kit-cli, `apps/evals` for kit-evals, `apps/web/tests` for the test kit
  and `apps/web/scripts` for kit-tools, its relative imports rewritten to the package's public
  names, and the app's importers of it pointed at the copy (importers in another workspace are
  refused). `--to` must stay inside the repository and pass through no symlink. An app file that
  imports the module through a barrel (a public entry re-exporting it) keeps the package's
  original; the plan's note names each such file. It refuses a module whose identity matters (a class, a top-level `let`, a top-level
  `Map`/`Set`, a `declare module`/`global`: a second copy would be a second identity), a private
  or kit-internal one, and one importing those, naming patch instead.
- **patch** opens the package (the guard goes silent there); `--save` diffs it against the shipped
  bytes into `patches/<package>.patch` (git's format, `src/upgrade/unified-diff.mjs`; text only,
  a binary change is refused) and records the patched digest in the lock. No edits left deletes
  the patch file.
- **eject** records the package as the app's; a patch file it had is deleted (its edits stay in
  the tree). Ejecting `kit-tools` is allowed, but then `kit:upgrade` will refuse.
- **eject every package** (`--all eject`) ejects every *kit* package, and is leaving the kit.
  Installed plugin packages stay sealed (the plan names them): a plugin is released on its own
  clock by its own author, and ejecting it is a separate choice per plugin. `leftTheKit` asks about
  kit packages only, so an app with plugins installed can still leave the kit. The gate runs every package's tests
  over the app, `kit:verify` says the app has left the kit and checks nothing, and two tools stand
  down by themselves (`leftTheKit` in `src/upgrade/ownership.mjs`, asked with the packages in
  the tree): the guard stops steering scaffold edits but still refuses generated files, and the
  update check stops offering releases. `kit:own` says so in one line. `release` on any one
  package brings both back.
- **release** gives the piece back. A patch's shipped bytes come, offline, from the tree when it
  matches, else the saved patch reversed, else git's index or history (each with the patch
  reversed too), else the upgrade mirror (`.upgrade/<version>/tree/`); with none it refuses, naming how
  to recover. Unsaved edits are refused unless `--discard`. An
  eject is re-sealed as it is when its tree is still the release's; else it is refused with the
  diff, and `release --discard` restores the release's bytes from the same sources and seals it. A copy-out drops the record only: the
  copy stays the app's file.

A 0.x copy's `localEdits` is converted on the first `kit:own` run (any mode, the plan shows it):
an entry inside a package becomes a patch record, opened with no patch file; an entry on scaffold
is dropped, its reason shown, because scaffold needs no record. `kit:own` never writes the lock's
manifest hash, so it cannot leave the lock pointing at a manifest the app does not have.

### `kit:upgrade`

`pnpm kit:upgrade [--to X.Y.Z] [--apply] [--no-fetch]` (`bin/upgrade.mjs` over
`src/upgrade/upgrade-run.mjs`) takes the app from the release it is on to a later one: a plan by
default, written with `--apply`. Exit 0 planned, applied or already there; 1 refused or failed; 2
usage.

1. **Preconditions**, in this order; each refuses with its reason and writes nothing. The upgrade
   refuses only when it cannot act safely: `.rocketflare.json` readable and not of a newer
   format; an app (`app` set) on 1.0.0 or later (a 0.x app replants, `docs/upgrades/README.md`);
   the lock present and readable; a git checkout with a clean tree (untracked files count);
   `.upgrade/` ignored by git; `ownership` and `overrides` well formed; kit-tools not ejected (the
   app owns its upgrader: `pnpm kit:own kit-tools release --apply` gives it back); `kit.repo` set
   and readable; the target a release tag not older than the app's (the same one prints `Already
   on …` and exits 0). An edited kit package is not a refusal: its files are merged (step 4). The
   plan adds one for installed plugins: the target ships a package in a plugin's folder
   (`plugin-clash`). Every refusal the code can print, with its way out, is tabled in
   `/rf-upgrade` step 2.
2. **Fetch** `kit.repo` (the kit's repository, or a mirror carrying its release tags) into
   `.upgrade/kit.git` (a blobless bare mirror). A tag `kit.repo` now names at another commit than
   the mirror holds is refused, naming both (`ls-remote` against the mirror): a release tag never
   moves. A mirror recorded for another URL is refused ("delete it and re-run"). Write the release
   the app is on (its `kit.commit`, else its tag) and the target tag to `.upgrade/<version>/tree/`,
   every path checked (`repo-paths.mjs`: no `..`, no `.git`, not absolute, no backslash or NUL, no
   symlink on the way; a submodule or an unknown git mode is refused). Each tree is checked against
   its own `release.json` (two paths that differ only by case refuse), and the base's manifest must
   hash as the lock records. That proves the download whole, not who made it: releases are not
   signed (signing is planned with the long-term-support versions), so the report names the
   commit.
3. **Hand over.** The target's own `bin/upgrade.mjs` runs from the tree, with
   `KIT_UPGRADE_ROOT=<app root>` and `--no-fetch`; a patched kit-tools runs from a patched copy
   in `.upgrade/<version>/handover/` (a patch that does not apply, or a part outside
   `packages/kit-tools/`, is said, and the release's upgrader runs as released). Only the target's upgrader plans and writes, and the hand-over
   line says so, with the commit and that releases are not signed (`UNSIGNED` in
   `upgrade-run.mjs`). It imports only `node:` modules and relative files, so it runs with no
   `node_modules`.
4. **Plan** (`src/upgrade/upgrade-plan.mjs`), every decision before any write. Kit packages are
   merged per file (`src/upgrade/package-merge.mjs`; `plugin upgrade` uses the same rule): a file
   that hashes as the base release lists it is replaced by the target's; a file the app changed is
   merged three ways (`git merge-file`: the base release's, the app's, the target's) and the clean
   result written; a conflict keeps the app's file as it is, records it in the lock's `held`
   (`{ "<path>": { "base": "<release>", "reason": "" } }`) and writes the merge with its markers
   and the kit's diff to `.upgrade/<version>/diffs/<path>.conflict|.diff`. A held file merges from
   its recorded base (that release's file, read from the mirror and checked against that
   release's `release.json`) at every later upgrade, so each change it missed is offered again;
   its record goes when it takes a release cleanly, and its `reason` is the agent's to fill. A file
   new in the release where the app has its own is kept (the release's beside the report); a file
   the release removes is deleted only when the app left it untouched. A held file whose recorded
   base cannot be read is not merged: the app's file and its record stay, and the report lists a
   `held-base-missing` item. Patched packages: the patch is not re-applied; the app's files
   already hold it, so they are merged as above and the patch file is left as it was. Ejected: untouched, the kit's diff written.
   Copied out: the original's change written as a diff. A package the release removes goes file
   by file, keeping what the app changed. Scaffold: a file whose bytes hash as the lock says (the tiers
   entries and the recorded `overrides` read out) and that the base release, rendered into the
   app (`rename-lib`'s translation, the kit-only stripping, the root version, the tiers, then the
   app's Biome), gives byte for byte is the kit's: the target rendered the same way replaces it.
   Otherwise it is left alone and the kit's diff written: changed by the app, the app's own since
   birth (the rename wrote it, a unit list, the app's guidance), deleted by the app. A file new
   in the release is added unless the app has one there or it belongs to an example (one the app
   removed, or one new in the release). A file the release deletes is deleted only when the app
   left it untouched. Scaffold is never merged. The plan also refuses (each a `code` in the
   report): a release renaming a file by case only (`case-rename`); a path it cannot write as the disk will be once its deletions (which go first) are done: through a
   symlink, a file where a folder must be, a folder in the app, a read-only folder (`path`); and a
   write the app's `.gitignore` hides, which git would neither show nor undo (`ignored-path`).
   **Installed plugins**, first of all: the upgrade never writes a plugin package or its lock row.
   Each one the app has not ejected is put to `comparePluginWithKit(plugin, kit)`
   (`src/upgrade/plugin-compat.mjs`; injected as `planUpgrade`'s `comparePlugin`, or
   `runUpgrade`'s option of the same name): the plugin's id, package, version and, from its
   `plugin.json`, the kit members it `uses`, their `hashes` and `hashesFrom`, against the target
   release's tree. `incompatible`, or a member `removed` or `breaking`, is an item in the report
   (`kind: 'plugin'`, the members named, the ways: `pnpm plugin upgrade`, `kit:own plugin-<id>
   eject`, `pnpm plugin remove`); the upgrade goes ahead. The comparison is the target release's API table
   (`packages/kit-tools/api.json` in its tree) against those hashes. Where it cannot be made (a
   release with no table, a plugin that records no hashes and names nothing the release lacks)
   the comparer answers `cannot-compare`, printed as a `warning:` line by the plan and before an
   apply, never a refusal.
5. **Write**, then run: `pnpm install`; `format` (in-process: the text scaffold files the upgrade
   wrote, formatted in place by the Biome and `biome.json` the install left, the release's, and
   their lock hashes taken again, so a release that moves Biome or its rules writes files the
   gate accepts and the next upgrade finds untouched; the tiers files and the workspace file are
   left out); `plugin-api-doc`, `unit-doors`, `pnpm types`; `drizzle-kit generate --name
   kit-<version, dots as dashes>` (a migration file; no database is touched: run `pnpm db:migrate`
   yourself after), run with no terminal (stdin closed, `CI=1`, stopped after
   `CAPTURE_TIMEOUT_MS`): a question it would ask (a table or column it cannot tell created from
   renamed) or a run stopped as stuck is an item (`migration-prompt`), and each statement of the
   migration it wrote that is not plainly additive (`src/upgrade/destructive-sql.mjs`, the
   replant's allow-list check) is an item (`migration-destructive`); `test-tiers.mjs --write`.
   The first failure stops the run. Every file is written beside itself and renamed into place, the lock last, so a
   run killed part way leaves no half-written file and the old lock, and git undoes the rest. The
   upgrade never runs the gate: its last line says how many items are left and that the gate has
   not run (`/rf-upgrade` defines done: every item settled, every held file with a reason, the
   gate green). `--no-gate` is accepted and does nothing.
6. **Report**: `.upgrade/<version>/report.md` and `report.json` (`format: 1`). The JSON's
   `items` is the contract with the agent: what is left, each with a `kind`, its `files` and the
   diff or conflict to read, held package files first, then plugins, then the other package
   files kept, then scaffold diffs, then copied-out originals, ejected packages, porting-note
   steps and dependencies (`planItems`). The Markdown opens with the count and the held files. One
   section per class, the diffs under `.upgrade/<version>/diffs/`, the porting notes' steps for a person, the
   export changes from the releases' ledgers, the commands with their state, and the undo. First
   of the classes, and printed by the plan before `--apply` is asked for: **Files that run code**
   (`runsCode`), every scaffold file the upgrade replaces, adds, removes or leaves alone with a
   diff that runs without the app importing it, with its trigger; a `package.json` is listed when
   a script's command changed, each shown old and new, a wrangler toml when its `[build]` changed.
   The rules, each with its reason, are one list, `RUNS_CODE_RULES` in `src/upgrade/runs-code.mjs`.
   Absent when the list is empty.

**Undo** is git: the tree was clean, and nothing is written outside it but the ignored
`.upgrade/`, so `git checkout -- . && git clean -fd` (then `pnpm install`) restores it at any point,
a crash between two writes included. The one thing git does not undo is the gate's: its tests
migrate this checkout's test database to the release's schema, and once the gate ran the undo line
says so (`UNDO_TEST_DATABASE`). `.upgrade/<version>/state.json` says where a run got to.
Nothing is committed for the app.

The mirror, all under the git-ignored `.upgrade/`: `kit.git` (the blobless clone; its
`remote.origin.url` is `kit.repo` as written), and per release `<version>/tree/` (the release at
its tag, checked), `<version>/stage/` (where the app's Biome formats a rendered file),
`<version>/handover/packages/kit-tools/` (a patched kit-tools only),
`<version>/diffs/{scaffold,copy-out,eject}/…`, `<version>/report.{md,json}` and
`<version>/state.json`. The report JSON's top-level keys: `format`, `status`
(`plan|refused|writing|applied|failed`), `from`, `to`, `commit`, `refusals`, `runsCode` (`[{path,
rule, trigger, change: replaced|added|removed|leftAlone, scaffold, diff, scripts?, build?}]`),
`packages`
(`swapped`, `added`, `removed`, `patched`, `ejected`), `copyOuts`, `scaffold` (`replaced`,
`added`, `removed`, `changedByApp`, `ownSinceBirth`, `deletedByApp`, `keptRemovedByKit`,
`appFileThere`, `skippedSurface`), `plugins` (`[{id, package, version, status:
compatible|incompatible|cannot-compare|ejected, members, reason}]`), `manifestKeys`, `regenerated`, `dependencies`, `database`,
`exportChanges`, `notes`, `commands`, `writes`, `diffs`, `authentication`, `undo`, `run`.

Fixed in 1.0.0, because an older release's upgrader runs a newer one: the bin path, the
`KIT_UPGRADE_ROOT` hand-over with `--no-fetch`, the mirror layout, the lock's format (the
`plugins` key and its row's fields included), the plugin release manifest's shape, and the report
JSON's fields (added to, never renamed).

### Plugin packages: `plugin add|upgrade|remove`

`bin/plugin.mjs` hands a plugin whose release is a package (`plugin.json` beside `package.json`, no
`rocketflare-plugin.json`) to `src/plugins/package/plugin-package.mjs`; a plugin copied as files
keeps the bin's own path. The library reuses the upgrader's pieces rather than copying them:
`extractTree` (with `prefix`/`into`, the plugin's folder laid out as the app holds it),
`verifyReleaseTree` (with the plugin's reader, and `docs/upgrades/` ignored), `decidePackageFiles`,
`writeProblem`/`notWritable`/`ignoredWrites`, `writeEntry`, `runsCodeEntry`, `pluginLockRow` (with
the scaffold as born) and `lockTextWithPlugin`.

`planPackageAdd`, `planPackageUpgrade` and `planPackageRemove` return a plan holding every write's
bytes, nothing written; `applyPackagePlan` writes them deletes-first, records last, then runs the
commands through an injected runner. Exit codes: 1 a release or path problem, 6 the API table, 7 a
path already there (`exitOf`). Tests: `tests/config/plugin-package-commands.test.ts` over
`fixtures/plugin-repo.ts` (a plugin repository with three releases and an app to install into).

Fixed at 1.0.0 with the lock: a package plugin's surface carries `package`, its package name `@rocketflare/plugin-<id>`, and its
`anchor` is the package's `plugin.json`; its lock row's `scaffold` maps each scaffold file to
the hash of the bytes written in this app (translated and formatted); the barrel line for a
subpath it exports is `@rocketflare/plugin-<id>/<subpath>` (`server`, `ui`, `contracts`, `schema`,
`worker`, `cli`); and a source is a package by the manifest rule above.

### The tree lock

`src/upgrade/tree-lock.mjs` is the one lock every command that writes the checkout takes:
`bin/plugin.mjs` (`add|upgrade|remove` with `--apply` or `--continue`), `bin/plugin-convert.mjs`,
`bin/upgrade.mjs` and `bin/own.mjs` with `--apply`, and `bin/rename.mjs` (not `--dry-run`).
`takeTreeLock(root, command)` creates `.upgrade/tree.lock` exclusively with the pid, the command
and the start time, or throws `TreeLockBusy` naming the holder; a lock whose pid is gone is taken
over with a `note:` line. It is released on exit and on SIGINT, SIGTERM and SIGHUP, and its
children (the handed-over upgrader, a plugin command a rename runs) inherit it through
`RF_TREE_LOCK_PID`. Fixed at 1.0.0: the file's place, the refusal naming the holder (exit 1) and
the take-over line. Tests: `tests/config/tree-lock.test.ts` (real processes: two at once, a stale
pid, SIGTERM and SIGKILL).

## Where a new thing goes

- **A new command:** `bin/<name>.mjs` (or `.ts`, run with `tsx`), a few lines over a library in
  the `src/` folder of its concern; a pnpm script that runs it, under the same name; a row in the
  table above (the kit-only `package-readmes` test checks the table against `bin/`).
- **A new way to own a piece:** a mode in `src/upgrade/own-lib.mjs` (its plan, then the apply),
  its record shape in `src/upgrade/ownership.mjs`, the guard's and `kit:verify`'s wording, which
  name its command, and what an upgrade does with it (`src/upgrade/upgrade-plan.mjs`).
- **A new kind of file that runs code** (the report's first section): a rule in
  `RUNS_CODE_RULES` (`src/upgrade/runs-code.mjs`) with its paths, trigger and reason, and a case in
  `tests/config/upgrade-runs-code.test.ts`.
- **A new class of file an upgrade treats apart:** a decision in `planScaffold`
  (`src/upgrade/upgrade-plan.mjs`), a section in `src/upgrade/upgrade-report.mjs`, and a case in
  `tests/config/upgrade-*.test.ts`. A new generated file goes in `GENERATED_FILES`
  (`src/upgrade/release-manifest.mjs`) and its command in `upgradeCommands`.
- **A helper several commands share:** the module of its concern under `src/`; exported only when
  the app or another kit package imports it, under `internal/` when only the kit does.
- **Anything a deployed Worker or the browser runs:** not here. That is a server or UI package.

## Rules you must not break

- **Node only, and never in a bundle.** No Worker, UI or plugin runtime code imports kit-tools.
- **No working-directory assumptions.** A path is built from the file's own place or the
  repository root, never from `process.cwd()`.
- **No secret in output.** Provisioning prints through `redact()` (`src/provision/redact.ts`); a
  token is read from the environment or the web app's git-ignored `.provision.env`, never echoed.
- **One command per script, at a fixed path.** A command is renamed only with its script, and
  `bin/` holds nothing but commands and their types.

## Testing it

The package's tests live in it, under `tests/<project>/`, and run in the web app's vitest
projects (`api`, `ui`, `config`): the app is their host. A test reaches its own package by a
relative path (its private modules included), another kit package by name (a public or
`internal/` entry, never a relative path out), the test kit by `@rocketflare/kit-testkit/…`, and
the app's shell by `@/…`. `devDependencies` names the kit packages the tests import beyond the
package's own dependencies. In the kit repository,
`apps/web/tests/kit-only/kit-package-manifests.test.ts` holds that list and
`apps/web/tests/kit-only/test-imports.test.ts` the import rule. The API tests need the test
database (`pnpm test` starts it).

`tests/config/` (the gate and its `--changed` selection, provisioning, the rename,
the bootstrap, the plugin tool, the package boundary, `kit:verify`, `kit:own` and `kit:upgrade`,
the last over git fixtures in `tests/config/fixtures/upgrade-kit.ts`) and `tests/api/` (the database roles,
the seed's features). They ship with the copy, as the package does. The kit repository's
tests of its maintainer tooling (the release, the codemods, the ledger, the kit manifest) stay
in `apps/web/tests/kit-only/`, which a copy never has.

In the kit repository every package's tests run in `pnpm test` and the gate. In an app, a
sealed package's tests are not collected: they ran when the kit released it. They join the
app's gate once the app patches or ejects the package (`.rocketflare.json` `ownership`,
`docs/CONCEPTS.md` §13). To run them over an
app anyway: `TEST_SEALED_PACKAGES=kit-tools pnpm test api config packages/kit-tools/tests` (`all` names every
package); a host test of a unit the app removed can then fail.
`@rocketflare/kit-tools/gate/test-tiers` answers which packages run.

- All of them: `pnpm test api config packages/kit-tools/tests`.
- One file: `pnpm test config packages/kit-tools/tests/config/gate-changed.test.ts`.
- The kit's maintainer tests (kit repository only): `pnpm test kit-only`.
- The package alone: `pnpm --filter @rocketflare/kit-tools typecheck`.
