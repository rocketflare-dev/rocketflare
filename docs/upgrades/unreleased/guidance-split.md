---
breaking: false
migrations: []
areas: [docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

Every agent guidance file now has one owner: the kit's text lives in `KIT.md` files and `.claude/rules/kit/`, replaced whole on upgrade, and each `CLAUDE.md` is the app's, opening with `@KIT.md`.

- Each kit `CLAUDE.md` (the root and 22 directories) moved whole to a sibling `KIT.md`. The `CLAUDE.md` left in its place is the app's: `@KIT.md` on line 1, an ownership comment, and (at the root) a `## This app` heading. Claude Code loads the import with the file and caps each at 40,000 characters separately, so the kit's half and the app's half each have the whole cap.
- The eight shipped rules moved to `.claude/rules/kit/` with their `paths:` unchanged. Any rule elsewhere under `.claude/rules/` is the app's; `.claude/rules/app/` by convention.
- `.rocketflare.json` gains `guidance`: `kit` (every `KIT.md`, `.claude/rules/kit/`, the `rf-*` skills, `SETUP.md`, `docs/CONCEPTS.md`, `docs/DEPLOY.md` and the other kit documents) and `app` (every `CLAUDE.md`, `.claude/rules/app/`, `docs/app/`). An app records its own capabilities in `docs/app/CONCEPTS.md`, not in the kit's.
- `packages/kit-tools/src/upgrade/guidance-split.mjs` tells a copy's own text from the kit's (a block equal to one of any kit release is the kit's), for the replant to move a 0.x copy's text into the app's files. From 1.0, `kit:upgrade` replaces a kit guidance file only while the app has not changed it (otherwise it leaves the file and writes the kit's diff), and never writes an app-owned one.
- The guard leaves the app's guidance open and steers an edit to the kit's toward the app file. `/rf-agent-docs` checks every `CLAUDE.md` beside a `KIT.md` imports it, and in a copy reports a stale reference in kit text as a warning.
- `.claude/settings.json` is unchanged and still yours (`manual`): its kit hooks call kit-owned scripts.

## How to apply

- A copy on 0.x does not port this: 1.0 is the replant release. The replant (not shipped yet) carries the copy's own guidance across with `guidance-split.mjs`: each `CLAUDE.md` becomes the kit's stub followed by the copy's own text from it; each old rule's own text goes to `.claude/rules/app/<name>.md` with the same `paths:`; the copy's own sections of `docs/CONCEPTS.md`, `SETUP.md` or `docs/DEPLOY.md` go to `docs/app/<name>.md`.
- Text that resembles a kit line but differs is kept inside an HTML comment (not loaded). Keep what is still true as a sentence of the app's own above the comment, then delete the comment.
- Under `## This app` in the root `CLAUDE.md`, write two or three lines on what the app is and, if you removed parts of the kit, which ("this app has no knowledge base"): the kit's text still describes them.
- From now on, write the app's conventions in its `CLAUDE.md` files and `.claude/rules/app/`, and its capabilities in `docs/app/CONCEPTS.md`. Text added to a `KIT.md`, a kit rule or a kit document stops that file taking the kit's changes: the next upgrade leaves it and writes the kit's diff.

## Conflicts to expect

None as patch rejects: no guidance file is patched. A per-directory `CLAUDE.md` over 40,000 characters of the app's own text stays over the cap after the split; split it by subject into the directories it describes.

## Verify

- `head -1 apps/web/src/ui/CLAUDE.md` prints `@KIT.md`, and `ls .claude/rules/kit` lists the eight kit rules.
- `node .claude/skills/rf-agent-docs/check.mjs --quiet` exits 0.
- `pnpm test config apps/web/tests/config/guidance-split.test.ts` passes.
- No kit text is left in any `CLAUDE.md`, and every block of the app's own guidance is in a `CLAUDE.md`, `.claude/rules/app/` or `docs/app/`.
