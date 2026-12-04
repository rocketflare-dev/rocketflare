# @rocketflare/kit-tools

The tooling a copy of the kit runs: one command per pnpm script in `bin/`, and the libraries those
commands share in `src/`. The gate and the test run, the bootstrap and the rename, the edit guard
the agent hooks call, installing and checking plugins, the database migrator and roles, the
provisioning of a deployment, the seed, the design tools and the local dev stack.

**Not here:** the app's own entries, which hand kit-tools what only the app knows (its database
over its whole schema, its units, its brand): `apps/web/scripts/seed.ts`,
`apps/web/scripts/agent-replay.ts`, `apps/web/scripts/tool-egress.ts`. The kit repository's own
maintainer tooling (the release cutter, the ledger, the boundary check, the codemod, the nudges)
stays under `scripts/` and never reaches a copy. Also under `scripts/`, and in every copy:
`scripts/upgrade.mjs` with its one library, `scripts/lib/replant.mjs` — the refuser a 0.x copy's
`kit:upgrade` hands its run to, and a 1.x copy's `kit:upgrade` until the 1.x upgrader ships here.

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
| `guard/` | the edit guard the agent hooks run: its tiers, rules and advice |
| `plugins/` | installing, checking and removing units: the plugin library and its checks (shape, order, surface, dev wiring), the rules a unit’s source keeps (boundaries, binding reads, thin routes and pages), and the examples |
| `provision/` | creating what a deployment needs: Cloudflare resources and DNS, Neon, Resend, R2 uploads, tokens and secrets, the toml patches |
| `repository/` | reading and writing the checkout: the manifest, where kit files and sources are, what a module exports, git, a path that came from elsewhere, the small JSON, TOML and YAML readers |
| `seed/` | the seed library the app’s `apps/web/scripts/seed.ts` hands its database and units to: demo data, features, run events |
| `setup/` | a new checkout: the bootstrap’s steps, its prerequisites, the rename, the local dev ports and the Workers AI switch |
| `upgrade/` | the update check, the release manifest, the lock file and `kit:verify`, the upgrade library the other commands share (release notes, globs, the rename’s kit-only stripping) and the guidance split |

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
| `bin/db-roles.ts` | `pnpm db:roles`, and the role and grant phases of `db:migrate` and `db:migrate:ci` |
| `bin/deployer.mjs` | the deploy workflow's external-deployer path |
| `bin/design-docs.mjs` | `pnpm design:docs` |
| `bin/design-lint.mjs` | `pnpm design:lint` |
| `bin/detach.sh` | `install.sh`, `/rf-start` and `/rf-setup`: a fresh clone detached from the kit's history |
| `bin/dev-db.mjs` | `pnpm dev:db:up`, `dev:db:down`, `dev:db:status`, and `dev:api`'s environment |
| `bin/dev-server.mjs` | `pnpm dev`, `dev:stop`, `dev:status` |
| `bin/examples.mjs` | `pnpm examples` |
| `bin/gate.mjs` | `pnpm gate` |
| `bin/guard.mjs` | the Claude Code hooks in `.claude/settings.json` |
| `bin/migrate.ts` | the migration step of `db:migrate` and `db:migrate:ci`: the app's migrations, then the SQL supplements its schema barrel exports, on every run |
| `bin/plugin-api-doc.mjs` | after a change to the plugin surface; CI runs it with a diff check |
| `bin/plugin-builds.mjs` | `build:ui`, after the UI bundle check |
| `bin/plugin.mjs` | `pnpm plugin` |
| `bin/provision.ts` | `pnpm provision` |
| `bin/release-check.mjs` | the deploy workflow (`--deployable`, `--gated`, `--tag`) and the kit's CI (`--unreleased`) |
| `bin/rename.mjs` | `/rf-adapt`: a fresh copy renamed to the app |
| `bin/security-sandbox.mjs` | `pnpm security:sandbox` |
| `bin/test-db-connection.ts` | `pnpm db:check` |
| `bin/test-db-prune.ts` | `pnpm test:db:prune` |
| `bin/test.mjs` | `pnpm test`, and every `test:*` script of the web app |
| `bin/test-tiers.mjs` | after a hand edit to `.rocketflare.json` `ownership`: which packages' tests run, and `--write` rewrites the tsconfig includes and Biome's skip list to match |
| `bin/tunnel-dev.mjs` | `pnpm dev:tunnel`, as cfld's child |
| `bin/unit-doors.mjs` | after a unit's published functions change; a removal recipe runs it |
| `bin/update-check.mjs` | the `SessionStart` hook: a newer kit release, once per session |
| `bin/verify.mjs` | `pnpm kit:verify`, the gate's first step: the sealed packages against `release.json` |
| `bin/wrangler-dev.mjs` | `pnpm dev:api` |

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
and `src/brand.ts`, never from a literal. The rename never touches a sealed package
(`packages/kit-*`, `SEALED_PACKAGE_PATH` in `src/setup/internal/rename-lib.mjs`): every app holds
the same bytes, under the kit's own names.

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
`.rocketflare.json` `ownership` records a patch), and the sha256 of every scaffold file as born
(every file outside the sealed packages, less `.rocketflare.json`, the lock, `pnpm-lock.yaml`,
`apps/web/migrations/` and `patches/`). The rename writes it; `kit:verify --save` rewrites its
package half. Both formats carry `format: 1`; a reader keeps keys it does not know and refuses a
newer format. One module reads and writes both: `src/upgrade/release-manifest.mjs`.

`pnpm kit:verify` (`src/upgrade/verify-lib.mjs`) runs four checks: (1) a sealed package's files
are the release's bytes, none changed, missing or added; (2) a patched package is the release plus
`patches/<package>.patch`, applied in memory (`src/upgrade/unified-diff.mjs`); (3) an ejected
package is the app's and is skipped; (4) `pnpm-lock.yaml` resolves each sealed package's
dependencies to the release's versions, except a name the app overrides. It exits 0 when clean, 1
on a difference (naming each file and the ways out: undo it, copy the file out, record a patch, or
eject the package), and 2 when it cannot verify (no manifest, a newer format, or line endings git
rewrote). `--json` prints the report; `--save` records the tree in the lock. It needs no git:
without it, it walks the folders.

## Where a new thing goes

- **A new command:** `bin/<name>.mjs` (or `.ts`, run with `tsx`), a few lines over a library in
  the `src/` folder of its concern; a pnpm script that runs it, under the same name; a row in the
  table above (the kit-only `package-readmes` test checks the table against `bin/`).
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
package's own dependencies (`tests/kit-only/kit-package-manifests.test.ts`);
`tests/kit-only/test-imports.test.ts` holds the import rule. The API tests need the test
database (`pnpm test` starts it).

`tests/config/` (58 files: the gate and its `--changed` selection, provisioning, the rename,
the bootstrap, the plugin tool, the package boundary) and `tests/api/` (3: the database roles,
the seed's features). They ship with the copy, as the package does. The kit repository's
tests of its maintainer tooling (the release, the codemods, the ledger, the kit manifest) stay
in `apps/web/tests/kit-only/`, which a copy never has.

In the kit repository every package's tests run in `pnpm test` and the gate. In an app this
package is sealed until the app patches or ejects it (`.rocketflare.json` `ownership`), and
until then its tests are not collected: they ran when the kit released it. To run them over an
app anyway: `TEST_SEALED_PACKAGES=kit-tools pnpm test api config packages/kit-tools/tests` (`all` names every
package); a host test of a unit the app removed can then fail. Which packages run is
`@rocketflare/kit-tools/gate/test-tiers`'s answer.

- All of them: `pnpm test api config packages/kit-tools/tests`.
- One file: `pnpm test config packages/kit-tools/tests/config/gate-changed.test.ts`.
- The kit's maintainer tests (kit repository only): `pnpm test kit-only`.
- The package alone: `pnpm --filter @rocketflare/kit-tools typecheck`.
