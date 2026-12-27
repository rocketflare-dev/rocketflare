---
breaking: false
migrations: []
areas: [docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

GitHub collapses every file a kit command generates in a pull request, not only the schema snapshots.

- `.gitattributes` marks the SDK and test kit references, `docs/plugin-api.md`, the export ledgers, the plugin surface, the release manifest, the test kit's fixture app and `worker-configuration.d.ts`. A migration's SQL stays open.
- `.claude/rules/kit/testing.md` says how to find the cause of a test that fails only under load.

## How to apply

- A `.gitattributes` of the app's own: keep it, and add the kit's lines. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
