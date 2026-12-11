---
breaking: false
migrations: []
areas: [docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

The testing rules now say how a test ships an environment-gated feature flag: `createTestEnv()` ships none, and a test passes `createTestEnv({ FEATURES_ENABLED: '<key>' })` as `request()`'s `env`. No code changed.

- 1.x's `createTestEnv()` does not read `FEATURES_ENABLED` from `.env.test` (0.x's did), and `request()` with no `env` builds a fresh one. So every route behind an `environmentGated` flag answers 404 `feature_disabled` by default, the dark deployment.
- The seam is public and already in use (the kit's `mcpTestEnv()` for `mcp`): `createTestEnv` and `request` from `@testkit/integration`, with `{ env }` as `request`'s third argument. A flag that is not environment-gated is set per organisation with `setTestFeature` (`@rocketflare/kit-testkit/fixtures/auth`).
- `.claude/rules/kit/testing.md` and `testing-plugins.md` say so.

## How to apply

- A `FEATURES_ENABLED=…` line in `apps/web/.env.test` does nothing under 1.x: delete it, and give the tests that need the flag shipped an env of their own, `const env = () => createTestEnv({ FEATURES_ENABLED: '<keys>' })`, passed to every `request(…, { env: env() })` and to the context builders' `env`.
- A test of the gate itself keeps `createTestEnv()` (or `createTestEnv({ FEATURES_ENABLED: '' })`): the default already ships nothing.

## Conflicts to expect

None.

## Verify

- A route test of the flag's routes answers 200 with the env and 404 `feature_disabled` without it.
