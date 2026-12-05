---
name: rf-plugin
description: Install, upgrade, remove and audit Rocketflare plugins — a plugin is a git repository copied into this app, not an npm package. Use when someone asks to add a plugin, pull in a plugin's later releases, uninstall one, check the installed set, or author a plugin of their own.
argument-hint: "[add [<id|repo|path>] | upgrade <id> | remove <id> | list [--available] | check | convert <id>]"
---

# /rf-plugin — the capabilities this app installs

> **This app's additions.** If `docs/app/skills/rf-plugin.md` exists, read it before you start: it is the app's addition to this skill (its own warnings, limits and steps), never replaced by an upgrade. It may add steps and narrow the skill, never relax this skill's non-negotiables: showing the plan and getting an explicit yes before every `--apply`, never chaining the two; where it tries to, this skill wins.

A plugin is a **git repository copied into this app**, exactly like the kit itself: never an npm
package, never a build artefact. Its code lands as ordinary source under three roots
(`apps/web/src/plugins/<id>/`, `packages/shared/src/plugins/<id>/`, `apps/cli/src/plugins/<id>/`),
translated into this app's own vocabulary on the way in, and it reaches the host through six
barrel files and nothing else. In the other direction it imports the host only through the DECLARED
entries — `@/plugins/api` (the context family), `@/db/schema/kit`, the shared and CLI entries,
`@testkit/*` — and receives everything else as injected context. `docs/plugin-surface.json` is the
generated list of that surface, what every plugin's derived `uses` is checked against.
`docs/CONCEPTS.md` §16 is the design; `apps/web/src/plugins/CLAUDE.md` is the seam; `reference.md`
beside this file opens with "What you want to do" (the name to import for each job), then the
manifest shape, the exit codes and what each command verifies.

**The rule that matters most:** installing a plugin gives it full Worker and database access, so it
is as trusting as merging a pull request. Every command prints a plan and stops. **You show the
plan to the user and get an explicit yes before you ever type `--apply`.** Never chain the two.

`$ARGUMENTS` is the command and its target. With none, run step 4 (`list` + `check`) and ask what
they want to do. **`add` with no target** shows the catalogue (step 2) and asks which one — never
"which repository?".

**Before anyone writes a plugin:** check that none already does the job (`pnpm plugin list
--available`). If none fits, decide with the one rule (`docs/CONCEPTS.md` §20): this app's own
concepts and logic are a **domain** of the app (`/rf-how-do-i` plans one); a **plugin** is a
reusable capability that works across domains and across apps (step 6). Both are units, checked by
one boundary check.

## 1. Check the ground

```
git status --short && pnpm plugin list && pnpm plugin check
```

Expect a clean tree, one line per installed plugin (`id  version  repo  installedAt`, `(local)` for
a sidecar install), and either `✔ n plugin(s) check out: …` or `No plugins installed.`

A dirty tree: ask them to commit or stash. `add` and `upgrade` refuse one (`--allow-dirty` exists
and is for people who know why they are using it) because the install should be one reviewable diff.

## 2. `add` — read the plan, then ask

**No id given?** Show what exists first:

```
pnpm plugin list --available
```

Expect one line per plugin under `Plugins (github.com/rocketflare-dev/rocketflare-plugins at
<tag>)` (or `…, each at its newest release` once plugins carry their own tags) —
`id  version  [installed]  description` — each plugin read live at its newest release, and, only when the person's git credentials can read it, a second block headed
`Commercial plugins (…)` with a `licence:` line. Say the commercial ones are licensed separately
and point at that line; never offer one as if it were free. Exit 3 with one `error:` line means the
repository could not be reached: say so and stop — never answer from memory or an old list.
`--json` gives `{ format, catalogues: [{ repo, tag, commercial, licence, plugins: [{ id, version,
tag, description, subdir, installed, installedVersion }] }] }`. **Every `pnpm plugin … --json`
document, and `plugin upgrade`'s `plan.json`, opens with `format`**: read it first. This skill
knows `1`; a higher number means the kit's tools are newer than this skill, so stop and say so
rather than read fields whose meaning may have changed. Ask (`AskUserQuestion`) which to
install, offering the ones not yet installed, then continue below with that id. People browsing
rather than installing can read https://rocketflare.dev/plugins.

```
pnpm plugin add <id|repo|path>[@ref] [--subdir <dir>]
```

**A bare id** (`/rf-plugin add analytics`) is passed as it is: `pnpm plugin add analytics` looks
it up in the same catalogue `list --available` reads and prints what it resolved to
(`analytics → <repo>@<newest tag> --subdir plugins/analytics`) — the first-party repository, else
the commercial one, at its newest release tag, never the default branch, which can be ahead of
every release. `<id>@X.Y.Z` pins the release. Leaving the `@ref` off a repository does the same: it
is read at the plugin's newest release tag. **A release tag has two forms**: a plugin's own
`<id>-vX.Y.Z` (`analytics-v3.15.0`) and a lockstep `X.Y.Z` (every plugin in the repository at one
version, as the first-party ones released through 3.14.0). The newest release is the higher
version of the two, its own tag on a tie, and a typed `X.Y.Z` means `<id>-vX.Y.Z` when that tag
exists — so `analytics@3.15.0` works in either world. An id in neither repository stops (exit 1):
it is not published, so ask for the repository.

A **repo URL** is mirrored under `.upgrade/plugins/` (`--no-fetch` reuses the cache offline); a
**local path** is read directly, which is the authoring loop (step 6). Expect a plan with these
blocks and **"Nothing written. Read the plan, then re-run with --apply to install."** at the end:

- `Plugin` / `Source` / `Host` / `Names` — what, from where, into which manifest file, and whether
  the names are being translated into this app's vocabulary or copied in kit vocabulary.
- `Requirements` — four `✔` lines or one `✖` per unmet requirement: the kit is at or above the
  plugin's `minKit` floor (or `⚠` when it declares none, meaning no kit version is ever checked
  against it); **`surface`, the measured one** — every symbol the plugin `uses` is in this kit's
  API table (`packages/kit-tools/api.json`); then `surfaces` and `plugins`. An API `✖` is a
  member the kit removed or does not have, or one whose own signature changed since the plugin's
  export: it names the member, the plugin file that imports it, and the way on (`pnpm plugin
  upgrade <id>`; a newer kit; for a changed signature only, re-run with the exact
  `--accept-changed=<entry>#<name>[,…]` the refusal prints, once the person has read that the
  release notes call each named member compatible: **never pass it on your own**, a bare
  `--accept-changed` is refused, and no flag installs a removed member). A `⚠` line is a warning (a deprecated member and its
  replacement, a changed type the member only reaches): report it, it does not stop the install.
  The `·` lines say how the plugin was compared (by its recorded hashes, or by name only, with the
  command its author runs to record them). **Any `✖` is exit 6 and nothing is written** — report it
  and stop.
- `Files (n)` — a count per root, plus `(not copied) migrations/` for any install fragment.
- `Skills` — only when the plugin ships agent skills: each `.claude/skills/<dir>/` it installs.
  If one is named `<id>-setup`, run it straight after the install. For the rest, tell the person the skill exists and what it is for
  (its `description`), because a skill nobody knows about is only found by accident.
- `Claude Code hooks` — only when the plugin declares `claudeHooks`: each hook it merges into
  `.claude/settings.json` (and whether that file is created). They run inside the person's coding
  agent, so **show these lines verbatim** and say what each does before asking for the yes.
- `Host files` — only when it declares `hostFiles`: each file `seeded` (absent, copied) or `kept`
  (already there, untouched). Tell the person these are THEIRS from now on — upgrade never touches
  them and remove leaves them.
- `Barrel lines` — the exact line each of the six barrels gains (the sixth, `worker-exports.ts`,
  only when the plugin ships a Durable Object or Workflow class).
- `Dependencies` — what will be installed into which package.
- **`Steps — nothing below is done for you`** — split into **Human steps** (a decision: the
  tooling stops and waits) and **Agent steps** (a command PLUS the assertion that proves it ran).
  Each carries `run` / `expect` / `assert`. `--json` emits the same list with a `kind` on every
  entry, which is the form to use when you are driving this rather than reading it.
- `Verify` — the plugin's own note, if it ships one.

Summarise it in three or four lines — what the plugin is, what it adds, what tables it wants, and
**every `human` step it will need** — then **ask** (`AskUserQuestion`): install it, or stop. On yes:

```
pnpm plugin add <repo|path>[@ref] --apply
```

Expect `✔ n file(s) copied and translated`, `✔ n barrel line(s) written`, `✔ surface '<id>'
recorded in .rocketflare.json`. Then do step 3 — **the app does not typecheck or run until the
tables exist.**

## 3. The steps the plan printed

The script does not do these, and each says which KIND it is. An **agent** step is an instruction
plus a check — run the command, then run the assertion. A **human** step is a decision: stop, and
ask — a secret's VALUE, a migration containing `DROP`, `--archive`, retiring a Durable Object
namespace, deleting a live Cloudflare resource. Each appears only when the plugin declares the
thing it is about.

Nothing about the barrel lines, the bindings, the crons, the route prefixes, the `[vars]` keys or a
Durable Object's `[[migrations]]` tag is here any more: those are **declarative**, written by
`plugin add` and `pnpm provision cloudflare <env>`, and a step that has become declarative is
removed rather than reworded.

| What | Kind | How | Expect | What you change |
|---|---|---|---|---|
| **The migration** (`schema.tables` declared) | agent | `pnpm db:generate --name plugin-<id>-<version>`, **read the SQL**, then `pnpm db:migrate` | `CREATE TABLE` for each declared table, at YOUR migration index, in YOUR journal | Nothing by hand. Never copy a migration from the plugin repo — a foreign snapshot teaches drizzle a current state that never heard of your tables, and your next `db:generate` drops them |
| **An install fragment** (`migrations/` in the repo) | agent | `pnpm db:generate --custom --name plugin-<id>-install`, then paste the named file into it | an empty custom migration to fill | The data half only (backfills, extensions, triggers) — DDL still comes from the schema |
| **Bindings, crons, route prefixes, non-secret `[vars]`** | agent | `pnpm provision cloudflare <env>` per environment | `plugins: <id> → <BINDING>=<app>-<id>-<name>[-staging]`, then `<toml>: plugin declarations written` for BOTH tomls | Nothing by hand. You never type a resource id into a toml and never edit one while a phase runs (`/rf-provision`) |
| **A `vars` entry marked `secret`** — the KEY | agent | add `KEY=` to `apps/web/.dev.vars.example` | the key in that file and in NEITHER toml | One line. A secret is never a `[vars]` key — not even in staging |
| **A `vars` entry marked `secret`** — the VALUE | **human** | `pnpm provision secrets <env>` | the key listed by `wrangler secret list` for that environment | Nothing you can derive: ask for the credential |
| **The gate** | agent | `pnpm gate` | exit 0 | Nothing. A failure here is the install, not the kit — read it before committing |

**`workerExports` is no longer a row here.** A Durable Object or Workflow class reaches
`apps/web/src/worker.ts` through the sixth barrel, `apps/web/src/plugins/worker-exports.ts`, which
`plugin add` writes — and `pnpm provision cloudflare <env>` writes the matching
`[[workflows]]` / `[[durable_objects.bindings]]` blocks and the `plugin-<id>-v1` `[[migrations]]`
tag into both tomls. Removing such a plugin DOES have a human step: a `deleted_classes` migration
deletes the namespace and everything stored in it.

Then commit: one commit, message `Install plugin <id>@<version>`, so the next upgrade reads against it.

## 4. `list` and `check` — the audit

```
pnpm plugin list
pnpm plugin check
```

(`pnpm plugin list --available` is the other list — what could be installed, step 2.)

`check` exits 1 with one `✖` line per failure, and **every line carries the edit**:
`<file>:<line> <what is wrong> — <the exact change>`. Do what the line says; you should not need
`reference.md` to act on one, only to understand why the rule exists.

Three other kinds of line, none of which changes the exit code:

- `warn: …` — the same shape, for a finding that is not a fault in the plugin itself. **There is no
  longer a tier a plugin opts into**: every installed plugin is checked strictly, because nothing
  left is a rule a released plugin cannot retroactively satisfy. An `app-written` warning names a
  member of `@/plugins/api` the app writes, which a sealed plugin package cannot import; its `fix`
  is the `@rocketflare/kit-sdk/<subpath>` form to call instead (`reference.md`, "Members the app
  writes").
- `note: …` — a state that is legitimately fine, or a silence worth knowing about: a plugin
  declaring no `minKit` (so no kit version is ever checked against it), or a vendored plugin, whose
  floor describes the kit it shipped inside rather than a compatibility claim.
- `✔ n plugin(s) check out` — nothing to do.

`pnpm plugin check <id>` scopes the lines and the exit code to one plugin (collisions with the
others stay in scope) and ends with a line counting the other plugins' findings: use it to judge
the plugin you just touched, and plain `check` for the whole tree.

A `--apply` refused with *"another command is writing this checkout: `…` (pid n, …)"* means a
plugin, `kit:upgrade`, `kit:own` or rename run is still going: wait for it, never delete
`.upgrade/tree.lock` while that pid is alive.

Use `pnpm plugin check --json` when you are driving rather than reading: `{ format, ok, plugins,
failures, warnings, notes }`, and every failure carries `file`, `line`, `problem`, `fix` and `assert` as
fields rather than as a sentence you have to parse.

The common failure is `apps/web/migrations/meta/_journal.json names no migration for '<id>' …` —
step 3's first row was never done.

`<id>:egress:<tool>` (and `<id>:egress-unverifiable`) is a failure: every tool must answer
`egress` — *can this tool send your data outside your organisation, by email, a webhook, a web
request, or by publishing a page?* The check reads the values `tools(ctx)` returns and every
`defineTool` call, and the runtime refuses an unanswered tool too. For a published plugin the
fix is that plugin's next release (never edit its files here); for an app-owned one, ask the
person the question from what the handler does, then set `egress:` on the tool — never default
it to `false`. `<id>:trifecta` is a failure too: an egress tool sits in a set with content
readers and nothing answers it. A tool that requests a URL gets a source rule
(`egressGuard: { urlInput, urlFrom }`); one that sends only to a party the organisation chose gets a
recorded acceptance (`egressAccepted: '<reason>'`); anything else gets `requiresApproval: true`
(`.claude/rules/kit/tools.md` "The trifecta"). Again, a published plugin's fix is its next release.

## 5. `upgrade` and `remove`

**Upgrade** ports the plugin's *own* later releases. It has its own machinery (a file is replaced
or patched, a hunk that does not apply is a reject), not `pnpm kit:upgrade`'s:

```
pnpm plugin upgrade <id> [--to <ref>]        # the plan
pnpm plugin upgrade <id> [--to <ref>] --apply
```

With no `--to` it moves to the plugin's newest release of either tag form (above); `--to X.Y.Z`
means its own `<id>-vX.Y.Z` when that tag exists. A plugin installed at a lockstep tag upgrades to
its own tag with no extra step.

Files the release no longer ships (deleted or moved) are in the plan under **Removed** when they
are unchanged since install and nothing imports them — `--apply` deletes them — and under **Left in
place** when the person changed them or their code still imports them (the importers are named).
Show those lists: each file there is now their own code, to keep or `git rm`; nothing there is
deleted for them.

A file the release changes is **replaced** whole when the person has not changed it since install
(the plan counts it as `replaced`), and **merged** three ways when they have (base: the installed
release's file, theirs: the new one's): a clean merge is written, a real conflict keeps their file
exactly as it is and puts the release's change in `<file>.rej` (so does a file the release adds
where they already have one, and a binary file they changed). A file they deleted stays deleted
(**Left deleted**). Plugin skills and the notes under
`docs/plugins/<id>/upgrades/` (their `unreleased.md` records their own plugin edits) go through
the same merge — never overwritten. The plan's file list counts every changed file once, by what
happens to it. The anchor `plugin.json` is never patched; it is written from the release's
manifest, as `add` writes it, keeping the keys they changed that the release did not (the plan
names any key where the release's value replaced theirs).

`--to <branch>` reads the branch where it is now (the mirror's heads follow every fetch). A name
that is both a tag and a branch at different commits stops with exit 1: ask which one, then pass
`refs/tags/<name>` or `refs/heads/<name>`. To try a plugin release before it is published (an
unpushed branch in a local checkout), `--rehearse <path>` reads the releases from there; it is a
rehearsal, recorded as one in the stamp's history, and the plugin's recorded `repo` stays as it was.
Never suggest `--rehearse` to make an upgrade work against a repository the person did not name.

The plan ends with a **`Dependencies`** block: each dependency whose declaration the release
changes, marked `+` added, `~` range changed or `-` removed, with what `--apply` will do — `install`
(`pnpm add`, then the declared range written back and one `pnpm install --no-frozen-lockfile`),
`remove`, `keep` (with the reason: another installed plugin declares it, the host pins a range
this plugin never declared, the host declared it before any plugin did, or the plugin was installed
before the kit recorded what it added), or `nothing to do`. `--json` carries it as `dependencies`. Show it to
the person before applying; a `remove` deletes a package from their `package.json`. A new range
another installed plugin cannot use is **exit 6 with nothing written** — report the clash it names.

Exit 4 means hunks rejected — **work remaining, not a failure**, and the script deliberately does
not stamp the new version until the `*.rej` files are gone: resolve each by hand, delete it, then
`pnpm plugin upgrade <id> --to <version> --continue` (re-applies the idempotent parts — core edits,
tomls, dependencies — and stamps; it never re-patches). An upgrade also formats every file it wrote,
and warns when a core edit's lines were partly in the file already — check that block by eye. A
core-edit line the release dropped but the kit (or another plugin) owns is `kept`, never deleted.
A plugin whose `repo` cannot be reached stops at once with **exit 3, "no reachable source"**. The
app's own plugin (recorded `appOwned`, no `repo`, `.` or the app's own remote) is answered, exit 0:
*"<id> is this app's own plugin … nothing to upgrade it from"* with its two ways on, edit it in
place or `pnpm plugin convert <id>`; relay them, there is nothing to upgrade. A
**vendored** plugin (its `source.repo`
is this kit's own repository with no subdirectory — `example-feature` is one) answers *"upgrade it
with `pnpm kit:upgrade`"* and does nothing: the kit release that moves it forward is the one that
moves it.

**Remove** is the mirror, and it takes the data with it:

```
pnpm plugin remove <id>                       # the plan: directories, barrel lines, tables
pnpm plugin remove <id> --archive --apply     # --archive first copies each table into schema `archive`
pnpm db:generate --name plugin-<id>-remove    # → DROP TABLE …; read it, then pnpm db:migrate
```

Ask about `--archive` **before** applying — after the drop it is not a choice any more. Orphaned
tables are not a stable state — the `db:generate` above is part of the removal, not optional. The plan
also prints what to deprovision as HUMAN steps: provisioning creates a plugin's Cloudflare resources but
never deletes one, and `pnpm remove` on a dependency is printed rather than run. It removes the
plugin's Claude Code hooks, and lists under **Left in place** the host files it seeded — relay that
list; they are the person's to delete or keep. A domain of the app that lists the plugin in its
`dependsOn` (it reads from the plugin) breaks with it: before applying, grep `apps/web/src/*/index.ts`
for the id, tell the person which domains read from it, and take the edge and the imports out
first — the boundary check fails a `dependsOn` naming a unit that is not installed.

**Moving an app-owned plugin into a domain is not a removal.** Follow the adoption recipe in
`docs/CONCEPTS.md` §20: copy
its trees to `apps/web/src/<id>/` and the other domain roots FIRST, then
`pnpm plugin remove <id> --apply --allow-dirty` only to unwire it, and **skip the drop migration**:
the domain re-exports the same tables, so `pnpm db:generate` must print "No schema changes". Show
the person that plan like any other. An app-owned plugin may also stay a plugin; it is already a
unit.

### A plugin package (`packages/plugin-<id>/`)

A release with a `plugin.json` beside a `package.json` (and no `rocketflare-plugin.json`) is a
**plugin package**. The same commands take it; the plan reads differently, and its sections are
what to show the person:

- **add**: `verified: every file hashes as its release.json lists` (say plugin releases are not
  signed — the check proves the release is whole, not who made it); **Package** (sealed, byte for
  byte); **Scaffold added** (the app's files from now on, in its names); **Barrel lines**;
  **Workspace dependency**; **Records** (`.rocketflare.json` surface, `.rocketflare.lock`
  `plugins.<id>`); **Files that run code** — read each with the person before `--apply`; the undo
  line. After `--apply`: `pnpm install`, the test tiers, `plugin check`, then `pnpm db:generate
  --name plugin-<id>` when it names tables (read the SQL first).
- **Refusals write nothing** and name the way out: a release that does not match its
  `release.json` (exit 1, report it to the plugin), an app file where the scaffold lands (exit 7:
  move it, commit, re-run), the API table (exit 6), an ignored path.
- **upgrade**: the package is replaced whole. An app edit to it must be a saved
  `pnpm kit:own plugin-<id> patch` — the upgrade carries it across or refuses naming the hunk (the
  three ways out are printed; never edit the patch to force it). An ejected package is refused,
  its release diff written under `.upgrade/plugins/<id>/`. The scaffold: untouched files replaced,
  changed ones left with the release's diff beside them (offer to apply it by hand), deleted ones
  stay deleted. A copied-out file whose original changed is listed with its diff.
- **remove**: deletes the package and the scaffold files still as born; leaves the tables (say
  so) and the toml blocks. Refused, naming them, while the plugin's folders hold files the person
  changed or added (offer to move them into a domain of their own first), and while the package
  is patched or ejected. `--force-app-owned` deletes those too (git keeps them) — ask first.
- **A plugin copied as files whose next release is a package** is refused with the manual steps
  (remove, add the new major, `db:generate` expecting nothing). Walk them one commit at a time.
- **The kit's example, `packages/plugin-example-feature/`**, is sealed by the kit's own release
  manifest: `kit:verify` and `kit:own plugin-example-feature …` treat it as a kit package,
  `kit:upgrade` moves it, and `plugin upgrade example-feature` says so and does nothing. `plugin
  remove example-feature` (or `pnpm examples remove example-feature`) removes it as any package.
- **The app's own plugin package**: `pnpm plugin add packages/plugin-<id>` wires it (nothing to
  fetch or verify); `remove` deletes it only with `--force-app-owned`. `pnpm plugin export <dir> [--check]`
  writes a package's `plugin.json` `uses`/`hashes` and its `release.json` (the plugin repository's
  CI runs `--check`).

## 6. Authoring a plugin

The loop is a local path plus the sidecar:

```
pnpm plugin add ../rocketflare-plugin-<id> --local --apply   # read directly, recorded in .rocketflare.local.json
# edit it in place; the host's own `pnpm test` runs its tests
pnpm plugin export <id> <dir>                                 # copy it back out as a repository
```

`--local` records the install in the **git-ignored `.rocketflare.local.json` sidecar** rather than
in `.rocketflare.json`, and is implied inside the kit itself — a plugin wired into a kit checkout is
an authoring convenience, and committing it would push that wiring into every copy made from the
commit. `export` writes the three trees plus a regenerated `rocketflare-plugin.json`; `git init &&
git add -A && git commit` makes it a plugin repository.

**Only the SIDECAR is git-ignored — the copied source files are not.** So in the host, `git add -A`
after a `--local` install stages the whole plugin tree, and in the kit that commits somebody's
working copy into every clone made afterwards. Stage by path while authoring, and check
`git status --short` before every commit.

Cutting a plugin release: there is **no `pnpm plugin:release`**. In the plugin's own repository run
`node scripts/release.mjs X.Y.Z` — the same script the kit uses, which detects a
`rocketflare-plugin.json` with no `.rocketflare.json` and stamps that manifest's `version` (and a
`package.json` if the repo has one) instead of the kit's. It takes `--repo-root <path>`, so a plugin
repository can keep a thin shim that delegates to a kit checkout rather than its own drifting copy;
without the flag the root is the git toplevel of the working directory. It does NOT stamp the
in-tree anchor — `pnpm plugin add` writes that from the source manifest, so a plugin's version
exists in one place. It folds the fragments in `docs/upgrades/unreleased/` (one per pull
request, never copied into a host) and `docs/upgrades/unreleased.md` into `docs/upgrades/X.Y.Z.md`
and prepends the `CHANGELOG.md` section — the same four headings and `previous` chain `pnpm plugin upgrade` walks, which is what makes the release portable at all.

What the plugin's code may and may not do — namespacing, the declared import entries, the
module-evaluation trap, each `ServerPlugin` / `UiPlugin` slot, the isolation test it owns — is
`apps/web/src/plugins/CLAUDE.md`; read it before writing plugin code. Two manifest keys carry its
compatibility, and only one of them is written by a person: a top-level **`minKit`** — one bare `X.Y.Z`, the oldest kit release it
supports, a floor with no ceiling — and **`uses`**, the host symbols it imports. **Never hand-write
`uses`**: `pnpm plugin export` derives it from the plugin's own imports, and a hand-written one is
exactly the prediction this replaced. Re-export after any change to what the plugin imports, and
paste the block it writes into the manifest — `uses`, and `hashes` and `hashesFrom` beside it (the
signature hash of everything it uses, from the kit's API table, `packages/kit-tools/api.json`, and
the release that table belongs to; none on a kit that ships no table; `--no-hashes` drops them).
Export writes the same manifest to the anchor `plugin.json` in the tree, as the same Biome-formatted
bytes, so re-exporting an untouched plugin changes neither file. `plugin check` re-derives
`uses` from the source: once a manifest carries `hashes`, an import it does not record fails, and
an import past the declared entries fails always (`export <id> --in-place` rewrites both in a
plugin authored in this checkout). Before a release of a sorted plugin, run `pnpm plugin check
--source`: it warns when `scaffold.hashes` no longer match the scaffold files (a test or a doc
edited after the last export) — re-export, then release. Never pass `--source` in an app: there a
changed scaffold file is the app's own edit.

**Put a sorted plugin together from its scaffold.** The engine imports no route, page or nav:
the scaffold's `apps/web/src/plugins/<id>/server.ts` calls `withRoutes(engine, { mounts,
publicMounts })` (`@rocketflare/kit-sdk/assembly`) and its `ui.ts` calls `withPages(engineUi, {
routes, nav, … })` (`@rocketflare/kit-sdk/ui-wiring`); the manifest names them in
`scaffold.assembly { server, ui, cli }` and `plugin add` writes barrel lines that import them. A
plugin still on `scaffold.mounts` (its engine imports `api/mount.ts` / `ui/routes.ts`) loads
unchanged and `plugin check` warns `no-assembly`, naming the two files to create; to convert, move
the mount tuples and page lists into them, rename the engine's UI half `ui/engine.ts`, swap
`mounts` for `assembly` in the manifest, delete the old mount files, then `pnpm plugin export <id>
--in-place`. Once converted, an engine file importing the scaffold fails `plugin check`. A
protocol router (paths fixed by an outside specification) stays in the engine's own `mounts`.
The kit's example's scaffold (`apps/web/src/plugins/example-feature/server.ts`, `ui.ts`) is the
worked example.

**Turn a tree plugin into a package: `pnpm plugin convert <id>`.** Run it bare first: it prints
where every file goes (engine → `packages/plugin-<id>/src/`, its tests → `tests/`, scaffold files
stay at their app paths with a copy under `scaffold/`), the import counts, the dependencies, the
new barrel lines and surface record, and every import it could not rewrite, by kind, with file and
line. Show the person the plan and the left items, then `--apply` on a clean tree (undo:
`git checkout -- . && git clean -fd`), `pnpm install`, and the package's own `typecheck` script.
Each left kind names its fix: `engine-imports-scaffold` is the assembly above, done first;
`app-written` names the kit form that takes the context; `crossing` wants the engine module
exported through `./public` or `./testing`. The plugin's tests do not run until those are settled.
Then fill the README's `TODO(author)` lines and release it as the next major.
`packages/plugin-example-feature/` is a converted plugin, its README completed: the model to copy
(its version follows the kit's and it has no `release.json`, because the kit ships it; a plugin
repository releases its own).

**Test only your own contributions to anything shared.** A test over a registry other plugins also
write to (providers, tools, nav, events) asserts that the plugin's OWN entries are there —
`expectOwnContributions('<id>', items, [...])` from `@testkit/unit` — never that the whole list is
exactly these: the kit's plugin matrix installs every published plugin together, and an exact list
fails there and in any app with a second plugin.

**Ship a skill with anything a person has to SET UP or OPERATE.** A plugin that needs an app
registered somewhere, a secret created, a console clicked, or an error decoded should carry an
agent skill that drives those steps and coaches the human through the ones only they can do. Put it
at `skills/<id>/SKILL.md` (or `skills/<id>-<what>/`) in the plugin repository — frontmatter
`name: <dir>` and a `description:` that says when to use it — list the directory in the manifest's
`"skills"`, and `add` installs it at `.claude/skills/<dir>/`. Companion files (`reference.md`, one
file per provider) sit beside SKILL.md and travel with it. Never put it under the repository's own
`.claude/`, which is never copied. `pnpm plugin export` writes installed skills back to `skills/`.
A skill may also carry the script a **`claudeHooks`** entry runs (`node
"$CLAUDE_PROJECT_DIR/.claude/skills/<dir>/<script>.mjs"` — the only command shape allowed), and
content the developer should own goes in **`hostFiles`** (`docs/<id>/`, `apps/web/public/<id>/`,
`apps/web/src/host/<id>/`, imported as `@/host/<id>/…`). `reference.md` has both.

A plugin that builds on another (`requires.plugins: ["connectors"]`) is proved in CI by the kit's
`plugin-ci.yml` with its requirements installed FIRST, resolved by id from the same repository — so
the plugin it needs must live in that checkout too, and the proof starts from the highest `minKit`
across the set. List every plugin in `plugin_subdirs`; each is proved with its own requirements
installed.

## 7. Hand back

End the turn with `AskUserQuestion`, not a paragraph. After an install: **run it** (`pnpm dev` and
open the plugin's page), **provision its resources** (`/rf-provision`, if it declared bindings —
they type that one themselves), **install another**, or **stop**.

## Rules

- **Read the printed plan, show it, and get a human yes before `--apply`.** A plugin has full Worker
  and database access; this stop is the only review there is.
- **Never copy a plugin's migration**, and never touch `apps/web/migrations/meta/`. The host
  generates its own once the schema barrel line exists.
- **Never edit `.rocketflare.json`, `.rocketflare.local.json` or any of the six barrels by hand.**
  The script writes them, and `pnpm plugin check` is what proves the two halves agree.
- **Never write a resource id into a wrangler toml.** A declared binding is `pnpm provision
  cloudflare <env>`'s job, per environment, into both files.
- **Never `kit.` for a plugin's AG-UI CUSTOM events** — that namespace is the kit's, and a
  third-party client is entitled to ignore it. Use `<id>.`.
- **Expand and contract; never rename.** Add a column or a table, migrate, then remove the old one
  in a later release — drizzle-kit's rename prompt has no non-interactive answer.
- A plugin writes only inside its own roots. A file outside them is a refusal, not a warning: an
  install has to stay reversible by deleting a directory.
- `rm -rf .upgrade` is always safe — it is a cache.
