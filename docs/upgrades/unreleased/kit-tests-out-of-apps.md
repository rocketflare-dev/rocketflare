---
breaking: false
migrations: []
areas: [tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Three tests of the test kit's own suites leave the app's gate for kit-testkit's tests: an app no longer runs them, nor spends database time on them, unless it asks (`TEST_KIT_PACKAGES=kit-testkit`).

- `apps/web/tests/config/platform-conformance-imports.test.ts` → `packages/kit-testkit/tests/config/platform-conformance-imports.test.ts`.
- `apps/web/tests/api/roles-conformance-matrices.test.ts` (the roles suite over four synthetic matrices) → `packages/kit-testkit/tests/api/roles-conformance-matrices.test.ts`, with its own host; `apps/web/tests/api/roles-host.ts` now serves only the app as composed (no `matrix` argument).
- `apps/web/tests/config/driver-conformance.test.ts` scans only `tests/driver/`; the scan of the two suite files (and the marker's one allowed skip) is `packages/kit-testkit/tests/config/conformance-suites-skip-nothing.test.ts`.
- kit-testkit gains the dev dependency `typescript6` (`npm:typescript@6.0.3`) for the moved scanners.

## How to apply

- Delete `apps/web/tests/config/platform-conformance-imports.test.ts` and `apps/web/tests/api/roles-conformance-matrices.test.ts` if the upgrade left them (it does when you changed them).
- Take the release's `apps/web/tests/config/driver-conformance.test.ts` and `apps/web/tests/api/roles-host.ts`; a `rolesImplementation(name, matrix)` call of your own builds its host the way the test kit's matrices test does.

## Conflicts to expect

`roles-host.ts` → you added a matrix of your own → keep your file, or copy the host from `packages/kit-testkit/tests/api/roles-conformance-matrices.test.ts` beside your test.

## Verify

- `pnpm test config apps/web/tests/config/driver-conformance.test.ts` and `pnpm test api apps/web/tests/api/roles-conformance.test.ts` pass.
- `TEST_KIT_PACKAGES=kit-testkit pnpm test config packages/kit-testkit/tests/config/conformance-suites-skip-nothing.test.ts` passes.
