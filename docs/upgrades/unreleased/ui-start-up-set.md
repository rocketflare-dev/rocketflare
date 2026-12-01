---
breaking: false
migrations: []
areas: [ui, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

The UI build loads its start-up set as the entry, a `vendor` chunk and the bundler's runtime, and `check-ui-bundle` holds it to the app's ceilings and to one copy of each shared library.

- `apps/web/vite.config.ts` adds a grouping rule (`build.rolldownOptions.output.codeSplitting`): every module the entry imports statically (`$initial`) goes into the entry, or into `vendor` when it is a library's JavaScript. No lazy page's code can join either, and the stylesheet stays one file. Before, the bundler cut the same modules into a common chunk per group of pages sharing part of them, and the count moved with every import (the kit went 7, 21, then 11 files). Measured on the kit: the same 303 modules at start, 5 files instead of 13 (`theme-init.js`, the entry, `vendor`, the runtime, the stylesheet), 229.0 kB gzip instead of 235.7 kB; the same 34 lazy route chunks by name; the stylesheet byte-identical; 73 chunks instead of 81.
- The same file adds `uiBuildReport()` (`scripts/lib/ui-build-report.mjs`), a plugin that writes `dist/ui-build.json` beside `dist/ui` (not served) with the chunk graph and the app's budget: `startUp` (files and gzip bytes `index.html` loads) and `views` (Home's lazy sections, beyond the start-up set).
- `apps/web/scripts/check-ui-bundle.mjs` reads the report after every `build:ui` and fails above a ceiling, or on a second copy of a library the app and its UI share (`UI_SHARED_LIBRARIES`, new in `scripts/lib/source-roots.mjs`) among the bundle's modules. An installed plugin's modules, and a library only they import, are not counted against the app's ceilings, and a plugin's lazy chunk is never part of a view. The success line prints each measure beside its ceiling.
- New `apps/web/tests/config/ui-single-copy.test.ts`: every workspace package under `packages/` that declares one of those libraries resolves it to the same installed folder as `apps/web`, and a UI package takes it as a `peerDependency`. The bundle alone cannot show this: `resolve.dedupe` builds one React from two installed copies, as the test's Vite fixture shows.
- The kit's UI modules a page may import are the ones a block or area offers, never a block's parts (`.claude/rules/ui.md`, Data layer). `createKitUi`'s type parameters `AppQueryKeys` and `MergedQueryKeys` are now also exported from `ui/lib/kit-ui.tsx`.

## How to apply

- Take `scripts/lib/ui-build-report.mjs` and `.d.mts` (new), `scripts/lib/source-roots.mjs` and `.d.mts`, `apps/web/scripts/check-ui-bundle.mjs` and `.d.mts`, `apps/web/tests/config/ui-bundle-check.test.ts`, the new `apps/web/tests/config/ui-single-copy.test.ts`, and `apps/web/src/ui/lib/kit-ui.tsx`.
- In `apps/web/vite.config.ts`, import `uiBuildReport` and add it to `plugins`, and add the `build.rolldownOptions` block, both as in the kit's file. The check fails without the report, naming the plugin.
- Set the ceilings to the copy's own numbers: run `pnpm web build:ui` once with generous ones (`startUp: { files: 99, gzipBytes: 9_999_999 }`), read the measures the success line prints, and set each a little above them. A copy whose Home lays out other sections names their module in `views.home.modules` (the file whose `lazy(() => import(...))` calls load them), or drops the view.
- A copy with its own `build.rollupOptions.output.manualChunks` or `codeSplitting` rule keeps its own and merges the two groups in; check the printed start-up set afterwards.
- A copy page that imports a kit-ui block's part (a file under `components/<area>/` that the area does not offer, a private helper) switches to the module that offers it. Nothing fails on it yet in a copy; it stops resolving when the kit's UI becomes a package.

## Conflicts to expect

`apps/web/vite.config.ts` → the report plugin joins `plugins`, the `rolldownOptions` block joins `build` → keep the copy's own entries beside them.
`apps/web/scripts/check-ui-bundle.mjs` → the report checks are appended → keep any needles the copy added to `EAGER_FORBIDDEN` or `FORBIDDEN_ANYWHERE`.

## Verify

- `pnpm web build:ui` ends with `✔ ui bundle: … chunk discipline holds`, then `start-up: 5 files, …` and the Home line, each under its ceiling.
- `apps/web/dist/ui/index.html` loads `theme-init.js`, the entry, `rolldown-runtime-*.js`, `vendor-*.js` and one stylesheet.
- `pnpm test config apps/web/tests/config/ui-single-copy.test.ts apps/web/tests/config/ui-bundle-check.test.ts` passes.
- Sign in, open each top-level nav item and a settings tab: no chunk 404 and no console error.
