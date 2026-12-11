---
breaking: false
migrations: []
areas: [config]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Three kit-tools tests that run the plugin CLI over the whole checkout no longer time out in a larger app on a 2-vCPU CI runner.

- In `plugin-lib.test.ts`, the tests are `checks this checkout…`, `defers a vendored upgrade…` and `reports the audit as DATA…`. They ran under the `config` project's 20 s limit, which fits the kit's own tree. The walk grows with the app: in an app with several domains it took 72–85 s on GitHub's default runner under the full suite.
- They now have their own limit, 180 s. `TEST_LATENCY_FACTOR` raises it as it raises every other limit.
- The two `check` tests share one `plugin check --json` run instead of walking the checkout twice. The vendored plugin is read from the JSON's `vendored` and `kit` fields, not from the text report.
- They run in an app's gate only when the app edits `packages/kit-tools`.

## How to apply

- Nothing to do: the change is in `packages/kit-tools`, which the upgrade replaces.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/plugin-lib.test.ts` passes.
