---
breaking: false
migrations: []
areas: [tooling, ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The UI bundle ceilings (start-up and view sizes) only ever warn now, in the kit repository as in an app, and the warning names the measure, the ceiling and each file that loads.

- `check-ui-bundle.mjs` puts a crossed `startUp` or `views` ceiling, and a view naming a module the build lacks, in its warnings whatever the severity, and exits 0: a `⚠` line with the gzip bytes or files, the ceiling and every file loaded with its own gzip bytes.
- Chunk discipline is unchanged: it fails in the kit repository and warns in an app. Protobuf in a chunk, not exactly one entry, a second copy of a shared library, a missing or stale build report and a driver the app does not resolve still fail everywhere.
- The success message prints a view the build could not measure as `home (beyond start-up): not measured (…)`, where it printed `home: undefined files, NaN kB`.
- `runUiBundleCheck(dist, options)` is the command as a function (its exit code, printing through `log` / `error`); `UiWeight` gains `loaded`.

## How to apply

- Nothing to do: the check is in the kit packages. A ceiling the app raised in `apps/web/vite.config.ts` only to pass the build may go back to the number it wants, since crossing it no longer fails. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- `pnpm build` passes and prints a `⚠` line when the start-up set is above `startUp.jsGzipBytes`.
- `pnpm gate` passes.
