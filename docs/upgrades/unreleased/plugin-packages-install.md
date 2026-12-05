---
breaking: false
migrations: []
areas: [plugins, scripts, tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin add|upgrade|remove|export|list|check` now install and maintain a plugin whose release is a sealed package (`packages/plugin-<id>/` plus a scaffold), with the same checks `kit:upgrade` makes.

- A source is a plugin package when its plugin folder holds `plugin.json` beside `package.json` and no `rocketflare-plugin.json`. Plugins copied in as files take the path they always took. Nothing changes for them.
- `add` fetches the folder into `.upgrade/plugins/`. It checks the release against its own `release.json`: every file must hash as listed, and nothing may be extra but `docs/upgrades/`. A path that escapes, a case twin, a symlink or a git-ignored target is refused. It then checks the API table and plans every write before making the first:
  - the package, byte for byte;
  - the scaffold, in the app's names;
  - the barrel lines (`@rocketflare/plugin-<id>/server`, `…/contracts`, `…/schema`, or an assembly file);
  - `"@rocketflare/plugin-<id>": "workspace:*"` in each consumer's `package.json`;
  - the surface;
  - the `.rocketflare.lock` `plugins.<id>` row.

  A scaffold path the app already holds with other bytes is refused, with exit 7. The plan is printed; `--apply` writes it.
- `upgrade` replaces the package whole. It carries a saved `kit:own plugin-<id> patch` across, or refuses and names the hunk. It refuses an ejected package and writes the release's diff. It treats the scaffold as `kit:upgrade` does: an untouched file is replaced; a changed file is left alone, with the diff written; a deleted file stays deleted; a new file is added.
- `remove` deletes the package and the scaffold files still as born, then unwires the plugin. Tables and toml blocks are left. A file the app changed or added in the plugin's folders, a patched or ejected package, and the app's own plugin package all need `--force-app-owned`.
- `pnpm plugin add packages/plugin-<id>` wires an app's own plugin package, which has nothing to fetch. `pnpm plugin export <dir> [--check]` writes a package's `uses`, `hashes` and `release.json`.
- A plugin copied as files whose next release is a package is refused by `upgrade`, which prints the manual steps.
- Library pieces gained parameters, all optional, with behaviour unchanged without them:
  - `extractTree` (`prefix`, `into`) and `listTree` (`prefix`);
  - `verifyReleaseTree` (`read`, `label`, `ignore`);
  - `pluginLockRow` (`scaffold`).

  `lockTextWithPlugin` is new. `patchTarget`, `notWritable` and `writeEntry` are exported.

## How to apply

- Take `packages/kit-tools` whole: it is sealed, and `kit:upgrade` swaps it.
- An app with a test that holds `packages/shared` to an import allow-list should take the `shared-imports.test.ts` change: `@rocketflare/plugin-<id>` is allowed in `src/plugins/index.ts` and as a dependency.
- Take the new "Plugin packages" paragraphs in `apps/web/src/plugins/KIT.md`, the `rf-plugin` skill and `docs/CONCEPTS.md` §16.

## Conflicts to expect

`apps/web/tests/config/shared-imports.test.ts` → `unlisted` and the manifest check gain `pluginPackageAllowed` → keep the copy's own allow-list entries and add the kit's helper.

## Verify

- `pnpm plugin list` lists the installed plugins as before.
- `pnpm test config packages/kit-tools/tests/config/plugin-package-commands.test.ts` passes.
