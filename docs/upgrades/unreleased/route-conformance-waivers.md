---
breaking: false
migrations: []
areas: [tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

An app that changed a scaffold route's behaviour on purpose can waive that one route conformance case instead of taking the whole suite out of its run.

- **`RouteHost.waive`** (`@testkit/conformance/routes/host`): a map from `'<contract> <case id>'` (`'route:documents D3'`) to a reason. The waived case is skipped with `waived: <reason>` in the output; every other case runs.
- **Refused before any test runs:** a key that names no case; a reason under 30 characters or five words; a `permission` case with a bare reason (it takes `{ reason, replacedBy }`, `replacedBy` an app test file that names the case key); every `authentication` and `tenant-isolation` case, the generated `<route id>:sign-in` and `<route id>:session-only` cases included. A waiver no case matched fails the file after its tests.
- **Case ids are public names**, listed with what each guards in `packages/kit-testkit/ROUTE-CASES.md` (generated; `packages/kit-testkit/tests/config/route-cases.test.ts` keeps it fresh and the table equal to the suites). A renamed case keeps its old key for a release (`ROUTE_CASE_ALIASES`). Four ids that two tests shared are split before they become public: `route:agents G17b`, `route:auth U8b` and `U10b`, `route:uploads L1b`.
- Only the route suites take waivers.
- `apps/web/tests/api/route-conformance.test.ts` gains an empty `waive: {}` with a comment.

## How to apply

- Take the test kit as released and the one `waive` line in `route-conformance.test.ts`.
- A copy that took a route suite out of its run (a deleted `describe<Area>Routes(host)` call) because one case failed: put the call back and waive that case with its reason. If the case is an authentication or tenant-isolation one, the route must keep that behaviour.

## Conflicts to expect

- `apps/web/tests/api/route-conformance.test.ts` → the host's last lines → keep the app's host, add `waive`.

## Verify

- `pnpm test api tests/api/route-conformance.test.ts` passes, and each waived case shows `waived: <reason>`.
