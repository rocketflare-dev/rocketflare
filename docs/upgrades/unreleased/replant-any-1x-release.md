---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A replant goes to the kit's newest 1.x release up to the workbench's own by default, and names the release it replants onto instead of "1.0" in its output, commits, report and guide.

- `check` and `plant` default `--to` to the kit repository's newest release tag from 1.0.0 up to the workbench's root `package.json` version (1.0.0 when none is later); a workbench never plants a release newer than its own tooling.
- `finish`'s report and hand-over name the release (`<kit-<version>>`, "the app checkout installs <version>"); the guidance and tests steps' commit subjects name it too.
- Item and note texts say "1.x" for the planted tree; a state file an earlier workbench wrote ("1.0 has …") still closes by rule.
- `docs/REPLANT.md`, `docs/replant/database.md` and the rf-replant skill speak of 1.x; the 1.0.0-only steps (a re-cut 1.0.0) are unchanged.
- `REPLANT_RELEASE` (the release a 0.x copy replants to rather than ports) stays 1.0.0.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-check.test.ts apps/web/tests/kit-only/replant-loop.test.ts` passes in the kit repository.
