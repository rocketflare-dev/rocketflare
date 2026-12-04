---
breaking: false
migrations: []
areas: [ui, cli, tests, tooling, docs]
touches_surfaces: [example-sales]
requires_surfaces: []
manual: false
---

## What changed

The kit packages' own tests now pass in an app that rebranded, added config keys, changed role cells or added a role, a CLI test helper entry is published, and every kit script runs when started through a symlinked path.

- **Package tests hold in any app.** A sealed package's tests run in an app only when it patches or ejects that package (`TEST_SEALED_PACKAGES`), and some asserted what is true only in the kit repository. Each such assertion went one of three ways:
  - a package test that expects the kit's default cells now says so with `withKitDefaultRoles()` (`@rocketflare/kit-testkit/fixtures/roles`), so it runs under the kit's matrix whatever the app's is (72 files across kit-agents, kit-ai, kit-core, kit-mcp, kit-ui and plugin-example-feature);
  - `packages/kit-core/tests/config/units-grants.test.ts` builds its kit-core unit from a fixture matrix (`createKitCoreUnit(withCells(kitDefaultRoleMatrix(), …))`), not from the app's `@/kit`;
  - `packages/kit-core/tests/config/config-builder.test.ts` now checks that `AppConfig` is the composed config and holds the four package slices (`toExtend`). The exact equality, which only holds while the app's own slice is empty, moved to the kit-only `apps/web/tests/kit-only/config-type.test.ts`;
  - `packages/kit-tools/tests/config/brand-look.test.ts` and `keep-look.test.ts` read the look's hue from the token files instead of assuming the kit's 35. The kit's own hue is pinned in the kit-only `brand-values.test.ts`.
- **The `--flare` fallback keeps its contrast at every hue.** `packages/kit-ui/src/styles/kit.css` (and `styles/internal/tokens.ts`) derive it as `color-mix(in srgb, var(--color-warning) 40%, var(--color-neutral-content))`, where it was `in oklch … 50%`. The old mix took the hue the short way round the wheel, so an app that rotated only its hue dropped the dark rail's flare to 2.81:1 at worst (206 of 360 hues under the 3:1 floor). It now stays gold and passes both themes at every hue: the dark rail's worst is 3.49:1 at hue 94. On the default look the dark flare moves from L0.549 C0.084 H63 to L0.510 C0.078 H88. A theme that declares its own `--flare` is unchanged. `brand-look.test.ts` sweeps all 360 hues over the fallbacks alone.
- **`ROLE_PINS_WRITE=1` is byte-stable.** The pins writer (`packages/kit-testkit/src/internal/pins.ts`) leaves a file it would not change untouched. It rewrites only the entries whose answers changed, keeps each kept entry's exact text and the file's order, and lays out new entries as Biome would. Re-recording no longer churns the whole file.
- **Entry guards compare real paths.** Every script that is also imported runs its `main` under `isEntry(import.meta.url)` (`packages/kit-tools/src/repository/repo-paths.mjs`) instead of comparing `process.argv[1]` with the module URL as text. Started through a symlink (macOS's `/tmp` is `/private/tmp`), the old guard ran nothing and exited 0. That covers the kit-tools commands (`bundle`, `deployer`, `check-ui-bundle`, `design-lint`, `release-check`, `src/provision/patch-toml.ts`) and the rf-security audit's `audit.mjs` and `guard-hook.mjs`. The old guard let the audit's guard hook silently allow while an audit was active.
- **`@rocketflare/kit-testkit/fixtures/cli`** (new, a test kit fixture, so a domain's and a plugin's tests may import it): `commandTestContext({ contracts, routes, json?, loggedIn? })` returns a logged-in in-process context whose fetch answers by pathname and records each call, with output and log kept in memory. `jsonResponse` and `mockFetch` come with it. `FetchLike` is exported from `@rocketflare/kit-cli/plugins/api`. The example sales domain's CLI command has a test written with it (`apps/cli/src/example-sales/index.test.ts`; `apps/cli` gains the dev dependency `@rocketflare/kit-testkit`).
- **Docs**: `docs/CONCEPTS.md` §20 says one domain per feature and where code two domains share goes. `docs/ADAPTING.md` and `rf-how-do-i` point there.

## How to apply

- Take the kit packages as released. An app that patched or ejected a package keeps its own copy of the changed test files and reapplies the `withKitDefaultRoles()` line where it diverged.
- Take `apps/cli/src/example-sales/index.test.ts` if the app still has the `example-sales` example. Add `"@rocketflare/kit-testkit": "workspace:*"` to `apps/cli/package.json` `devDependencies` and run `pnpm install`. A domain's own CLI test can switch from copied helpers to `@rocketflare/kit-testkit/fixtures/cli`.
- An app script of its own that guards its `main` by comparing `process.argv[1]` with `import.meta.url` as text has the same defect: compare real paths instead (`isEntry` in `packages/kit-tools/src/repository/repo-paths.mjs` is four lines).

## Conflicts to expect

- `packages/kit-ui/src/styles/kit.css` → one line, the `--flare` fallback → take the kit's line unless the app tuned it.
- A package test the app patched → its `withKitDefaultRoles()` line and import → keep the app's edits, add the two lines.

## Verify

- `pnpm gate` passes.
- `pnpm design:lint` reports 0 bans.
- `ROLE_PINS_WRITE=1 pnpm test api packages/kit-core/tests/api/role-rules-reads.test.ts` leaves `git status` clean.
