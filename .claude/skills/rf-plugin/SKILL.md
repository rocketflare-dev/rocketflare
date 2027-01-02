---
name: rf-plugin
description: Installs, upgrades, removes, audits and converts Rocketflare plugins, which are git repositories copied into this app and not npm packages. Use when someone asks to add a plugin or a capability such as analytics or sign-in with their identity provider, see which plugins exist, take a plugin's later release, uninstall one, check the installed set, or write a plugin of their own.
argument-hint: "[add [<id|repo|path>] | upgrade <id> | remove <id> | list [--available] | check | convert <id>]"
---

# /rf-plugin: the capabilities this app installs

> **This app's additions.** If `docs/app/skills/rf-plugin.md` exists, read it first. It may add steps and narrow this skill, never relax showing the plan and getting an explicit yes before every `--apply`; where it tries to, this skill wins.

**A plugin gets full Worker and database access, so installing one is as trusting as merging a pull
request. Show the plan and get an explicit yes before every `--apply`. Never chain the two.** That stop
is the only review there is.

Follow the steps exactly for `add`, `upgrade` and `remove`; authoring (step 6) is judgement.
`$ARGUMENTS` is the command and its target. With none, run step 4 and ask what they want. `add` with no
target shows the catalogue and asks which one, never "which repository?".

- **Before anyone writes a plugin**, check that none does the job (`pnpm plugin list --available`), then
  decide domain or plugin by `docs/CONCEPTS.md` §20: the app's own concepts are a domain
  (`/rf-how-do-i`).
- **Connecting a vendor** (its API, SDK or MCP server), in a plugin or a domain, is `/rf-integrate`.
- **Never hand-edit** `.rocketflare.json`, `.rocketflare.local.json` or the six barrels, never copy a
  plugin's migration or touch `apps/web/migrations/meta/`, and never type a resource id into a wrangler
  toml: the commands below write them.
- [reference.md](reference.md): "What you want to do" when writing plugin code, "Exit codes" when a
  command refuses, the manifest's fields, and "Identity and SSO".
- [adopt-as-domain.md](adopt-as-domain.md): moving an app-owned plugin into a domain.

## 1. Check the ground

```bash
git status --short && pnpm plugin list && pnpm plugin check
```

On a dirty tree, ask them to commit or set the work aside: an install should be one reviewable diff
(`--allow-dirty` overrides, on their word).

## 2. `add`: read the plan, then ask

**No id given?** `pnpm plugin list --available` shows what is published, read live, marking the installed
ones. Ask (`AskUserQuestion`) which to install.

- Never offer one listed as deprecated: tell them what its line says to use instead.
- A `Commercial plugins` block is licensed separately: say so and point at its `licence:` line.
- Exit 3 means the repository could not be reached: say so and stop. Never answer from memory.
- `--json` documents open with `format`. This skill knows `1`; on a higher number, stop and say the tools
  are newer than the skill.

```bash
pnpm plugin add <id|repo|path>[@ref] [--subdir <dir>]
```

A bare id resolves through the same catalogue at the plugin's newest release; `<id>@X.Y.Z` pins one. An
id in neither repository is not published: ask for the repository. A local path is read directly.

Read the plan and tell the person, in three or four lines, what the plugin is, what it adds, the tables it
wants, and every step from step 3 it will need. Also:

- **`Claude Code hooks`**: show these lines verbatim and say what each does. They run inside the person's
  coding agent.
- **`Files that run code`**: read each with the person.
- **Requirements**: an unmet one is `✖`, exit 6, nothing written. Report it and stop.
- `warning:` lines about the kit (a version outside its range, a missing or deprecated name): report each.
  The typecheck in `plugin check` settles whether it still builds.
- **Dependency clashes**: a person decides whether the plugin's range replaces the app's.
- The hash check proves the release is whole, not who made it: releases are not signed.

On their yes, run the same command with `--apply`. A refusal writes nothing and names the way out; relay
it. Then do step 3: the app does not run until the tables exist.

**Several at once**: read every plan first, then copy them all and do the rest once. One that requires another comes
after it.

```bash
pnpm plugin add <id> --apply --no-checks                  # the first, on a clean tree
pnpm plugin add <id> --apply --no-checks --allow-dirty    # each of the others
pnpm plugin finish                                        # install and generate, for all of them
pnpm db:generate --name plugins-<names>                   # one migration for their tables: read the SQL
pnpm gate                                                 # typechecks every plugin, and how they fit together
```

`finish` stops at the first failure: fix what it names and run it again. Until it has run the app does not build.

## 3. The steps the plan printed

Only those for what the plugin declares. **Person** means stop and ask.

| What | Who | How | Check |
|---|---|---|---|
| The migration | you | `pnpm db:generate --name plugin-<id>-<version>`, **read the SQL**, `pnpm db:migrate` | a `CREATE TABLE` for each declared table. A `DROP` is the person's decision |
| An install fragment (`migrations/` in the repository) | you | `pnpm db:generate --custom --name plugin-<id>-install`, paste the named file in | data only: DDL comes from the schema |
| Bindings, crons, prefixes, `[vars]`, Durable Object tags | the person types it (`/rf-provision`) | `pnpm provision cloudflare <env>` per environment | `plugin declarations written` for both tomls |
| A secret's key | you | add `KEY=` to `apps/web/.dev.vars.example` | in that file and in neither toml |
| A secret's value | **person** | `pnpm provision secrets <env>` | `wrangler secret list` names the key |
| The gate | you | `pnpm gate` | exit 0. A failure here is the install |

Commit once, `Install plugin <id>@<version>`.

## 4. `list` and `check`: the audit

```bash
pnpm plugin list
pnpm plugin check          # the whole tree
pnpm plugin check <id>     # one plugin's lines and exit code; its collisions with others still count, and no other is typechecked
```

Each `✖` line is `<file>:<line> <what is wrong> — <the exact change>`: do what it says. `warn:` and
`note:` lines do not change the exit code. Use `--json` when a script reads it. `pnpm gate` runs the part of it an app
can break; the rest is for the plugin's author.

- **A published plugin's fault is fixed by its next release, never by editing its files here.** The app's
  own plugin is fixed in place.
- `uses-undeclared`, or a stale `release.json`: `pnpm plugin export packages/plugin-<id>`, and commit both
  files.
- `egress`: ask the person, from what the handler does, "can this tool send your data outside your
  organisation?", then set `egress:` on the tool. **Never default it to `false`.** `trifecta`:
  `.claude/rules/kit/tools.md`, "The trifecta".
- A page failing with `relation "…" does not exist` is step 3's migration not done; `check` cannot see it.
- "another command is writing this checkout: … (pid n, …)": wait. Never delete `.upgrade/tree.lock` while
  that pid is alive.

## 5. `upgrade` and `remove`

```bash
pnpm plugin upgrade <id> [--to <ref>]            # the plan; then the same with --apply
```

Show the person the plan's sections, as for `add`. After `--apply`:

- A conflict in the **package** is in the file with git's markers: resolve it with the person
  (`pnpm kit:verify` fails until none is left). One that cannot be marked keeps the app's file with the
  release's beside it and is not offered again: take what the app wants now.
- A changed **scaffold** file is merged when clean: read it in `git diff`. Otherwise the app's file stays
  and the change is under `.upgrade/plugins/<id>/<release>/suggestions/`: offer to carry it over.
- Then step 3's migration, and the gate.

The app's own plugin has no release to upgrade from, and `example-feature` moves with `pnpm kit:upgrade`.

**Remove takes the data with it**, and after the drop there is no archive to take. Before applying:

1. `pnpm plugin remove <id>` prints the plan. Exit 6 means another plugin requires it: remove that first.
2. Ask whether to keep a copy: `--archive` copies each table into schema `archive`.
3. Grep `apps/web/src/*/index.ts` for the id. A domain that lists it in `dependsOn` breaks: tell the person
   which, and take the edge and its imports out first.
4. A refusal naming files the person changed or added: offer to move them to a domain.
   `--force-app-owned` deletes them, and an app-owned package; ask first.

```bash
pnpm plugin remove <id> [--archive] --apply
pnpm db:generate --name plugin-<id>-remove       # DROP TABLE …: read it with the person
pnpm db:migrate
```

Generating the drop is part of the removal. Relay what is **left in place** (seeded host files, toml
blocks) and the Cloudflare resources to delete by hand. Retiring a Durable Object's namespace deletes
everything stored in it: the person decides.

**Moving an app-owned plugin into a domain is not a removal**: follow [adopt-as-domain.md](adopt-as-domain.md), and none
of the removal steps above. Commit the copied files before the plugin is removed. Its tables stay, so **never generate
the drop migration**: `pnpm db:generate` must print "No schema changes".

## 6. Authoring a plugin

Read `apps/web/src/plugins/KIT.md` first, then `.claude/rules/kit/plugin-server.md`, `plugin-ui.md` and
`testing-plugins.md`. The model to copy is `packages/plugin-example-feature/` with its scaffold
`apps/web/src/plugins/example-feature/`.

```bash
pnpm plugin add ../rocketflare-plugin-<id> --apply     # a local path is read directly
# edit packages/plugin-<id>/ in place
pnpm test --kit plugin-<id>                             # its package tests
pnpm plugin export <id> --in-place                      # plugin.json `uses` and release.json
pnpm plugin check <id>
```

Then copy the package folder back to the plugin's repository and commit it there.

- **A plugin that uses a key or a sign-in of an outside service, whatever else it does**: `/rf-integrate` with `--in <id>`
  for that part, never a table, a settings tab or a sealed key of its own. `plugin check` fails it.
- The app's own plugin lives at `packages/plugin-<id>/` in the app (`pnpm integration new <id> --new-plugin` starts one that
  connects a service); `pnpm plugin add packages/plugin-<id>`
  wires it.
- CI is the kit's `plugin-ci.yml`: reference.md, "CI in a plugin's own repository". A plugin named in
  `requires.plugins` must be in the same repository.

**Converting a plugin copied as files** (manifest at `apps/web/src/plugins/<id>/plugin.json`, or
`rocketflare-plugin.json` in its repository), which `add`, `upgrade` and `check` refuse:

1. `pnpm plugin convert <id>`: show the person the plan and the items it leaves.
2. On a clean tree and their yes, `pnpm plugin convert <id> --apply`, then `pnpm install`.
3. Settle each left item, `engine-imports-scaffold` first (attach routes and pages from the scaffold with
   `withRoutes` and `withPages`). `app-written` names the kit form to use; `crossing` wants the module
   exported through `./public` or `./testing`; `script` is an import to point at the package, or a script
   to keep in the app's own `scripts/`.
4. Run the package's `typecheck` and tests, and fill the README's `TODO(author)` lines. It releases as the
   next major.

## 7. Hand back

End with `AskUserQuestion`. After an install: run it (`pnpm dev`, the plugin's page), provision its
resources (`/rf-provision`, which they type), install another, or stop.
