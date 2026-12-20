---
paths:
  - apps/web/src/plugins/*/tests/**
  - packages/plugin-*/tests/**
  - packages/kit-testkit/src/**
  - packages/kit-testkit/checks/config/plugins.test.ts
  - packages/kit-testkit/checks/config/testkit-alias.test.ts
  - packages/kit-testkit/checks/config/shared-imports.test.ts
---

# Plugin tests

**A plugin tests its behaviour; the host tests that it is a well-formed plugin**
(`packages/kit-testkit/checks/config/plugins.test.ts`). The projects and the database rules:
`.claude/rules/kit/testing.md`; background work: `.claude/rules/kit/testing-api.md`.

- **Tests live inside the plugin**: the engine's in `packages/plugin-<id>/tests/{api,ui,config}`, the
  scaffold's in `apps/web/src/plugins/<id>/tests/`. An installed plugin's package tests run only when
  asked: `pnpm test --kit plugin-<id>`
- **Reach the harness through `@testkit`, never a relative path into `tests/`.** `@testkit/integration`
  drives the real app; `@testkit/unit` builds contexts (`makeRequestCtx`, `makeJobCtx`, `makeToolCtx`…).
  Build a context with those, never a hand-written literal. Never import `@testkit` from `src/`: the
  Worker build would bundle it
- A fake context may test branching, guards and response shape. **Anything that touches data runs on real
  Postgres**: the builders refuse a `db` that `setupTestDatabase` did not hand out
- **Every plugin with tables has a tenant-isolation case** through the real mount: tenant B can neither
  list, read nor delete tenant A's rows
  (`apps/web/src/plugins/example-feature/tests/api/routes/notes.test.ts`). A query surface of its own,
  such as cubes, proves it for every entry in its registry
- A restrictable resource is tested past every read path: an empty grant list is private, and a hidden
  row answers the same 404 as a missing one
- A cron task is tested by dispatching its expression, which proves the toml and the task agree
- A test over a shared registry asserts only its own entries (`expectOwnContributions`)
- A plugin's test runs under the kit's default role matrix. One about the app's calls
  `withAppRoleMatrix()`; `withRoleMatrix(m)` sets another for a file
- The default test env ships no environment-gated flag: pass
  `createTestEnv({ FEATURES_ENABLED: '<key>' })`
- `packages/shared/src/plugins/**` and a domain's contracts never import a composer (`ai/agents.ts`,
  `jobs.ts`, `permissions.ts`, `features.ts`, `realtime.ts`) at run time: the cycle crashes at load. A
  whole `import type` is fine, `import { type X }` is not
