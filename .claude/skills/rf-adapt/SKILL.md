---
name: rf-adapt
description: Rename a fresh copy of the kit to your app (package scope, worker, database, CLI, themes, domain), then walk the rows that need a human. Use when someone asks to rename the kit, give a fresh copy its own name, or adapt it to their app.
argument-hint: "<slug> [\"Display Name\"] [--domain example.com] [--colour #hex|hue]"
---

# Adapt — rename the kit to your app

> **This app's additions.** If `docs/app/skills/rf-adapt.md` exists, read it before you start: it is the app's addition to this skill (its own warnings, limits and steps), never replaced by an upgrade. It may add steps and narrow the skill, never relax this skill's non-negotiables: a clean tree before the rename, so it is one reviewable diff; where it tries to, this skill wins.

`docs/ADAPTING.md` §1 is a 20-row find/replace table. `packages/kit-tools/bin/rename.mjs` does the mechanical
rows in one pass and reports the six that need a person; `checklist.md` beside this file walks
those six, plus a seventh — (g) — when a plugin is installed. You drive both. Every step ends with
what the user should see.

Arguments: `$ARGUMENTS` — the slug is required (`my-app`: lowercase, digits, hyphens); the display
name, `--domain` and `--colour` are optional. No slug: if `docs/design/design.json` exists (written
by `/rf-design`), take `app.slug`, `app.name` and `app.domain` from it and confirm them in one line;
otherwise ask for one before doing anything.

## 1. Confirm this is a fresh copy on a clean tree

```
git status --short
git log --oneline | head -3
```

Expect: no output from `git status --short`, and a first commit like `Start from Rocketflare`
(`docs/ADAPTING.md` §0). If the tree is dirty, stop and ask the user to commit or stash — the
rename must be one reviewable diff. If the history is the kit's own (many commits, no "Start from"
line), say so: they are renaming the kit itself, not a copy. Proceed only if they confirm.

Also check for a dev database: `pnpm dev:db:status`. If this checkout has one, tell the user to
run `pnpm dev:db:down` **now**: the rename changes the compose file's volume name, so the old
volume is left behind and can only be removed by hand (the rename's row (b) explains how).

## 2. Dry run — show the table, ask before writing

```
node packages/kit-tools/bin/rename.mjs --dry-run $ARGUMENTS
```

Expect exit 0, a table of `file → replacements per token class` ending in a `TOTAL` row, then the
six careful rows (a)–(f) and a "nothing written" line. Show the user the header line (the derived
`slug · snake · UPPER · domain`), the TOTAL row, and the careful rows. Confirm the derived names
are what they want — the display name and domain in particular — then ask: **apply?**

**Row (l), when it appears, lists names an outside system may own** (a web address on another host,
`linear-rocketflare`, an MCP tool prefix) found in text the app wrote before the rename: the kit's
own files have none. Show each to the user; after the apply, put back the ones that name something
outside this repository (an issue tracker's workspace keeps its name whatever the app is called).

Exit 2 is a usage problem (bad slug, missing value): show the message and fix the arguments.

**An installed plugin's scaffold is renamed too; its package is not.** The table is one row per
FILE, so a plugin's scaffold appears as ordinary rows under `apps/web/src/plugins/<id>/`,
`packages/shared/src/plugins/<id>/` and `apps/cli/src/plugins/<id>/`. Its package,
`packages/plugin-<id>/`, is never translated (row (g) of `checklist.md`).

## 3. Apply

```
node packages/kit-tools/bin/rename.mjs $ARGUMENTS
```

Use a 10-minute timeout: the script runs `pnpm install` (relinks `@<slug>/*`, rewrites the
lockfile), `node packages/kit-tools/bin/plugin-api-doc.mjs` and `pnpm lint:fix` (the new name re-wraps some
lines) at the end. Expect `wrote N files.`, the install and biome output, then the verify line.
If `pnpm install` fails (offline), re-run with `--skip-install` and tell the user to run
`pnpm install && node packages/kit-tools/bin/plugin-api-doc.mjs && pnpm lint:fix` later.

The rename never touches `packages/kit-*`. Those are the kit packages: every app starts with the
release's bytes under the kit's names (`@rocketflare/kit-*`, `@rocketflare/shared`), and
`pnpm kit:verify` lists any file the app later edits. It lists none right after the rename.

## 4. Walk the checklist

Open `checklist.md` (this directory) and go through rows (a)–(f) **one at a time**, in order —
then (g) if `pnpm plugin list` printed anything, then (h), the licence. For each: say what to check, run the "how to check"
command, show the result, and either confirm "nothing to do" or make the change the row describes —
with the user's yes for anything that is a design choice (colour, logo, domain). Rows (a), (c), (d)
are usually already done by the script; (b) is a database decision; (e) and (f) are the user's
brand (applied from `docs/design/brand.css` when the design has one) and (f) includes the sign-in
panel's image and tagline; (g) verifies that the
rename reached the installed plugins; (h) makes the app's `LICENSE` its owner's, taken from
`design.json` `owner` when there is one.

## 5. Verify

```
pnpm gate
```

`pnpm gate` runs `kit:verify`, lint, typecheck, test and build, and starts the test database itself
(Docker must be running). Expect every step green, including
`packages/kit-testkit/checks/config/wrangler-parity.test.ts` (staging suffixes) and `packages/kit-testkit/checks/config/contrast.test.ts` (if the
colour changed). A contrast floor or other kit budget only warns in an app, and the brand, theme
and copy are the app's to change (`docs/CONCEPTS.md` §13.6): a test that fails on that choice is
a kit defect to report, not a reason to change the brand. Never weaken or delete a test to pass:
one goes only when a kit package test asserts the exact case, or it guards nothing. The kit's names stay in the kit packages and in imports of them
(`@rocketflare/kit-*`, `@rocketflare/plugin-*`, `@rocketflare/shared`); any other
`@rocketflare/` left in `apps/` is a name the pass could not see:
`grep -rn "@rocketflare/" apps --include=*.ts --include=*.tsx | grep -v "@rocketflare/kit-\|@rocketflare/plugin-\|@rocketflare/shared"`
should be empty.

Never edit a file under `packages/kit-*` to finish the rename. To change kit behaviour later,
`docs/CONCEPTS.md` §13.3: the public API or the scaffold first, an edit to the package file when
neither carries it.

Then `git diff --stat` and commit: `git add -A && git commit -m "Rename to <slug>"` (`-a` would
leave out a file the rename added).

**The app's own guidance.** The root `CLAUDE.md` is the app's (it opens with `@KIT.md`, the kit's
text, which `kit:upgrade` replaces while the app has not changed it). Under its `## This app` heading, write two or three lines:
what the app is (its name and purpose, from `docs/design/design.json` when there is one) and the
domains it starts with. Commit them with the rename.

## 6. Hand back

Tell the user:

- `docs/ADAPTING.md` §0–§1 still describe the copy and the rename in the kit's terms, on purpose
  (the rename skips what sits between its `<!-- rename:off -->` and `<!-- rename:on -->` markers):
  they are done, and §2 onwards is the app's.
- The kit's examples (agents, the two example domains, the reference plugin, three CLI commands)
  leave with one command once they are not wanted: `pnpm examples` lists them, and `docs/ADAPTING.md`
  §2 has the rest. Run it yourself only when they ask (or `/rf-start` §4 does): plan first,
  `pnpm examples remove --all`, show it, then `pnpm examples remove --all --apply`, then the steps
  it prints (`pnpm db:generate --name remove-examples`, `pnpm db:migrate`, `pnpm gate`) and a commit.

Then **end the turn with `AskUserQuestion`** rather than a paragraph — the same as `/rf-setup` does.
The choices after a rename are: **run it** (`/rf-setup`, or `SETUP.md` Part 1 by hand), **deploy it**
(`/rf-provision` — they type it themselves), **walk the six careful rows** (`checklist.md` beside this
file), or **stop here**.
