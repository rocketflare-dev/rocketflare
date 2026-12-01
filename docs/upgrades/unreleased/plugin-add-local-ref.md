---
breaking: false
migrations: []
areas: [config]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin add <local path>@<ref>` now installs the plugin as it is at that ref; it used to read the checkout's working tree, ignore the ref, and still name it in the plan.

- A local path with no ref is unchanged: the working tree, read in place, for the authoring loop (`--local`, `plugin export`).
- With a ref, the local repository is mirrored under `.upgrade/plugins/` and read at the ref, as a URL is. A ref the repository does not have is refused by name.
- Behaviour an app could notice: an install from a local checkout at a tag can now differ from the earlier, wrong install. It now matches the release named in the plan.

## How to apply

- Take `scripts/plugin.mjs` (`openSource`).
- A plugin installed earlier from `<local path>@<ref>` may hold the working tree's files, not the tag's. Compare its `version` in `.rocketflare.json` (or `.rocketflare.local.json`) with the tag's manifest; if they differ, `pnpm plugin remove <id>` and add it again at the tag.

## Conflicts to expect

`scripts/plugin.mjs` → `openSource` reads a local directory only when no ref was given, and mirrors the absolute path otherwise. Keep any local change to the mirror call; take both conditions.

## Verify

- `pnpm plugin add <a local plugin checkout>@<an older tag> --subdir <dir>` prints `Plugin <id>@<that tag's version>` and the tag's commit, not the checked-out one.
- The same command without `@<tag>` still prints the working tree's version.
