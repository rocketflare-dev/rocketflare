# The item loop: each kind, and the evidence each rung needs

Contents: [A kind at a time](#a-kind-at-a-time) · [Proving an item](#proving-an-item) ·
[Each kind](#each-kind) · [Deleting a test](#deleting-a-test) ·
[App-owned plugin packages](#app-owned-plugin-packages) · [The database](#the-database) ·
[The ladder: evidence for each rung](#the-ladder-evidence-for-each-rung) ·
[1.x behaviour a 0.x test or unit runs into](#1x-behaviour-a-0x-test-or-unit-runs-into)

## A kind at a time

1. `next <wt> --kind <kind> --all` (or `--all` for every kind). Read the rows closed by rule first.
2. Decide each row from its "proposed" column and its texts on disk; open `next --id <id>` only for one
   that does not settle it.
3. Make the changes, prove them, then write the decisions outside the worktree, one kind per batch:

   ```json
   [
     { "id": "carry:config:apps/web/package.json:dependencies.@fontsource-variable/inter:removed",
       "note": "removed as the app did: it self-hosts its own face" },
     { "id": "private-5db7d17d9e", "nothing": true, "note": "the test file was dropped by former-kit" },
     { "id": "edited-3b6fd4542c", "rung": "edit", "note": "a 403 organisation key sends no org_id",
       "files": ["apps/web/tests/config/provision-neon-org-key.test.ts"] }
   ]
   ```
4. `done <wt> --batch <file>`. A refusal commits nothing and names the items: fix them, or take them out
   and work them alone.

Every changed file belongs to exactly one decision: its item's paths, or the paths in its `"files"`.

- A path ending in `/` covers a folder, only inside the item's own paths or `packages/<name>/`.
- Two items sharing a file are one decision with `"also"`.
- A `"nothing": true` decision claims no changed file. An item whose path is a folder cannot close with
  it while a file under the folder changed and no other decision names that file in `"files"`.
- Work in a file no item names: `--scope <path>` takes only those paths.

## Proving an item

Run the acceptance `next` printed, narrowest first, before `done`:

- `pnpm typecheck`: no error in this item's files. Errors in files of open items are expected; say so
  and leave them.
- The one test that covers the change: `pnpm test api|ui|config <file>`. It uses the shared test server
  on the app's test port, which a full `pnpm test` starts. Never `pnpm test:db:up`: it starts this
  checkout's own containers and fails when the port is held. A package's own tests take
  `--kit <folder>`: `kit-core` for a kit package, `plugin-<id>` for an installed (published) plugin's.
  An app-owned plugin package's tests need no flag.
- A changed nav item or badge: a UI test that renders the shell.

When `done` refuses on a kit test, read `.upgrade/replant-<version>/done-tests.log` instead of
re-running, then carry the test's intent where it belongs:

- **A package's own test pins something the app changed elsewhere**: carry it into that package's edit.
- **A route conformance case the app breaks on purpose**: waive that one case in `routeWaivers`
  (`apps/web/src/kit-checks.ts`; keys in `packages/kit-testkit/ROUTE-CASES.md`) with a reason. A
  `permission` case also needs `replacedBy: '<the app test of the new rule>'`. **An `authentication` or
  `tenant-isolation` case is never waived**: keep the route's behaviour, or stop and ask.
- **The roles table after a role cell changed**: `pnpm web roles:table`, in this item.
- **It waits on another open item**: `--tests-failing "<that item, and why>"`. `finish`'s gate runs the
  test again.
- **It fails for an item already closed**: fix it here only when it is this item's test file; otherwise
  `--deferred`, and take that test's item.

## Each kind

**`phase`**: run the command as a plan, show the person, then `--apply`. `phase:rewrite` is writes
already made: read `git diff` and close it. What the rewriter reported are items of their own.

**`former-kit`**: files at paths an earlier kit release removed. `git rm` the kit's leftovers (the item
says which release had each); keep what the app made its own, and say so in the note.

**`carry-leftover`**: what a carry could not decide. Read its detail and the proposal beside the state.

- `.dev.vars` is git-ignored: copy it in, and never print or commit it.
- A `crons:` leftover was put back beside the app's own: `--nothing`, unless the app's reason needs a
  package edit.
- `test-ports`: name the app's test ports in its own `CLAUDE.md`.
- `carry:theme:floors`: declare the surface the app means, or adjust the colour.
- **A lint or format tool (Biome, TypeScript) is never closed by keeping 1.x's lower range.** Pin the
  exact version the app's lockfile ran (`2.6.6`, not `^2.6.6`), run `pnpm install`, and commit
  `pnpm-lock.yaml` with the item.

**`import-*`**: the rewriter's findings in the app's own code.

- `app-added-to-kit-module`: the app added a name to a kit file. Work it right after the edit that
  added it (rung 3): move the symbol to the app file the item names, and close both with `--also`. When
  the kit file's own code uses the name, it stays in the package edit, exported, and the import points
  at that module's public entry.
- `internal`, `private`, `gone`: import the public module that exports the same thing
  (`docs/KIT-API.md`, or the "public form" the item names), or use the seam that replaced it. Never
  import a package's internals.
- `moved`: import it by path from where the item says.
- `signature`: import 1.x's entry and fit the calls to its signature. This stays this item's change even
  when the kit file's edit closes as obsolete.
- `ambiguous-split`, `unresolved`, `collision`: read each candidate and choose.
- `mock-of-sealed`: mock the public module the test imports.

**`edit-scaffold`**: the app's own file. Compare the proposed merge with the 1.x file; a clean one is
usually right. Resolve a conflict keeping both intents. Run `rewrite --also <file> --apply` only when the
app's change added or changed an import. Close with `--rung scaffold`.

**`edit-sealed`**: the ladder. Read the app's diff and the 1.x file first.

**`edit-gone`**: 1.x retired the file. Find where its job went (seams.md, `docs/CONCEPTS.md`), then the
ladder from rung 1.

**`test-*`**:

- `test-reconcile`, `test-with-edit`, `test-unknown-home`: diff the kit at the pin with the copy for the
  app's intent, and the pin with 1.x for what moved. Move the app's own assertions into an app test,
  `<name>.app.test.ts`, then delete the 0.x copy. Where 1.x ships its own file, leave that as 1.x has it.
  Close a test linked to an edit with that edit (`--also`).
- `test-decide`, `test-remainder`: the app's intent goes in an app test (`apps/web/tests/`), never in a
  package's; the 0.x file goes. `test-deleted-returns`: delete it again.
- `test-helpers`, `test-own`, `test-extracted`: point the imports at the test kit (`@testkit/*`,
  `@rocketflare/kit-testkit/fixtures/*`).
- A test that pins a kit default and fails on the app's own choice is a kit defect: narrow the assertion
  to what the kit promises, keep the rest, and report it.
- "1.x removed the feature" never justifies dropping the app's assertions. Check kit main and
  `docs/upgrades/` first: it may have landed later, and is then carried as a kit gap.
- If the app's intent cannot hold in 1.x, ask the owner.

**`guidance-skill-edit`**: text the app added to a kit skill, parked in `docs/app/kit-edits/`, where no
session loads it. Move a rule (a warning, a limit, a "never") to the app's `CLAUDE.md` or
`.claude/rules/app/`, and a whole procedure to a skill of the app's own (not `rf-*`). Then delete the
parked file.

**`guidance-*`**: settle what the guidance step could not. Re-point every path in the app's text at where
the code is now: the check catches only a rule's globs, not a path in prose.
`node .claude/skills/rf-agent-docs/check.mjs --quiet` must pass.

**`plugin-*`**: what the plugins step left.

- `plugin-edit`: re-make the app's change on the package file the item names, or in the plugin's
  scaffold. A file the app added goes to its own code, or is dropped.
- `plugin-check`: fix what `pnpm plugin check <id>` reports in the item's files. An error in another
  package's file is that package's item.
- `plugin-lint`: closes with `"nothing": true` once other decisions' changes made Biome pass.
- `plugin-convert`, `plugin-add`: run the command the item names, then `pnpm plugin check <id>`.
- `plugin-convert-left`: an import or a path the conversion could not re-point. Use the candidate the
  item lists, or keep the script in the app's own `scripts/`.
- `plugin-unresolved`: give the clone or `--own <id>`, and run `plugins --apply` again.

**`behaviour-*`**: code 1.x reads the same but treats differently. A `navBadges` source with no `count`
reader needs one, from the route's zod contract; a badge or rows source may not sit under a kit query
root. A nav group drawn differently is nothing to change: tell the person.

**`main-*`**: a commit on the app's main since the branch point. Read it in the worktree
(`git show <sha> -- <path>`). Apply it to the app's own code where it is now (`next` names the place and
the re-pointed patch), then `rewrite --also` if it added imports. A kit file goes down the ladder.

## Deleting a test

The one exception to never deleting a test:

- A test file the kit shipped into the app in 0.x is always deleted, at rung obsolete, once the
  assertions the app added about its own behaviour are in an app test.
- An app-written test is deleted only when a kit package test asserts the exact case (same inputs, same
  outcome; name it in the commit), or when it guards nothing: it always passes, asserts only a mock, or
  repeats another app test.
- **A security, tenancy or permission test is deleted only when the exact kit case is named.**
- List every deletion in the test accounting and for the PR.
- A kit package's own test (`packages/kit-*/tests/`) is never deleted under this rule.

## App-owned plugin packages

- After any change to the package, run `pnpm plugin export packages/plugin-<id>` before `done`, and
  commit its `plugin.json` and `release.json` with the fix (in `"files"` when the item does not hold
  them).
- A package that gains or drops an assembly is re-wired by
  `pnpm plugin add packages/plugin-<id> --apply`, never by editing a barrel. A barrel change no command
  writes is **Blocked** (SKILL.md).
- A changed signature reaches the packages that import it: run plain `pnpm plugin check` before closing.
  With a sub-agent on one package, the main loop runs plain `pnpm plugin check` once the sub-agent
  returns.
- A `self-path` item (`import.meta.dirname`): re-count each `../` from the file's new place. Prove it
  without running a script that writes outside its package: print the path
  (`node -e "console.log(require('node:path').resolve('<folder>', '<relative path>'))"`) and compare it
  with the target `next --id` names. A test guarded by `skipIf(!existsSync(dir))` is skipped at a wrong
  depth: check that it ran.
- `import.meta.env` in a package's `src/` does not typecheck: read it in the app's scaffold and pass it
  in. A package only ever built through Vite may instead add `vite/client` to its tsconfig `types` and
  `vite` to its `devDependencies`.
- An app-owned plugin package may depend on `@rocketflare/shared` (`workspace:*`); a published one never
  does. A helper several of the app's plugins share goes in `packages/shared/src/<name>/` or the lowest
  plugin of their `requires` chain, never under `packages/shared/src/plugins/`.

## The database

`carry:migrations:generate` comes right after the carry leftovers, or last while an item edits a kit
table or a published plugin's: `next` says which. While it waits, a kit test that reads a column 1.x
added fails: close that item with `--tests-failing "carry:migrations:generate: …"`. **Never generate a
provisional migration inside another item.**

1. `pnpm db:generate --name replant`, then the `db-check … --remove-superseded` command the item prints.
2. Read the SQL statement by statement with `docs/replant/database.md`, "Reading the generated
   migration". A table that moves to a plugin's name with the same shape is a **rename**: answer
   drizzle-kit's prompt so, never a drop and a create. A column a later data migration still reads is
   dropped in that migration, after the fill.
3. A statement `db-check` refuses is destructive: the owner decides, and their reason goes in
   `<n>_replant.explained.json`.

Nothing here runs against a real database.

## The ladder: evidence for each rung

Write the evidence in the note.

1. **obsolete**: show the 1.x lines that do what the edit did. Judge behaviour, not text: `next`'s count
   of matching lines, or its "obsolete: use …", is a hint and not proof. Close with
   `--rung obsolete --nothing`; the one change allowed is deleting the app's 0.x copies of kit tests.
2. **seam**: a row of [seams.md](seams.md) covers it. Check the seam's scope, and say in the note where it
   differs (`NO_INDEX` skips public sites; a hand-added header did not).
3. **move**: the edit only added the app's own code and changed nothing of the kit's. Move it to the app
   file `next` names and point every import at it. When a domain imports it, it goes inside that domain:
   `pnpm test config packages/kit-testkit/checks/config/units.test.ts` fails otherwise.
4. **edit**: everything else that changes kit behaviour. Edit the package file, and say in the note what
   changed and why, and whether it fixes a kit bug to report. For a **kit gap**, keep the diff to what
   the gap needs so it can go upstream unchanged (when kit main has the fix, copy main's text exactly),
   put its test in the package's own tests, and never import internals or reshape the app to avoid it.

## 1.x behaviour a 0.x test or unit runs into

- `SideNav` has no `data-section` and no `nav-badge-<key>` test ids: read the markup (the link's label,
  `aria-current`, the badge's text).
- There is no nav-footer slot: the app draws footer cards in its own shell code, from a UI extension it
  names.
- `AgentCtx` has no `units`: an agent that fires a unit extension takes them as a parameter.
- `createConversationAs` resolves the chat model at creation: script the fake model client before it.
- The old `<app>_app` role can stay beside `rocketflare_app`; only a person drops it (`docs/RLS.md`,
  "After a replant").
