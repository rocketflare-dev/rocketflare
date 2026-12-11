---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

An upgrade's report writes the package names in a porting note's steps and conflicts in the app's names, so a step such as `pnpm --filter @rocketflare/web …` names the app's own package.

- `.upgrade/<version>/report.md` "What a person must do": each `@rocketflare/<package>` in a note's "How to apply" and "Conflicts to expect" is written as the rename writes it in the app (`@<slug>/web`); the kit's packages (`@rocketflare/kit-*`) keep their names, and the note's prose about the kit is unchanged.
- Before, a step pasted into an app's own file (a workflow, a script) could name a package the app does not have, and `pnpm --filter` would match nothing.

## How to apply

- Nothing to do: `pnpm kit:upgrade` takes kit-tools, and the next upgrade's report is written in the app's names.
- If a command from an earlier report was pasted into the app with the kit's package name, change its `@rocketflare/web` to the app's (`grep -rn "@rocketflare/web" .github apps package.json`).

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/upgrade-report-steps.test.ts` passes.
