# The item loop: each kind, and the evidence each rung needs

`next` prints one item; this file says how to work it. Every item ends with `done`, which commits
it; nothing is committed any other way. The order `next` uses (phases, carry leftovers, the
imports with the edits they depend on, scaffold edits, sealed edits, tests, guidance, main's later
commits, the database) is explained at the top of `scripts/replant/next-lib.mjs` in the kit.

## Proving an item

Before `done`, run the acceptance `next` printed, narrowest first:

- `pnpm typecheck`: no error in the files this item touched. Errors in files of items not done
  yet are expected; say so in your summary, do not fix them in this item.
- The one test that covers the change: `pnpm test api|ui|config <file>` (the test database must be
  up: `pnpm test:db:up`). A patched package's own tests run the same way, with the path under
  `packages/<package>/tests/`.
- A test that fails for a change of an item already closed belongs to that change: fix the test
  only when it is this item's test file (and say which earlier item it follows); otherwise set
  this item aside (`--deferred`) and take that test's item.
- Until the database item, the test database is built from the app's carried 0.x migrations: a
  test that reads a column 1.0 added (`actor_kind`, an agent run's subject) answers 500. Run
  `pnpm db:generate --name replant` early when that blocks an item's test (the database item
  then checks and commits it).
- **The first patch of a package brings all its tests into the gate.** They pin the kit's
  behaviour; one may pin something the app changed elsewhere (a scaffold route, its `appConfig`
  slice; not a role cell: package tests run under the kit's default cells by rule). Right after `kit:own <package> patch --apply`, run the
  package's tests (`pnpm test api|config packages/<package>/tests`), and carry each failure's
  intent into that package's patch (a role pin re-recorded only for the answers the app changed).
- **A change of behaviour in a scaffold route** (who may read it, what it answers) also meets the
  route's conformance suite (`apps/web/tests/api/route-conformance.test.ts` runs the test kit's)
  and kit-core's role pins (`packages/kit-core/tests/api/__pins__/`): run both. A conformance case
  the app no longer meets on purpose is waived, that one case, never the suite: add
  `'<contract> <case id>': '<what the app changed and why>'` to the host's `waive` in
  `route-conformance.test.ts` (the keys: `packages/kit-testkit/ROUTE-CASES.md`); every other case
  keeps running. A `permission` case takes `{ reason, replacedBy: '<the app test proving the new
  rule, naming the case key>' }`. An `authentication` or `tenant-isolation` case (every
  `:sign-in` / `:session-only` case among them) cannot be waived: the route keeps that behaviour,
  so carry the app's change some other way, or stop and ask the person.
- A role cell changed (`withCells`) regenerates `docs/roles-table.md`: `pnpm web roles:table`. A
  nav item or badge: a UI test that renders the shell (a key the shell refuses fails only there).
- A carried theme can fail 1.0's contrast floors (`tests/ui/kit-tokens.test.ts`): run it after
  the theme carry.

`done` itself checks what is mechanical: something changed (or `--nothing`), the rung and its
`kit:own` record, `pnpm kit:verify` clean, Biome on the changed files.

## Each kind

**`phase`**: run the command it prints as a plan, show the person, then `--apply`. The rewrite's
item (`phase:rewrite`) is its writes, already made: read `git status` and `git diff`, then close it.
Do not fix what the rewriter reported in this item; each finding is an item of its own.

**`carry-leftover`**: what a mechanical carry could not decide. Read its description and detail;
the proposal file, when there is one, is beside the state. `.dev.vars` is git-ignored: copying it
in (the user name changed) is the change, and it is never printed or committed.

**`import-*`** (the rewriter's findings, in the copy's own code):
- `app-added-to-kit-module`: the copy added a name to a kit file and imports it from there. It is
  worked right after the sealed edit that added it (rung 3, move): create the app file the item
  names, move the symbol, point the import at it, and close both with `--also`.
- `internal`, `private`, `gone`: the kit module is not public in 1.0. Find the public module that
  exports the same thing (`docs/KIT-API.md`), or the seam that replaced it; never import a
  package's internals.
- `ambiguous-split`, `unresolved`, `collision`: the candidates are listed; read each and choose.
- `mock-of-sealed`: a test mocks a module that is sealed now; mock the public module it imports.

**`edit-scaffold`**: the app's own file in 1.0. Read the proposal (a three-way merge of the kit at
the pin, the copy, and 1.0) against the 1.0 file. A clean merge is usually right: copy it over.
A conflict is marked `<<<<<<<`: keep both intents by hand. Only when the app's change added or
changed an import, `rewrite --also <file> --apply` (1.0's own imports in it are right already).
Close with `--rung scaffold`.

**`edit-sealed`**: the ladder (below). Read the copy's diff and the 1.0 file before choosing.

**`edit-gone`**: 1.0 retired the file. Find where its job went (`seams.md`, `docs/CONCEPTS.md`),
then the same ladder from rung 1.

**`test-*`**: the copy changed a kit test, or its own test needs a home.
- `test-reconcile`, `test-with-edit`: the three texts are beside the state. Diff the kit at the pin
  with the copy for the app's intent, the pin with 1.0 for what moved. Start from 1.0's test and
  add the app's intent; a test linked to an edit is closed with that edit (`--also`).
- `test-decide`, `test-remainder`, `test-deleted-returns`: the kit's test of something the app
  changed. The intent stays, in an app test (`apps/web/tests/`), never in a package's tests.
- `test-helpers`, `test-own`, `test-extracted`: the copy's helper or test file; its imports go to
  the test kit (`@testkit/*`, `@rocketflare/kit-testkit/fixtures/*`).
- Never remove an assertion, skip a test, or widen what it accepts. If the app's intent cannot
  hold in 1.0, ask the owner.

**`guidance-*`**: the copy's own text in CLAUDE.md, rules, docs or skills. The guidance step put
it in its 1.0 home; settle what it could not (a section 1.0 rewrote, a file over its size).
`node .claude/skills/rf-agent-docs/check.mjs --quiet` must pass. The guidance step ran before the
code moved: every own path in the app's text (a rule's `paths:`, a skill's steps, CLAUDE.md's
sections) still names its 0.x place. Re-point each at where the code is now (a domain's folder);
only a rule's globs fail the check, a path in prose does not.

**`main-*`**: a commit on the app's main since the branch point (`refresh <worktree> --apply`
lists them; run it whenever the app's main moves). Read it in the worktree, which shares the
app's objects (`git show <sha> -- <path>`). Own code takes it as a patch where it is now: `next`
names that place when the rewrite or an item moved the file, with the patch re-pointed (`git show
… | sed … | git apply --3way`); then `rewrite --also` if it added imports. A kit file goes down
the ladder like any edit.

**The database** (`carry:migrations:generate`, always last): `pnpm db:generate --name replant`,
then `db-check … --remove-superseded`. A statement it refuses is destructive: the owner decides,
and their reason goes in `<n>_replant.explained.json`. Nothing runs against a real database.

## The ladder: evidence for each rung

Take the first rung the evidence supports; write that evidence in your summary and the note.

1. **obsolete**: 1.0 does what the edit did. `next` counts the edit's lines found in the 1.0 file;
   that is a hint, not proof. Show the 1.0 lines that do it. Behaviour, not text: a fix made
   differently in 1.0 is obsolete too. Close with `--rung obsolete --nothing`.
2. **seam**: a row of [seams.md](seams.md) does what the edit did, without touching the package.
   Check the seam's scope: `NO_INDEX` skips public sites where a hand-added header did not, for
   instance; say so in the note when it differs.
3. **move**: the edit only added the app's own code (a function, a constant, a type) and changed
   nothing of the kit's. Move it to the app file `next` names and point every import at it. When
   the importer is a domain's (`apps/web/src/<domain>/`), the file goes inside that domain: a
   domain imports only its own folder, `@/plugins/api` and other domains' `public.ts`, and
   `pnpm test config apps/web/tests/config/units.test.ts` fails otherwise. The rewriter names
   that place itself (a contract in `packages/shared/src/<domain>/`), and an own file it moves out
   of a folder 1.0 emptied lands in the domain when one domain alone imports it. A seam or move
   close touches other files than the item's: `done` takes it.
4. **copy-out**: the edit changes behaviour of one **public** module, and the app reaches that
   behaviour only through its own imports of it (`api/index.ts`, its pages). Before applying, read
   the plan's warning about re-exports: if a kit module reaches the original for the same
   behaviour, a copy-out does not change it, so it is a patch. After applying, edit the copy (not
   the package) and run the test that covers it.
5. **patch**: everything else that changes the kit's behaviour. `pnpm kit:own <package> patch
   --reason "<why, in the app's words>" --kind change|fix --apply`; edit the package; `pnpm kit:own
   <package> patch --save --apply`. `--kind fix` when the edit fixes a kit bug: the owner should
   report it upstream. One package's edits share one patch: a second edit to a patched package is
   another edit, then `--save` again.
6. **eject**: the package becomes the app's for good. Never chosen by you: close with `--owner`
   and the question (what, why no lower rung fits, what it costs: no upgrades for that package).

## Asking the owner

`done <worktree> <id> --owner "<question>"` with nothing uncommitted. One question per item,
answerable with a choice, naming the evidence: "kit-agents' run scheduler edit has no seam and is
too wide for a patch (40 files): eject kit-agents, or drop the behaviour?" When the answer comes,
`next --id <id>` takes the item back.
