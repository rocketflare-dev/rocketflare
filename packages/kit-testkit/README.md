# @rocketflare/kit-testkit

What tests are written against: the two front doors (`@testkit/integration`, the real app over a real
database; `@testkit/unit`, context builders), the fixtures, the conformance suites an app runs over its
own composition, the kit checks, and what vitest runs around the tests.

**Not here:** the app under test, which hands itself in through `provideTestApp`
(`apps/web/tests/test-app.ts`). How to write a test, where it lives and how to run it:
`.claude/rules/kit/testing.md`, `.claude/rules/kit/testing-api.md`,
`.claude/rules/kit/testing-plugins.md`.

## Where it sits

Imports: `@rocketflare/kit-agents`, `@rocketflare/kit-ai`, `@rocketflare/kit-cli`,
`@rocketflare/kit-contracts`, `@rocketflare/kit-core`, `@rocketflare/kit-integrations`, `@rocketflare/kit-mcp`,
`@rocketflare/kit-platform-cloudflare`, `@rocketflare/kit-sdk`, `@rocketflare/kit-tools`,
`@rocketflare/kit-ui`; its fixture app also `@rocketflare/kit-examples`, whose examples it wires.

`@testkit/*` resolves the public entries only, and in test configurations only.

`@testkit/integrations`: `fakeVendor`, `connectAs`, `tenantIsolationCases`, `overMcpCases`, and `deliverWebhook` (a vendor's delivery, signed or not, to an endpoint address or an app address, through the whole app). `callToolInChat` (`@testkit/integration`) asks for a tool in chat and answers its approval.

## Folders

| Folder | What lives there |
|---|---|
| (root) | the two front doors a test imports (`integration`, `unit`), the register of real database handles they hand out, and the UI assembly with no app that `integration` offers |
| `conformance/` | the suites an app runs over its own composition: the database driver, the role matrix, the units’ hooks |
| `fixtures/` | what the app’s own tests build on: the app under test and the units it composes, the database, the Worker bindings’ fakes, sign-in, roles, the platform, requests, AI doubles, plugins, MCP, knowledge facts, the fixture agents and events, the UI fixtures |
| `internal/` | what the kit's own tests share and an app's do not |
| `setup/` | what vitest runs around the tests: the global and per-file setup, which files share a registry, the latency factor, the network guard |

Beside `src/`: `checks/`, the kit checks every app's gate runs, and `kit-app/`, the fixture app package tests
run over.

## How it works

A fixture that needs the app reads it through `testApp()`, which the setup files load in a `beforeAll`.
**So call `testApp()` and `renderWithProviders` in a hook or a test, never while a module loads.**

### The conformance suites

A contract is a rule a part of the kit must keep, whoever implements it. Its suite takes the implementation as
an argument, and `conformance('<id>', title, body)` declares it.

| Contracts | Run in an app's gate by |
|---|---|
| `database:driver` | `checks/driver/`, under each driver the app uses |
| `platform:*` | `checks/platform/`, only where `apps/web/src/kit.ts` builds a platform other than Cloudflare's, over what `apps/web/tests/test-app.ts` hands in |
| `roles` | `checks/api/roles-conformance.test.ts`, over the app's matrix |
| `route:<area>` | `checks/api/route-conformance.test.ts`, over the app, under the kit's default cells |
| `units:hooks` | nothing: its subject is the kit's dispatchers (`pnpm test --kit kit-testkit`) |

- **A suite follows the app, never pins it.** It reads the app's tenancy mode (`closedHere`), its units
  (`composes`, `whenComposed`) and its roles (`roleThatCan`)
- Waiving a route case: `.claude/skills/rf-how-do-i/other-questions.md`, "A test". Only the route suites take
  waivers: a platform, driver, roles or unit-hooks suite that fails is a defect
- A kit route the app mounts behind its own `environmentGated` flag needs that flag under `routeFeatures` in
  `apps/web/src/kit-checks.ts`, or every case answers 404

Role matrices (`withAppRoleMatrix`, `withRoleMatrix`): `.claude/rules/kit/testing-plugins.md`.

### What an app's test drives the kit's engines with

Never a kit-internal module. Use:

| For | Fixture |
|---|---|
| an agent run step by step: start, continue, answer, park, read | `fixtures/agent-runs` (`runAgent` in `integration` is the one call form) |
| a scripted model or decision, a stored trace | `fixtures/ai` |
| users, organisations, sessions, keys, invitations, flags | `fixtures/auth` |
| every binding fake by name | `fixtures/bindings`, `unit` |
| knowledge search, entity types, fact seeds | `fixtures/knowledge-facts` |
| which units the app composes | `fixtures/composition` |
| what plugins this checkout has | `fixtures/plugins` |
| that reads start together, or how many queries ran | `fixtures/statements`: count round trips, never time them |
| UI session rules, store resets, a fake socket, a stale tab, an agent run and an upload ticket as their routes answer | `fixtures/ui` |

### Driver conformance

`checks/driver/` runs the database suites under the driver the environment selects: `postgres` in `pnpm test`,
`neon` on a Neon branch.

- **Each test states one equivalence and passes unchanged under both drivers.** Setup may choose what to dial;
  an expectation may not differ
- **A test that fails under one driver is a hole in the seam**: normalise it in
  `packages/kit-core/src/db/client.ts`, or ban the pattern in
  `packages/kit-testkit/checks/config/driver-results.test.ts`. Never weaken the test
- Probe a query both plain and inside `db.transaction(…)`: under `neon` they are two different clients. Open
  through `openDatabase`

## Where a new thing goes

- **A helper an app's tests need:** `fixtures/`; re-exported from `integration.ts` if a plugin's tests need it
- **A helper only the kit's tests share:** `internal/`
- **A contract's suite:** `conformance/`, a platform capability under `platform/`, a route under `routes/`
- **A kit check:** a thin file in `checks/<kind>/`, its body a suite here or a scanner in
  `packages/kit-tools/src/checks/`. It reads the app only through `testApp()`, `composedUnits()` and
  `kitCheckInput('<key>')` (keys: `packages/kit-contracts/src/checks.ts`)
- **Something that needs the app's code:** a field of what `provideTestApp` takes, never an import

## Rules you must not break

- **Never import the app**: no `apps/web` path and no `@/`
- **Nothing in a `src/` folder imports `@testkit`**, or it reaches the bundle
- **A context builder takes only a database handle the harness gave out**, so a test of data runs on Postgres
- A setup that changes state puts it back after each file: files share a module registry
  (`setup/isolation.ts`)
- `setup/kit-roles.ts` stays last in a project's `setupFiles`

## Testing it

What a package test may import and how to run it: `.claude/rules/kit/testing.md`.

- `pnpm test api config packages/kit-testkit/tests` (in an app: `pnpm test --kit kit-testkit`)
- `pnpm --filter @rocketflare/kit-testkit typecheck`
