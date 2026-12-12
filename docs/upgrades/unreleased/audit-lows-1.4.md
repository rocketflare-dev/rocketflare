---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Four low-severity audit findings are closed: unit-only agents are never bindable, and other small refusals tighten what a unit's code may start, settle or read.

- kit-agents `runs/internal/triggers.ts`: `startBoundAgent` answers 403 `agent_not_bindable` for a `meta.startedBy: 'unit'` agent, whatever its `bindable` declares, and `bindableAgents` (the picker's list, `listBindableAgents`) leaves it out for everyone, run admins included.
- kit-testkit `eventDeclarationIssues` refuses an agent that is both `startedBy: 'unit'` and `bindable` (entries carry `unitOnly`); the app's `plugins.test.ts` passes it.
- Docs: `docs/CONCEPTS.md` §9 and §16 (events), `.claude/rules/kit/plugin-server.md`.

## How to apply

- Find every agent whose `meta.startedBy` is `'unit'` and that also declares `bindable`. Drop one of the two: keep `startedBy: 'unit'` and start the agent from the unit's own event handler with `ctx.startAgentRun`, or drop `startedBy` if a form's choice should start it. Until then `startBoundAgent` refuses the agent with 403 `agent_not_bindable` and `plugins.test.ts` fails.
- In `apps/web/tests/config/plugins.test.ts`, the test "declares its events under its own id, once, and subscribes only to declared ones" passes `unitOnly: a.meta.startedBy === 'unit'` on each `bindable` entry it hands `eventDeclarationIssues`. Take the kit's version of the test, or add the field by hand if the app changed the file.

## Conflicts to expect

None.

## Verify

- `TEST_KIT_PACKAGES=kit-sdk pnpm test api packages/kit-sdk/tests/api/plugin-events.test.ts` passes.
- `pnpm test config apps/web/tests/config/plugins.test.ts` passes.
- `pnpm gate` passes.
