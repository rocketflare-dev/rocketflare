---
name: rf-plugin
description: Install, upgrade, remove and audit Rocketflare plugins — a plugin is a git repository copied into this app, not an npm package. Use when someone asks to add a plugin, pull in a plugin's later releases, uninstall one, check the installed set, or author a plugin of their own.
argument-hint: "[add [<id|repo|path>] | upgrade <id> | remove <id> | list [--available] | check | convert <id>]"
---

# /rf-plugin — the capabilities this app installs

> **This app's additions.** If `docs/app/skills/rf-plugin.md` exists, read it before you start: it is the app's addition to this skill (its own warnings, limits and steps), never replaced by an upgrade. It may add steps and narrow the skill, never relax this skill's non-negotiables: showing the plan and getting an explicit yes before every `--apply`, never chaining the two; where it tries to, this skill wins.

A plugin is a **git repository copied into this app**, exactly like the kit itself: never an npm
registry package, never a build artefact. It lands as a workspace package,
`packages/plugin-<id>/` (`plugin.json` beside `package.json`), byte for byte, plus its scaffold in
the app's names, and it reaches the host through six barrel files and nothing else. In the other
direction it imports the kit only through the DECLARED entries — `@rocketflare/kit-sdk/*` (the
context family), `@rocketflare/kit-contracts/plugins/api`, the CLI's `@rocketflare/kit-cli/plugins/*`,
`@testkit/*` — and receives everything else as injected context. `docs/plugin-surface.json` is the
generated list of that surface; a plugin's derived `uses` is checked against the ledger by name.
`docs/CONCEPTS.md` §16 is the design; `apps/web/src/plugins/KIT.md` is the seam; `reference.md`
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

Expect a clean tree, one line per installed plugin (`id  version  repo  installedAt`), and either `✔ n plugin(s) check out: …` or `No plugins installed.`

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
**local path** is read directly, which is the authoring loop (step 6). A local path with `@<ref>`
is mirrored and read at that ref; with no `repo` in its manifest, the app records the checkout's
`origin` URL (its absolute path when it has none), and `plugin upgrade` fetches from there.
Expect a plan headed
`Add plugin <id> <version> (a package) in <app>` and ending **"Undo after --apply: …"**:

- `verified: every file hashes as its release.json lists` — say plugin releases are not signed:
  the check proves the release is whole, not who made it.
- **Requirements** — what it needs of this app (`requires`: `surfaces` and `plugins`) and the
  secrets it declares. An unmet one is `✖`, **exit 6 with nothing written** — report it and stop.
- `warning:` lines about the kit — never a refusal: this kit outside the plugin's `"kit"` range (a
  semver range in its `plugin.json`, `">=1.0.0 <2"`), a name the plugin imports that this kit's
  ledger (`packages/kit-tools/ledger/`) lacks (with its replacement import when it moved), or a deprecated one.
  Report each: `plugin check` (which runs the package's typecheck) after the install is the proof
  whether it still builds.
- `Package` (byte for byte, never translated) and `Scaffold added` (the app's files from now on,
  in its names).
- `Claude Code hooks` — only when the plugin declares `claudeHooks`: each hook it merges into
  `.claude/settings.json`. They run inside the person's coding agent, so **show these lines
  verbatim** and say what each does before asking for the yes.
- `Host files` — only when it declares `hostFiles`: each file seeded where absent, then THEIRS —
  upgrade never touches them and remove leaves them.
- `Barrel lines` — the exact line each barrel gains (`worker-exports.ts` only when the plugin
  ships a Durable Object or Workflow class).
- `Dependencies`, `Secrets`, `Records` (the `.rocketflare.json` surface), the toml declarations
  `pnpm provision` will write.
- **`Files that run code`** — read each with the person before `--apply`.
- `Then, in order:` — the commands `--apply` runs after the files (`pnpm install` …), and
  `Tables: …` with the migration to generate.

Summarise it in three or four lines — what the plugin is, what it adds, what tables it wants, and
**every human step from step 3 it will need** — then **ask** (`AskUserQuestion`): install it, or
stop. On yes:

```
pnpm plugin add <repo|path>[@ref] --apply
```

Expect `✔ n file(s) written or deleted`, then each command it runs. A refusal writes nothing and
names the way out: a release that does not match its `release.json` (exit 1, report it to the
plugin), an app file where the scaffold lands or the plugin already installed (exit 7: move it,
commit, re-run), an ignored path. A release copied as files (`rocketflare-plugin.json`, no
package) is refused (exit 5): its next release must be a package, or convert it (step 6). Then do
step 3 — **the app does not typecheck or run until the tables exist.**

## 3. The steps the plan printed

The script does not do these. An **agent** step is an instruction plus a check — run the
command, then run the assertion. A **human** step is a decision: stop, and ask — a secret's
VALUE, a migration containing `DROP`, `--archive`, retiring a Durable Object namespace, deleting a
live Cloudflare resource. Each applies only when the plugin declares the thing it is about.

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
  left is a rule a released plugin cannot retroactively satisfy. A `kit-range` warning is this kit
  outside the plugin's `"kit"` range; an `api-outside` one an import outside the kit's plugin
  entries.
- `note: …` — a state that is legitimately fine, or a silence worth knowing about: a plugin
  declaring no `"kit"` range (so no kit version is ever checked against it), or a vendored plugin,
  whose range is not checked: it shipped inside the kit.
- `✔ n plugin(s) check out` — nothing to do.

`pnpm plugin check <id>` scopes the lines and the exit code to one plugin (collisions with the
others stay in scope) and ends with a line counting the other plugins' findings: use it to judge
the plugin you just touched, and plain `check` for the whole tree.

A `--apply` refused with *"another command is writing this checkout: `…` (pid n, …)"* means a
plugin, `kit:upgrade` or rename run is still going: wait for it, never delete
`.upgrade/tree.lock` while that pid is alive.

Use `pnpm plugin check --json` when you are driving rather than reading: `{ format, ok, plugins,
failures, warnings, notes }`, and every failure carries `file`, `line`, `problem`, `fix` and `assert` as
fields rather than as a sentence you have to parse.

`check` does not verify a plugin's migration. A page that 500s with `relation "…" does not exist`
means step 3's first row was never done: run `pnpm db:generate` and look at what it writes.

An app-owned package whose `plugin.json` `uses` or `release.json` is stale (`<id>:uses-undeclared`,
or `plugin export --check` failing) names its fix: `pnpm plugin export packages/plugin-<id>`.
Run it, and commit both files with the change, after every edit to the package's code (a
typecheck fix included). A changed export of one app-owned package reaches every plugin package
that imports it: after the edit, run plain `pnpm plugin check`, not only `check <id>`.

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

**Upgrade** takes the plugin's *own* later releases, merging the package as `kit:upgrade` merges
a kit package:

```
pnpm plugin upgrade <id> [--to <ref>]        # the plan
pnpm plugin upgrade <id> [--to <ref>] --apply
```

With no `--to` it moves to the plugin's newest release of either tag form (above); `--to X.Y.Z`
means its own `<id>-vX.Y.Z` when that tag exists. The plan's sections are what to show the person:

- **Package**: a file the app has not edited is replaced; one it edited is merged three ways
  (base: the installed release's file); a conflict is written into the file with git's markers
  ("Conflicts (resolve before the gate)", the release's diff under `.upgrade/plugins/<id>/`):
  resolve it with the person, as in a git merge; `kit:verify` fails until no marker is left. One
  that cannot be marked (a binary file, a merge that places a name twice) keeps the app's file
  with the release's beside it: its change is not offered again, so take what the app wants now.
- **Scaffold**: untouched files replaced; a file the app changed is merged three ways with the
  release's change (base: the installed release's file in the app's names): a clean merge is
  written (read it in `git diff` with the person), a conflict or a merge that places a name twice
  keeps the app's file with the release's diff (and the merge, markers and all) under
  `.upgrade/plugins/<id>/<release>/suggestions/` (offer to carry it over by hand); deleted ones stay
  deleted, files the release dropped left in place as the app's own.
- `Dependencies`, `Files that run code`, the `warning:` lines about the kit, as for `add`.

A plugin whose `repo` cannot be reached stops with **exit 3**. The app's own plugin package
(recorded `appOwned`, or `repo` `.`) answers that there is no release to upgrade from: edit it in
place. A **vendored** plugin (its `source.repo` is this kit's own repository — `example-feature`
is one) answers *"upgrade it with `pnpm kit:upgrade`"* and does nothing.

**Remove** is the mirror, and it takes the data with it:

```
pnpm plugin remove <id>                       # the plan: directories, barrel lines, tables
pnpm plugin remove <id> --archive --apply     # --archive first copies each table into schema `archive`
pnpm db:generate --name plugin-<id>-remove    # → DROP TABLE …; read it, then pnpm db:migrate
```

A plugin another installed plugin `requires` is **exit 6 with nothing written**: remove the
dependents first. Ask about `--archive` **before** applying — after the drop it is not a choice any more. Orphaned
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

### The package on remove, the kit's example and the app's own

- **remove** deletes the package and the scaffold files still as born. Refused, naming them,
  while the plugin's folders hold files the person changed or added (offer to move them into a
  domain of their own first); `--force-app-owned` deletes those too (git keeps them) — ask
  first. It leaves the toml blocks (the plan lists them).
- **The kit's example, `packages/plugin-example-feature/`**, is held to the kit's own release
  manifest: `kit:verify` treats it as a kit package, `kit:upgrade` moves it, and `plugin upgrade
  example-feature` says so and does nothing. `plugin remove example-feature` (or `pnpm examples
  remove example-feature`) removes it as any package.
- **The app's own plugin package**: `pnpm plugin add packages/plugin-<id>` wires it (nothing to
  fetch or verify); `remove` deletes it only with `--force-app-owned`. `pnpm plugin export <dir>
  [--check]` writes a package's `plugin.json` `uses` and its `release.json` (the plugin
  repository's CI runs `--check`).

## 6. Authoring a plugin

The loop is a local path:

```
pnpm plugin add ../rocketflare-plugin-<id> --apply   # a local path is read directly, nothing fetched
# edit packages/plugin-<id>/ in place; the host's own `pnpm test` runs its tests
pnpm plugin export <id> --in-place                    # rewrite its plugin.json `uses` and release.json
```

Then copy the package folder back to the plugin repository and commit it there. **In the kit
itself, never commit the wiring** (the barrel lines, the surface, the package): it would reach
every copy made from that commit. Stage by path while authoring, and check `git status --short`
before every commit. (`--local`, the sidecar install, is for a plugin copied as files and is
refused for a package.)

Cutting a plugin release: there is **no `pnpm plugin:release`**, and an app cannot cut one. A
plugin's maintainer releases it from a kit checkout. Its version lives in one place, the
package's `plugin.json`: `pnpm plugin add` reads it from there.

What the plugin's code may and may not do — namespacing, the declared import entries, the
module-evaluation trap, each `ServerPlugin` / `UiPlugin` slot, the isolation test it owns — is
`apps/web/src/plugins/KIT.md`; read it before writing plugin code. Two `plugin.json` keys carry
its compatibility, and only one of them is written by a person: a top-level **`"kit"`**, a semver
range of the kit releases it supports (`">=1.0.0 <2"`), and **`uses`**, the kit names it imports.
**Never hand-write `uses`**: `pnpm plugin export` derives it from the plugin's own imports.
Re-export after any change to what the plugin imports; export also turns an old `minKit` floor into
a range and drops the `hashes` older releases recorded. `plugin check` re-derives `uses` from the
source and compares each name with this kit's ledger: a name the kit lacks fails, an import
outside the kit's plugin entries warns, and a kit outside the range warns. Then it runs the
package's own `typecheck` script, the proof that it builds (`--no-typecheck` skips it).

**Its cost at Worker startup is yours to keep down**: every app that installs it pays it in every
isolate. A heavy library goes behind `import()` on the path that uses it, a mount whose routes pull
one takes a loader. `pnpm build` names a never-at-startup library with its importer chain and
prints the plugin's share on its own line; `pnpm startup` profiles it, and `pnpm startup --cloud`
before a release. The practice: `.claude/rules/kit/worker-startup.md`.

**Put a sorted plugin together from its scaffold.** The engine imports no route, page or nav:
the scaffold's `apps/web/src/plugins/<id>/server.ts` calls `withRoutes(engine, { mounts,
publicMounts })` (`@rocketflare/kit-sdk/assembly`) and its `ui.ts` calls `withPages(engineUi, {
routes, nav, … })` (`@rocketflare/kit-sdk/ui-wiring`); the manifest names them in
`scaffold.assembly { server, ui, cli }` and `plugin add` writes barrel lines that import them. An
engine file importing the scaffold fails `plugin check`. A protocol router (paths fixed by an
outside specification) stays in the engine's own `mounts`. The kit's example's scaffold
(`apps/web/src/plugins/example-feature/server.ts`, `ui.ts`) is the worked example.

**A plugin copied as files (installed in the app with its manifest at
`apps/web/src/plugins/<id>/plugin.json`; `rocketflare-plugin.json` in its source repository)
becomes a package: `pnpm plugin convert <id>`.** `add`, `upgrade` and `check` refuse one until then. Run it bare first: it prints
where every file goes (engine → `packages/plugin-<id>/src/`, its tests → `tests/`, scaffold files
stay at their app paths with a copy under `scaffold/`, a Node-only file of its `scripts/` →
`packages/plugin-<id>/scripts/`, outside `src/`), the import counts, the dependencies, the
new barrel lines and surface record, and every import it could not rewrite, by kind, with file and
line. Show the person the plan and the left items, then `--apply` on a clean tree (undo:
`git checkout -- . && git clean -fd`), `pnpm install`, and the package's own `typecheck` script.
Each left kind names its fix: `engine-imports-scaffold` is the assembly above, done first;
`app-written` names the kit form that takes the context; `crossing` wants the engine module
exported through `./public` or `./testing`; `script` is an import a moved script could not
re-point (point it at a module of the package, or keep the script in the app's own `scripts/`). The plugin's tests do not run until those are settled.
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
the plugin it needs must live in that checkout too, and the proof runs against the kit releases
the set's `"kit"` ranges admit. List every plugin in `plugin_subdirs`; each is proved with its own requirements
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
