---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin check`'s tenant-isolation check now counts the organisations a test makes through a helper, whether the helper is defined in the test file or in a test-support file it imports.

- Before, only `createTestTenant` calls written in the test file itself counted, so moving a helper such as `tenantWithOwner()` into a shared fixtures file made a real isolation test fail the check (`<id>:isolation`).
- Now `isolationEvidenceFollowing` (`packages/kit-tools/src/plugins/internal/plugin-lib.mjs`) follows the test's relative imports, up to two hops and only inside the plugin's own `tests/` tree, and each call to a tenant-making helper counts as the organisations it makes. A creation inside a helper's body counts through the helper's calls, so a helper called once is one organisation.
- The rule is otherwise unchanged: two organisations, and a name for the second or the property.

## How to apply

Take `packages/kit-tools/src/plugins/internal/plugin-lib.mjs`, `packages/kit-tools/src/plugins/internal/plugin-lib.d.mts` and `packages/kit-tools/bin/plugin.mjs`.

## Conflicts to expect

None expected: the files are kit tooling a copy does not edit.

## Verify

A plugin whose isolation test calls `tenantWithOwner()` twice from `../fixtures.ts` passes `pnpm plugin check`.
