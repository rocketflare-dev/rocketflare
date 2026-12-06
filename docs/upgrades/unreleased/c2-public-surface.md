---
breaking: true
migrations: []
areas: [api, ui, tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-agents/./governance/loop-admission#OUTSIDE_RUN_AGENT_KEY
    change: removed
  - row: kit-agents/./governance/loop-admission#admissionOutsideRuntime
    change: removed
  - row: kit-agents/./governance/loop-admission#runLoopAdmission
    change: removed
  - row: kit-agents/./runs/triggers#agentTriggerSubscribers
    change: removed
  - row: kit-agents/./runs/triggers#bindableAgents
    change: removed
  - row: kit-agents/./runs/triggers#startBoundAgent
    change: removed
  - row: kit-ai/./knowledge/facts/resolve#DEFAULT_RESOLVE_MIN_SCORE
    change: removed
  - row: kit-ai/./knowledge/facts/resolve#defaultEntityResolver
    change: removed
  - row: kit-ai/./knowledge/facts/resolve#mentionFinderFor
    change: removed
  - row: kit-ai/./knowledge/facts/resolve#registrationTableIssues
    change: removed
  - row: kit-ai/./knowledge/facts/resolve#resolverFor
    change: removed
  - row: kit-ai/./knowledge/facts/resolve#rowSearchFor
    change: removed
  - row: kit-core/./events/registry#EventDefinition
    change: removed
  - row: kit-core/./events/registry#EventName
    change: removed
  - row: kit-core/./events/registry#EventPayload
    change: removed
  - row: kit-core/./events/registry#EventSourceUnit
    change: removed
  - row: kit-core/./events/registry#KIT_EVENT_SOURCE_ID
    change: removed
  - row: kit-core/./events/registry#KitEventName
    change: removed
  - row: kit-core/./events/registry#PluginEventName
    change: removed
  - row: kit-core/./events/registry#eventDefinition
    change: removed
  - row: kit-core/./events/registry#eventDefinitions
    change: removed
  - row: kit-core/./events/registry#isEventName
    change: removed
  - row: kit-core/./events/registry#isKitEventName
    change: removed
  - row: kit-core/./features/flags#hasFeature
    change: removed
  - row: kit-platform-cloudflare/./realtime#HubBindings
    change: removed
  - row: kit-platform-cloudflare/./realtime#cloudflareRealtime
    change: removed
  - row: kit-testkit/./conformance#ConformanceOptions
    change: removed
  - row: kit-testkit/./conformance#ConformanceSuite
    change: removed
  - row: kit-testkit/./conformance#conformance
    change: removed
  - row: kit-testkit/./conformance#contractOf
    change: removed
  - row: kit-testkit/./conformance#whenComposed
    change: removed
  - row: kit-testkit/./fixtures/fixture-events#BINDABLE_AGENT
    change: removed
  - row: kit-testkit/./fixtures/fixture-events#FIXTURE_EVENTS_ID
    change: removed
  - row: kit-testkit/./fixtures/fixture-events#OTHER_EVENT
    change: removed
  - row: kit-testkit/./fixtures/fixture-events#PLAIN_AGENT
    change: removed
  - row: kit-testkit/./fixtures/fixture-events#THING_HAPPENED
    change: removed
  - row: kit-testkit/./fixtures/fixture-events#TRIGGERED_AGENT
    change: removed
  - row: kit-testkit/./fixtures/fixture-events#ThingPayload
    change: removed
  - row: kit-testkit/./fixtures/fixture-events#fixtureEventsServer
    change: removed
  - row: kit-testkit/./fixtures/fixture-events#fixtureEventsShared
    change: removed
  - row: kit-testkit/./fixtures/fixture-events#flaky
    change: removed
  - row: kit-testkit/./fixtures/fixture-events#handled
    change: removed
  - row: kit-testkit/./fixtures/fixture-events#thingPayloadSchema
    change: removed
  - row: kit-testkit/./fixtures/fixture-events#withFixtureEventsServer
    change: removed
  - row: kit-testkit/./fixtures/fixture-events#withFixtureEventsShared
    change: removed
---

## What changed

The public surface is now what the kit's consumers import plus a short deliberate list; eight modules no consumer imported left it, and kit-internal imports from app or plugin code warn.

- Kit-internal now (what kit-sdk re-exported from them, it still does), each moved into its area's `internal/` folder: `kit-core` `features/flags` and `events/registry`, `kit-ai` `knowledge/facts/resolve`, `kit-agents` `runs/triggers` and `governance/loop-admission`, and the test kit's `fixtures/fixture-events` (now `internal/fixture-events`).
- Private now (nothing outside its package imports it): `@rocketflare/kit-platform-cloudflare/realtime`.
- The test kit's conformance marker (`@testkit/conformance`, `conformance/index.ts`) is private: the kit's suites hold it. `@testkit/conformance/*` (the suites) is unchanged.
- Kept public on purpose (`docs/KIT-API.md` §1): the route contracts (`@rocketflare/kit-contracts/routes/*`), `@rocketflare/kit-core/observability/telemetry`, `@rocketflare/kit-core/db/supplements`, and the four kit-ui modules kit-sdk's UI entries re-export (`navigation/nav-config`, `components/plugins/plugin-extensions`, `components/plugins/UnitSections`, `hooks/useNavigationEntries`).
- New public test kit doors for the app's own rule tests: `@rocketflare/kit-testkit/fixtures/theme` (contrast rules, `KIT_TOKENS`), `@rocketflare/kit-testkit/fixtures/units` (the boundary check and unit rules), and the replay engine on `fixtures/agent-runs` (`replayRun`, `listReplayableRuns`, `liveReplayWarnings`, `decideWithShapes`).
- `tests/api/agent-replay.test.ts`, `tests/config/units.test.ts`, `tests/ui/contrast.test.ts` and `tests/ui/kit-tokens.test.ts` import those doors instead of kit-internal modules.
- The boundary check (`tests/config/units.test.ts`, `pnpm plugin check`) prints a `kit-internal-import` warning for any import of a kit-internal module from the app's source, scripts, tests, CLI or shared contracts, a domain or a plugin. It never fails the gate.

## How to apply

- Replace any import of a module listed above with the kit-sdk entry that carries its names (`@rocketflare/kit-sdk/auth` for `hasFeature`, `@rocketflare/kit-sdk/ui-kit` for `UnitSections`, `@rocketflare/kit-sdk/ui-wiring` for the nav config, `@rocketflare/kit-sdk/knowledge` for the entity resolvers, `@rocketflare/kit-sdk/ai` and `@rocketflare/kit-sdk/emit` for triggers, loop admission and the event registry); build the realtime hub through the platform (`ctx.platform.realtime`) rather than `cloudflareRealtime`. `pnpm typecheck` names each import.
- Take the release's `apps/web/tests/api/agent-replay.test.ts`, `apps/web/tests/config/units.test.ts`, `apps/web/tests/config/testkit-alias.test.ts`, `apps/web/tests/ui/contrast.test.ts` and `apps/web/tests/ui/kit-tokens.test.ts`; if you changed one, swap its kit-internal imports for the test kit door above.
- In `apps/web/tsconfig.json` delete the `"@testkit/conformance"` path (keep `"@testkit/conformance/*"`), and in `apps/web/vitest.config.ts` change the alias's `conformance(?:\/[\w/-]+)?` to `conformance\/[\w/-]+`.
- Run the gate and read the `[units] … kit-internal module` warnings it prints: each names a file of yours that relies on a module with no promise.

## Conflicts to expect

- `apps/web/tests/config/units.test.ts`, `apps/web/tsconfig.json` and `apps/web/vitest.config.ts` if you edited them: keep your changes and apply the steps above by hand.

## Verify

- `pnpm test config apps/web/tests/config/units.test.ts apps/web/tests/config/testkit-alias.test.ts` passes.
- `pnpm test ui apps/web/tests/ui/contrast.test.ts apps/web/tests/ui/kit-tokens.test.ts` passes.
- `pnpm gate` passes.
