---
name: rf-adapt
description: Renames a fresh copy of the kit to the person's app (package scope, Worker, database, CLI, themes, domain), then walks the rows that need a human, such as the brand, the logo and the licence. Use when someone asks to rename the kit, give a fresh copy its own name, or adapt it to their app.
argument-hint: "<slug> [\"Display Name\"] [--domain example.com] [--colour #hex|hue]"
---

# Adapt: rename the kit to your app

> **This app's additions.** If `docs/app/skills/rf-adapt.md` exists, read it first. It may add steps and narrow this skill, never relax a clean tree before the rename, so it is one reviewable diff; where it tries to, this skill wins.

`packages/kit-tools/bin/rename.mjs` does the mechanical part; [checklist.md](checklist.md) holds the rows that
need a person; [adapting.md](adapting.md) §1 says what each name becomes. The slug is required (lowercase, digits, hyphens). With none in `$ARGUMENTS`, take `app.slug`,
`app.name` and `app.domain` from `docs/design/design.json` and confirm them in one line; otherwise ask.

## 1. A fresh copy on a clean tree

```bash
git status --short
git log --oneline | head -3
pnpm dev:db:status
```

- A dirty tree: stop and ask them to commit or set the work aside.
- The kit's own history (many commits, no `Start from Rocketflare`): they are renaming the kit itself. Go on
  only if they confirm.
- This checkout has a dev database: `pnpm dev:db:down` **now**. The rename changes its volume's name, and the
  old one can then be removed only by hand.

## 2. Dry run: show the table, ask before writing

```bash
node packages/kit-tools/bin/rename.mjs --dry-run $ARGUMENTS
```

Show the derived names (slug, snake, UPPER, domain), the replacement totals and the careful rows (`--verbose` adds the
per-file table and every kit-only file). Confirm the display
name and domain in particular, then ask: **apply?**

Row (l), when it appears, lists names an outside system may own, in text the app wrote. Show each; after the
apply, put back the ones that name something outside this repository.

## 3. Apply

```bash
node packages/kit-tools/bin/rename.mjs $ARGUMENTS
```

Use a 10-minute timeout: it also installs and formats. If the install fails offline, re-run with
`--skip-install`, and later
`pnpm install && node packages/kit-tools/bin/plugin-api-doc.mjs && pnpm lint:fix`.

`packages/kit-*` and `packages/plugin-*` keep the kit's names. **Never edit a file there to finish the
rename.**

## 4. Walk the checklist

Go through [checklist.md](checklist.md) **one row at a time**: (a) to (f), (g) if `pnpm plugin list` printed
anything, then (h). Run each row's check, show the result, and say "nothing to do" or make the change, with
their yes for a design choice (colour, logo, domain, licence).

## 5. Verify and commit

```bash
pnpm gate
grep -rn "@rocketflare/" apps --include=*.ts --include=*.tsx | grep -v "@rocketflare/kit-\|@rocketflare/plugin-\|@rocketflare/shared"
```

The gate passes and the grep prints nothing. Never weaken or delete a test to pass: one that fails on their
brand or copy is a kit defect to report.

In the root `CLAUDE.md`, under `## This app`, write two or three lines: what the app is, and the domains it
starts with. A domain's own rules go in its folder's `CLAUDE.md`, never here. Then, after reading `git diff --stat`:

```bash
git add -A && git commit -m "Rename to <slug>"
```

## 6. Hand back

[adapting.md](adapting.md) §2 to §6 is what a renamed app may want next: the ids of the examples, removing chat or the
knowledge base, one organisation only, another embedding dimension.

Say that the example domains are not in the app: they are read in `packages/kit-examples`, and
`pnpm examples add <id>` copies one in. `pnpm examples` lists what else the copy still carries, and
`pnpm examples remove --all` takes that out. Run either only when asked: the plan first, then `--apply`, then the
steps it prints.

End with `AskUserQuestion`: run it (`/rf-setup`), deploy it (`/rf-provision`, which they type), or stop here.
