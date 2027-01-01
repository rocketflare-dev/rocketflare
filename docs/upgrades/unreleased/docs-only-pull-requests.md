---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

In CI, a pull request that changes nothing but documents or a release's version runs every gate step except most of the tests. It still runs the tests that read the changed files, the kit checks among them.

- Documents are Markdown outside `apps/`, `packages/`, `scripts/` and folders with a leading dot, and the pages and pictures in `docs/`. `CLAUDE.md`, `KIT.md` and `AGENTS.md` are not in the list, and nor is a document the app's code imports or names.
- A release's version is the top-level `version` of a `package.json`, and `kit.version` or a surface's `source.version` in `.rocketflare.json`.
- Anything else in the change, or a diff that cannot be read, runs the full gate. The `Gate` check always runs, and its log says what was skipped and why.
- Such a run leaves no record, so the merge to `main` runs every test.
- `deploy.yml` counts only CI runs of a push as proof that a commit passed, and no longer a pull request's. A tag on a commit that only a pull request tested is gated again.
- `pnpm gate` on a laptop is unchanged. `pnpm gate --changed` now sees the old path of a renamed file too.

## How to apply

- Take both changes to `ci.yml` together: `pnpm gate --pull-request` in a step with `id: gate`, and the record step's `if: steps.gate.outputs.tests == 'all'`. With the first alone, `main` skips its gate on a run that skipped tests. <!-- applies: edited .github/workflows/ci.yml -->

## Conflicts to expect

- `.github/workflows/ci.yml` → the gate step and the record's condition → take the kit's, and keep the app's own steps.

## Verify

- A pull request that edits one page in `docs/` passes `Gate` with `most tests skipped` in its log, and the run on `main` after the merge runs every test.
