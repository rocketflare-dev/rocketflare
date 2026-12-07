---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The replant's plugins step no longer raises two items for one import, or one item per file for an import that `plugin convert` left the same way everywhere.

- A rehearsal on a copy with app-owned plugins had a `plugin-rewrite` item and a `plugin-convert-left` item on each `@/plugins/api/peers` import. The import rewrite counts lines in the 0.x text and convert counts them in the rewritten text, so the pair matched by line only by chance. `settleRewriteItems` (`scripts/replant/plugins-lib.mjs`) now pairs them by file and specifier, takes the nearest line, and keeps convert's item. That item takes the rewrite's advice into its title and `detail.rewrite`.
- `groupConvertLeft` makes one item of the convert leftovers that leave the same import the same way. The item lists every site as `file:line`, and its `paths` name every file. A self-path stays one item per site. The 59 identical `allTables` items of that rehearsal are now one per package.
- `import-gone` (`scripts/replant/auto-close.mjs`, `importRefs`) closes a grouped item once none of its files imports the specifier. A change that deletes every file of the group closes it with that change.
- `done` and `done --batch` close a grouped item (itself, or by `--also`) only when none of its sites still imports the specifier, at each file's home now (`groupSitesLeft`). A change to one of its files used to close the whole group, leaving the other sites' imports with no item. A `--nothing` close is not checked.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-plugins.test.ts` passes.
