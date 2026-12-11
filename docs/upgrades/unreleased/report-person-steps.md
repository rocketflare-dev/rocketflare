---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

An upgrade's report no longer lists as "Done by this upgrade" a step that only a person can do: one about a deployed system, or one that holds only for some apps.

- A porting-note step whose named files the upgrade all replaced whole was listed as done. Now it stays in "What a person must do" when its prose (outside code spans) is about a deployed system (deploy, provision, production, staging, a dashboard, data residency or jurisdiction) or holds only for some apps ("An app that edited…", "An app already…", "If the app…").
- "If the upgrade left `<file>` alone" stays done when the upgrade took that file: whether it did is what the report knows.

## How to apply

- Nothing to do: the next upgrade's report sorts its steps this way.
- After an upgrade to 1.2.0 or earlier, read again its report's "Done by this upgrade" list for steps about a deployed system (moving storage into a jurisdiction, checking `cf-placement` on responses, `[placement]` in a provisioned app's tomls) and for steps that start "An app that…": they were for a person.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/upgrade-report-steps.test.ts` passes.
