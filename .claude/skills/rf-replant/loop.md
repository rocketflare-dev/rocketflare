# The item loop: each kind, and the evidence each rung needs

`next` prints one item, or with `--all` a kind of item as rows; this file says how to work them.
Every item ends with `done` (one) or `done --batch` (many, a commit each), or is closed by rule by
`next` itself; nothing is committed any other way.

## A kind at a time

1. `next <wt> --kind <kind> --all` (or `--all` for every kind). Rows closed by rule are printed
   first: read them. The database item (`carry:migrations:generate`) has a section of its own:
   when it says to do it first, work it right after the carry leftovers and before any batch of
   kit code, because later `done` runs need 1.0's columns (**The database** below).
2. Decide each row from its "proposed" column and its texts on disk; open `next --id <id>` only for
   a row that does not settle it (an edit to kit code, a test reconcile, a `plugin-convert-left`,
   a conflict).
3. Make the changes for the decided items, prove them (the acceptance below), then write the
   decisions file (outside the worktree, e.g. `/tmp/replant-<kind>.json`):

   ```json
   [
     { "id": "carry:config:apps/web/package.json:dependencies.@fontsource-variable/inter:removed",
       "note": "removed as the app did: it self-hosts its own face" },
     { "id": "private-5db7d17d9e", "nothing": true, "note": "the test file was dropped by former-kit" },
     { "id": "edited-3b6fd4542c", "rung": "edit", "note": "a 403 organisation key sends no org_id",
       "files": ["apps/web/tests/config/provision-neon-org-key.test.ts"] }
   ]
   ```

   `"files"` names a changed file outside the item's own paths, and any decision may give it: a
   seam or a move, an edit whose test is elsewhere, a `plugin-check` fix in a file it does not
   list, a scaffold edit whose change landed in a kit package. A declared file counts as the
   item's own, so a decision whose change is only there closes. A path ending in `/` covers the files under it, when it is inside the item's own paths or a package's (`packages/<name>/`); a wider folder is refused. Without it, a file no decision's item
   names refuses the batch. A `"nothing": true` decision never claims a file another decision
   changed. Keep a batch to one kind of item: each decision is its own commit either way.

4. `done <wt> --batch <file>`. A refusal commits nothing and names the items: fix those, or take
   them out of the batch and work them alone.

What the rules close by themselves (`next`, never silently): a dependency range the app moved
within its major while 1.0 kept its own (`range-kept`); an import item whose file is gone or no
longer holds its specifier, followed through a move (`import-gone`); the `.dev.vars` leftover of
an app that has none (`no-dev-vars`). A major bump, a removed dependency, a lint or format tool
(Biome, TypeScript) whose 1.0 range is below the app's floor, or a moved file that still imports
it stays an item. A lint or format tool's item is never closed by keeping 1.0's lower range:
pin it to the version the app's lockfile ran (`~2.6.6` or exactly `2.6.6`, never a caret: `^2.6.6`
installs the newest patch, whose lint can differ), run `pnpm install`, and commit `pnpm-lock.yaml`
with the item. Its `done` lints the whole tree with the gate's flags, not only the changed files.
The order `next` uses (phases, carry leftovers, the database unless an item edits a kit table,
the imports with the edits they depend on, scaffold edits, package edits, tests, guidance, main's
later commits, the database when it waited) is explained at the top of
`scripts/replant/next-lib.mjs` in the kit. One rule cuts across it: a plugin item that leaves a
package whose modules do not load (a `plugin-convert-left` other than a self-path, a
`plugin-rewrite`, a plugin not converted or added yet) comes before the first item whose `done`
runs tests, because every test that reaches the app's units fails on it until it is settled.
Whether a `done` runs tests is one rule for every kind, the paths `done` selects tests by (a
package file, a role file, a scaffold route, a stylesheet): so the carry leftovers that touch a
stylesheet (the theme's, whose `done` runs the theme floors) wait after the database item and the
plugin items, in a `next --all` section of their own (`carry-leftover, runs tests`).
When a `done` test run still fails only because another open item's file does not load (a
transform error, a module it could not load or resolve), `done` attributes the failure to that
item and records it as `--tests-failing` would.

Once every step has run, `next` reads the replanted tree once for code 1.0 reads the same but
draws or counts differently, an item each (`behaviour-*`, among the plugin items): a `navBadges`
source with no `count` reader (1.0 reads `pagination.total`, so a 0.x `{ count }` route shows no
badge: declare `count` from the route's zod contract); a badge or rows source keyed under a kit
query root such as `agent-run` (1.0 refuses it with `NavSourceError` at assembly); and the app's
nav groups with an `action` or a `section`, which 1.0 draws differently (tell the person; the
owner chose 1.0's look). An item whose text runs into a known 1.0 change shows it as
"1.0 changed: …" (the email-domain fence's `email_domain_not_allowed` and `hd` claim).

## Proving an item

Before `done`, run the acceptance `next` printed, narrowest first:

- `pnpm typecheck`: no error in the files this item touched. Errors in files of items not done
  yet are expected; say so in your summary, do not fix them in this item.
- The one test that covers the change: `pnpm test api|ui|config <file>`. It needs the test
  database up: the shared test server on the app's test port (:5433 unless `test-ports` moved
  it), which any earlier full `pnpm test` starts, or reuses when another checkout's containers
  already hold the port. Never `pnpm test:db:up`: it starts this checkout's own containers and
  fails when the port is held. An edited package's own tests run the same way, with the path under
  `packages/<folder>/tests/` and `TEST_KIT_PACKAGES=<folder>`, the package's folder name:
  `kit-core` for a kit package, `plugin-<id>` for an installed (published) plugin's. An app-owned
  plugin package's tests are the app's own, always collected: no variable (the runner refuses to
  name one).
- A test that fails for a change of an item already closed belongs to that change: fix the test
  only when it is this item's test file (and say which earlier item it follows); otherwise set
  this item aside (`--deferred`) and take that test's item.
- The database item comes early when it can. With no open item editing a kit table (a column the
  app added to one of the kit's tables) or a published plugin's (a `plugin-edit` of its schema, a
  `plugin-tables` finding: generated before those, the migration drops the app's columns), `next` serves it right after the carry leftovers: the
  migration is already the one the app ends with, and every later `done` runs its kit tests on
  1.0's schema. A later item that changes a table generates again in that item. While an item
  edits a kit table, the database item stays last, and until it the test database is built from
  the carried 0.x migrations: a kit test that reads a column 1.0 added (`actor_kind`, a run's
  subject) fails. Close an item whose `done` fails only on that with `--tests-failing
  "carry:migrations:generate: …"`; `finish`'s gate runs those tests again. Never generate a
  provisional migration inside another item: `done` would commit it.
- **`done` runs the kit tests your change touches**, before it commits: the tests of a package
  the item edits, the roles suites, the roles table and the edited packages' role pins for a role cell (a line about
  roles in `src/kit.ts`, `APP_ROLES`), the route conformance suite and those pins for a scaffold route, the theme floors
  for a stylesheet. The api suites need the shared test database up (above). When one fails,
  carry its intent where it belongs:
  - a package's own test pins the kit's behaviour and may pin something the app changed elsewhere
    (a scaffold route, its `appConfig` slice; not a role cell: package tests run under the kit's
    default cells by rule): carry the intent into that package's edit (a role pin re-recorded
    only for the answers the app changed);
  - a route conformance case the app no longer meets on purpose is waived, that one case, never
    the suite: add `'<contract> <case id>': '<what the app changed and why>'` to the host's
    `waive` in `route-conformance.test.ts` (the keys: `packages/kit-testkit/ROUTE-CASES.md`);
    every other case keeps running. A `permission` case takes `{ reason, replacedBy: '<the app
    test proving the new rule, naming the case key>' }`. An `authentication` or
    `tenant-isolation` case (every `:sign-in` / `:session-only` case among them) cannot be
    waived: the route keeps that behaviour, so carry the app's change some other way, or stop
    and ask the person;
  - the roles table fails after a role cell changed: regenerate it in this item (`pnpm web
    roles:table`);
  - a failure that waits on another open item's change (a package test that needs the app slice
    a later item adds): close with `--tests-failing "<that item, and why>"`. The commit and the
    report say so, and `finish`'s gate runs it again. In a batch, give it on one decision: it
    covers every decision the same failing test is attributed to.
- A nav item or badge: a UI test that renders the shell (a key the shell refuses fails only
  there).
- A carried theme can fail 1.0's contrast floors (`tests/ui/kit-tokens.test.ts`): the theme carry
  is not an item, so run them after it.

`done` itself checks what is mechanical: something changed (or `--nothing`), the rung, Biome on
the changed files (with the gate's flags, so a warning refuses it as it fails the gate), the kit
tests above; `done --batch` checks each decision the same way, Biome
and the kit tests once over the union. It
also regenerates the units' `apps/web/src/units/public-functions.json` at every close (and
`finish` once more), so no item leaves it behind.

## Each kind

**`phase`**: run the command it prints as a plan, show the person, then `--apply`. The rewrite's
item (`phase:rewrite`) is its writes, already made: read `git status` and `git diff`, then close it.
Do not fix what the rewriter reported in this item; each finding is an item of its own.

**`former-kit`**: one item listing the app's files at a path an earlier kit release had and
removed before the pin (old tests, provisioning helpers an old upgrade never deleted). They were
carried as the app's, so nothing is lost yet. `git rm` the ones that are the kit's leftovers (the
item's source says, per file, the last release that had it and whether the text is one a release
had); keep any the app made its own and say so in `--note`. A dropped file's import items close with
it: `done` closes every open import item whose file its change deletes, in the same commit, and
names them. One given in the same batch with `"nothing": true` passes too.

**`carry-leftover`**: what a mechanical carry could not decide (the brand carry is no item: it
keeps the app's own doc comment on `ui/brand/BrandMark.tsx`, or a neutral one, so leave it). Read
its description and detail; the proposal file, when there is one, is beside the state. `.dev.vars` is git-ignored: copying it
in (the user name changed) is the change, and it is never printed or committed. The tomls keep
every one of the app's `[vars]` values; a `crons:` leftover is a cron 1.0's toml declares that the
app had moved (the kit's sweep at :16, which kit-agents schedules on): it was put back
beside the app's own, so `--nothing` unless the app's reason needs a package edit. `test-ports`: the app's
test ports were kept in the compose file and `.env.test`; name them in the app's own `CLAUDE.md`,
since the kit's guidance says :5433.

**`import-*`** (the rewriter's findings, in the copy's own code):
- `app-added-to-kit-module`: the copy added a name to a kit file and imports it from there. It is
  worked right after the package edit that added it (rung 3, move): create the app file the item
  names, move the symbol, point the import at it, and close both with `--also`. When the kit
  file's own code uses the name (a helper of the copy's edit to it, such as the chat's
  `isAppPath`), the item names no app file: the name goes with the edit into the package file 1.0
  keeps the module as, exported, and the import points at that module's public entry (the item's
  candidate). (A name a kit barrel only re-exported from the app's own module is no item: the
  rewriter imports it from that module.)
- `internal`, `private`, `gone`: the kit module is not public in 1.0. Find the public module that
  exports the same thing (`docs/KIT-API.md`), or the seam that replaced it; never import a
  package's internals. For a known helper the item names its "public form" (`claimStep` →
  `runAgent` from `@testkit/integration`, `enqueueJob` → `ctx.enqueue`, `searchChunks` →
  `searchKnowledge`, `fullAccessScope` → `ctx.scope`, `allTables` → `allTables(ctx.db)` from
  `@rocketflare/kit-sdk/db`, `extensions` → `extensions(ctx, key)` from
  `@rocketflare/kit-sdk/units`; `scripts/replant/public-forms.mjs` in the kit).
- `moved`: the kit file moved whole to a place no package entry exports (a script into a
  package's `bin/`); the item names the new path. Import it from there by path, as 1.0's own tests
  do.
- `signature`: the name is 1.0's, but this file was written against the copy's form of it: a
  name the copy added to a kit module that 1.0 now ships itself (a test helper the test kit took
  over), or a kit declaration whose signature the copy changed (an options type it widened, a
  parameter it added; through a kit barrel too, as the evals' `agentHarness` is imported). The
  item names 1.0's entry: import from it and fit the calls to 1.0's signature. The edit item for
  the kit file may close as obsolete; these callers are still this item's change.
- `ambiguous-split`, `unresolved`, `collision`: the candidates are listed; read each and choose.
- `mock-of-sealed`: a test mocks a module that is inside a package now; mock the public module it
  imports.

**`edit-scaffold`**: the app's own file in 1.0. Read the proposal (a three-way merge of the kit at
the pin, the copy, and 1.0) against the 1.0 file. A clean merge is usually right: copy it over.
A conflict is marked `<<<<<<<`: keep both intents by hand. Only when the app's change added or
changed an import, `rewrite --also <file> --apply` (1.0's own imports in it are right already).
Close with `--rung scaffold`.

**`edit-sealed`**: the ladder (below). Read the copy's diff and the 1.0 file before choosing. An
edit the copy recorded in `localEdits` is this one item, with the recorded reason printed.

**`edit-gone`**: 1.0 retired the file. Find where its job went (`seams.md`, `docs/CONCEPTS.md`),
then the same ladder from rung 1.

**`test-*`**: the copy changed a kit test, or its own test needs a home.
- `test-reconcile`, `test-with-edit`: the three texts are beside the state. Diff the kit at the pin
  with the copy for the app's intent, the pin with 1.0 for what moved. The recommended way: take
  1.0's test whole, unchanged, and put the app's additions in a test of its own beside it,
  `<name>.app.test.ts`; when the app changed what 1.0's test asserts, carry that change into 1.0's
  test instead (never by widening it). A test linked to an edit is closed with that edit
  (`--also`).
- `test-decide`, `test-remainder`, `test-deleted-returns`: the kit's test of something the app
  changed. The intent stays, in an app test (`apps/web/tests/`), never in a package's tests.
- `test-helpers`, `test-own`, `test-extracted`: the copy's helper or test file; its imports go to
  the test kit (`@testkit/*`, `@rocketflare/kit-testkit/fixtures/*`).
- Never remove an assertion, skip a test, or widen what it accepts. If the app's intent cannot
  hold in 1.0, ask the owner.

**`guidance-skill-edit`**: text the copy added to a kit skill (`rf-*`), parked in
`docs/app/kit-edits/`. It is no longer loaded: 1.0 replaces kit skills whole and has no slot to
extend one, so an agent running that skill does not see it. Read it first: a rule an agent must
follow (a warning, a limit, a "never") goes where every session reads it, the app's own
`CLAUDE.md` (a section naming the skill) or a rule in `.claude/rules/app/`; a whole procedure
becomes a skill of the app's own (not `rf-*`). Then delete the parked file.

**`guidance-*`**: the copy's own text in CLAUDE.md, rules, docs or skills. The guidance step put
it in its 1.0 home; settle what it could not (a section 1.0 rewrote, a file over its size).
`node .claude/skills/rf-agent-docs/check.mjs --quiet` must pass. The guidance step ran before the
code moved: every own path in the app's text (a rule's `paths:`, a skill's steps, CLAUDE.md's
sections) still names its 0.x place. Re-point each at where the code is now (a domain's folder);
only a rule's globs fail the check, a path in prose does not.

**`plugin-*`**: what the plugins step left. `plugin-edit`: the app's change to a published
plugin, to re-make on the package file the item names (its second path, after the 0.x one, so a
batch decision on it owns that file; a direct edit: `pnpm plugin upgrade` merges it from then on)
or in its scaffold (the app's); a file the app added goes to its own code or is dropped.
`plugin-check`: what `pnpm plugin check <id>` failed on. A typecheck failure is split by file: the
item's paths are the files with errors that no other open item holds, and the errors in another
item's files are printed on that item (`next --id`), settled with its change. An error in another
plugin package's file (a package's `tsc` reaches into a dependency's sources) is that package's
item, never the importer's; once a change to a plugin package closes, `done` typechecks the
packages that import it again and opens a `plugin-check` item for each importer's own errors. Close it when
`plugin check` no longer reports its files; a fix elsewhere goes in `"files"`. After a fix to an
app-owned package, regenerate its manifest, `pnpm plugin export packages/plugin-<id>` (the command
`plugin check` and `plugin export --check` name), and commit `plugin.json` and `release.json`
with the fix (in `"files"` when the item's paths do not hold them). A changed signature in one
app-owned package reaches the packages that import it. Working alone, run plain `pnpm plugin
check` (every package) before closing. A sub-agent working one package (SKILL.md) leaves the
importers alone, as its brief says: the main loop runs plain `pnpm plugin check` once the
sub-agent returns, and `done` has already opened a `plugin-check` item for each importer's own
errors. `plugin-convert`, `plugin-convert-left`,
`plugin-add`: run or finish 1.0's plugin command as the item says, then `pnpm plugin check <id>`.
`plugin convert` puts a Node-only file of the plugin's `scripts/` at
`packages/plugin-<id>/scripts/`, outside `src/`; an import it could not re-point there is a
`plugin-convert-left` naming the script (point it at a module of the package, or keep the script
in the app's own `scripts/`). A `plugin-convert-left` of a 0.x module 1.0 has no more
(`@/plugins/api/peers`) lists the public forms of its names as candidates (`allTables(ctx.db)`
from `@rocketflare/kit-sdk/db`, `extensions(ctx, key)` from `@rocketflare/kit-sdk/units`; in a
test, `makeJobCtx({ db, unit }).units` from `@rocketflare/kit-testkit/unit`). A `self-path` one
(`import.meta.dirname`): the file is shallower in the package than it was in the tree, so re-count
each `../` from its new place; `next --id` names the target each relative path resolved to before.
Prove the new count without running a script that writes outside its package (the app's dataset,
its migrations): print what the path resolves to from the script's folder (`node -e
"console.log(require('node:path').resolve('<the script's folder>', '<the new relative path>'))"`)
and compare it with the target `next --id` names. A test guarded by `skipIf(!existsSync(dir))`
goes dark at a wrong depth instead of failing: check that it ran.

`import.meta.env` in a package's `src/` does not typecheck when the package's `tsconfig.json`
loads no Vite types (`"types": []`, as every kit package has). Do as the kit does: the app reads
the value in its scaffold (`import.meta.env.DEV` in `App.tsx`) and passes it in (kit-ui's mount
takes `dev`). An app-owned package only ever built through Vite may instead add `vite/client` to
its tsconfig's `types` and `vite` to its `devDependencies`.

An app-owned plugin package may depend on `@rocketflare/shared` (`"@rocketflare/shared":
"workspace:*"` in its `package.json`): the package-boundary lint bans only the app's aliases
(`@/`, `@testkit/`) and relative paths out of the package, and `plugin check` reports no crossing
for it. A published plugin never does: its contracts are its own `contracts` entry
(`docs/plugin-api.md`). A helper several of the app's own plugins share stays in
`packages/shared/src/`, or goes into the lowest plugin of their `requires` chain, exported
through its `./public` entry.
`plugin-unresolved`: give the clone or `--own <id>`, and run `plugins --apply` again. When the
plugins step asks for `pnpm install`, run it and commit `pnpm-lock.yaml`.

**`main-*`**: a commit on the app's main since the branch point (`refresh <worktree> --apply`
lists them; run it whenever the app's main moves). Read it in the worktree, which shares the
app's objects (`git show <sha> -- <path>`). Own code takes it as a patch where it is now: `next`
names that place when the rewrite or an item moved the file, with the patch re-pointed (`git show
… | sed … | git apply --3way`); then `rewrite --also` if it added imports. A kit file goes down
the ladder like any edit.

**The database** (`carry:migrations:generate`: right after the carry leftovers, or last while an
item edits a kit table; the item says which): `pnpm db:generate --name replant`,
then `db-check … --remove-superseded`. A statement it refuses is destructive: the owner decides,
and their reason goes in `<n>_replant.explained.json`. Nothing runs against a real database.

## The ladder: evidence for each rung

Take the first rung the evidence supports; write that evidence in your summary and the note.

1. **obsolete**: 1.0 does what the edit did. `next` counts the edit's lines found in the 1.0 file;
   that is a hint, not proof. It also names a 1.0 API that does what a known 0.x edit did
   ("obsolete: use …", `scripts/replant/known-obsolete.mjs` in the kit) where the lines differ;
   check it covers this edit's purpose. Show the 1.0 lines that do it. Behaviour, not text: a fix made
   differently in 1.0 is obsolete too. Close with `--rung obsolete --nothing`; the one change
   obsolete may make is deleting the app's own copies of kit tests that 1.0's tests cover.
2. **seam**: a row of [seams.md](seams.md) does what the edit did, without touching the package.
   Check the seam's scope: `NO_INDEX` skips public sites where a hand-added header did not, for
   instance; say so in the note when it differs.
3. **move**: the edit only added the app's own code (a function, a constant, a type) and changed
   nothing of the kit's. Move it to the app file `next` names and point every import at it. When
   the importer is a domain's (`apps/web/src/<domain>/`), the file goes inside that domain: a
   domain imports only its own folder, the kit-sdk entries and other domains' `public.ts`, and
   `pnpm test config apps/web/tests/config/units.test.ts` fails otherwise. The rewriter names
   that place itself (a contract in `packages/shared/src/<domain>/`), and an own file it moves out
   of a folder 1.0 emptied (or kept fewer than one in ten of its kit files, `EMPTIED_SHARE`) lands in the domain when one domain alone imports it. A seam or move
   close touches other files than the item's: `done` takes it.
4. **edit**: everything else that changes the kit's behaviour. Make the edit to the package file
   directly: no command and no record (`pnpm kit:verify` lists it; every later upgrade merges the
   release's changes into it). Say in the note what the app changed and why; when the edit fixes
   a kit bug, say so: the owner should report it upstream. An edit so wide it reshapes the package
   (tens of files) is the owner's call: close with `--owner` and the question.

## Asking the owner

`done <worktree> <id> --owner "<question>"` with nothing uncommitted. One question per item,
answerable with a choice, naming the evidence: "kit-agents' run scheduler edit has no seam and is
40 files wide: edit kit-agents that far, or drop the behaviour?" When the answer comes,
`next --id <id>` takes the item back.
