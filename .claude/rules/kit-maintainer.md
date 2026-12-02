# Maintaining the kit

This file exists only in the kit repository. The rename deletes it (`kitOnly` in
`.rocketflare.json`), so an app built from the kit never loads it. It has no `paths:` front
matter on purpose: it is always loaded here.

## Kit-only guidance goes in kit-only files

Text about a tool or step that only the kit has belongs here, in `CONTRIBUTING.md` or under
`docs/plans/`. Never in a file a copy receives: `CLAUDE.md`, the other `.claude/rules/*.md`, a
per-directory `CLAUDE.md`, `docs/CONCEPTS.md`. A copy's upgrade ports those files, and text about a
tool it does not have arrives as a rejected patch. `tests/kit-only/kit-only-mentions.test.ts`
fails on a new mention; the fix is to move the text, not to add to its allowlist.

## Thin pages

`pnpm kit:thin-pages` gives every file under `ui/pages/` a thin/fat verdict (`CONTRIBUTING.md`,
"Thin pages"; plan §8.2). Its baseline, `scripts/kit-thin-pages-baseline.txt`, may only shrink:
move the work into `ui/hooks`, `ui/lib` or `ui/components`, then `--update`. Never change a rule to
make a line go away without saying so in the commit; a page that needs a decision goes in
`AWAITING_DECISION` with the decision in words.

## Package boundaries

`pnpm kit:boundaries` holds the kit to its future `packages/kit-*` boundaries
(`CONTRIBUTING.md`, "Package boundaries"; the plan is `docs/plans/hybrid-kit-1-0.md`).

- Four baselines, and all may only shrink: imports that cross a package line
  (`scripts/kit-boundaries-baseline.txt`), reads of a binding off an env object in kit code
  (`scripts/kit-boundaries-bindings-baseline.txt`), imports from a context inside `kit-ai`
  to a later one (`scripts/kit-boundaries-contexts-baseline.txt`), and imports of a package's
  module the importer may not reach (`scripts/kit-boundaries-internal-baseline.txt`).
- Every package lists its public modules (`PACKAGE_ENTRIES`) and the ones only other kit
  packages may import (`INTERNAL_ENTRIES`), written as future subpaths (`PACKAGE_ROOTS`). A new
  module meant for callers joins its package's list in its group, in the same commit as its first
  importer from outside. A plugin imports only the declared plugin entries; a published plugin's
  known deep import is recorded in `PUBLISHED_PLUGIN_CROSSINGS` with its reason, never in a
  baseline.
- `kit-ai` holds four contexts, lowest first: `spend`, `inference`, `knowledge`, `conversation`
  (`contexts` in the map; plan §17, decision 24). A new kit-ai file goes in one of them. If it
  needs a later context, take the value as a parameter or publish an event; do not add a line.
- After removing a crossing or a read, run `pnpm kit:boundaries --update` and commit the shorter
  file. Never edit a baseline by hand, and never hand-merge one: resolve the source, run
  `--update`, and check the result holds no line that neither parent had.
- `--report` lists what is left by package and kind; `--matrix` shows every import between
  groups, then between kit-ai's contexts.
- Import a type by name. Deriving it with `Parameters<typeof fn>` or `ReturnType<typeof fn>` to
  keep an import out of the lint hides the dependency and is not accepted.
- The package map is `scripts/lib/kit-packages.mjs`. Moving a file between packages usually means
  changing the map, not the path.
- Where source lives is `scripts/lib/source-roots.mjs`, and every guard reads it: a new guard that
  scans source takes its roots from there (`sourceRoots()`, or `sourceFiles()` in tests) and
  proves the package case on a fixture tree, never a hard-coded `apps/web/src`.
- A package file never imports `@/`, `@testkit` or a path out of its package: the lint reports it
  as a leaving import, and the Vite/Vitest plugin and the package's own typecheck refuse it.

## The 1.0 programme

- `docs/plans/hybrid-kit-1-0.md` §22 is the handover: what is done, what is in flight, what is
  next, and the rules learned. Read it before starting a slice; update it when one lands.
- `docs/plans/hybrid-kit-1-0-step-5.md` holds the platform and units design with an "as built"
  note per slice.
- A slice that touches the platform seam is verified on the real artefact as well as by tests:
  `pnpm seed` under plain Node, and `node scripts/wrangler-dev.mjs` on a free port. The test
  runner aliases `cloudflare:workers`, so an import mistake passes every test.
- A change to access-control code proves its tests with mutations and reports the table.

## Releases and the 0.51 line

- Copies upgrade by reading porting notes. A change with no fragment in
  `docs/upgrades/unreleased/` never reaches them (`docs/upgrades/README.md`).
- The upgrader that plans a jump is the target release's; the one that runs `--continue` is the
  copy's own. A note says what a copy must do by hand on the jump that delivers a fix.
- Once the 1.0 branch merges, `main` no longer cuts 0.51 releases. They come from a `0.51`
  maintenance branch cut from the last 0.51 tag, and take security and serious fixes only.
