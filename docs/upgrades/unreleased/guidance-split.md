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
- `kit:upgrade` reads the target's lists. A changed kit-owned file is `replaced`: written whole, never patched, after the copy's own text in it moves to the app's file beside it. An app-owned file is `skipped-app-owned` once it exists.
- The guard opens the app's guidance and steers an edit to the kit's toward the app file. `/rf-agent-docs` checks every `CLAUDE.md` beside a `KIT.md` imports it, and in a copy reports a stale reference in kit text as a warning.
- `.claude/settings.json` is unchanged and still yours (`manual`): its kit hooks call kit-owned scripts.

## How to apply

- Run `pnpm kit:upgrade` as usual; the target release's upgrader does the split (class `guidance-split`). Each `CLAUDE.md` becomes the kit's stub followed by your own text from it; each old rule's own text goes to `.claude/rules/app/<name>.md` with the same `paths:`, and `.claude/rules/<name>.md` is removed; your own sections of `docs/CONCEPTS.md`, `SETUP.md` or `docs/DEPLOY.md` go to `docs/app/<name>.md`. The report prints one `moved` line per file.
- Read each `moved` file. Text the upgrader could not tell from an edit of a kit line is inside an HTML comment headed `kit:upgrade <version>: text in … that resembles the kit's but differs` (not loaded). Keep what is still true as a sentence of the app's own above the comment, then delete the comment.
- Under `## This app` in the root `CLAUDE.md`, write two or three lines on what the app is and, if you removed parts of the kit, which ("this app has no knowledge base"): the kit's text still describes them.
- From now on, write the app's conventions in its `CLAUDE.md` files and `.claude/rules/app/`, and its capabilities in `docs/app/CONCEPTS.md`. Text added to a `KIT.md`, a kit rule or a kit document is moved out by the next upgrade.
- A copy on an older upgrader (below the hand-over) plans with its own: it reports the `CLAUDE.md` files as patch conflicts. Upgrade to a release with the hand-over first, as the upgrade stop says.

## Conflicts to expect

None as patch rejects: no guidance file is patched. A per-directory `CLAUDE.md` over 40,000 characters of the app's own text stays over the cap after the split; split it by subject into the directories it describes.

## Verify

- `head -1 apps/web/src/ui/CLAUDE.md` prints `@KIT.md`, and `ls .claude/rules/kit` lists the eight kit rules.
- `node .claude/skills/rf-agent-docs/check.mjs --quiet` exits 0.
- `pnpm test config apps/web/tests/config/guidance-split.test.ts` passes.
- `git diff --cached --stat` shows no kit text left in any `CLAUDE.md`, and every block of your own guidance in a `CLAUDE.md`, `.claude/rules/app/` or `docs/app/`.
