---
breaking: false
migrations: []
areas: [api, ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-testkit/./fixtures/plugins#EventDeclarations
    change: compatible
---

## What changed

Four low-severity audit fixes: a unit-only agent is never bindable, a core route starts and settles no run, a unit's cookies are its own, and a toast links only in-app.

- kit-agents `runs/internal/triggers.ts`: `startBoundAgent` answers 403 `agent_not_bindable` for a `meta.startedBy: 'unit'` agent, whatever its `bindable` declares, and `bindableAgents` (the picker's list, `listBindableAgents`) leaves it out for everyone, run admins included.
- kit-testkit `eventDeclarationIssues` refuses an agent that is both `startedBy: 'unit'` and `bindable` (entries carry `unitOnly`); the app's `plugins.test.ts` passes it.
- kit-sdk `RequestCtx.startAgentRun` and `RequestCtx.settleAgentRun` (`settleAgentRun` in `agent-runs`) answer 403 `agent_outside_unit` on a core route (no unit stamped), as `answerAgentRun` and `cancelAgentRun` already did. Before, a core route's start passed `door: 'unit'` past `startedBy: 'unit'`, and its settle reached any run of the organisation.
- kit-sdk `http`: `cookieJar(c)` answers a `UnitCookieJar` scoped to the unit whose mount answered; it and `setFlowCookie` / `readFlowCookie` / `clearFlowCookie` throw on any name not `__Host-<unit id>_…` and on the kit's `__Host-session` and `__Host-oauth_state`. A core route gets no jar. kit-core's own helpers are unchanged.
- kit-ui `Toast`: a link action whose `to` is not an in-app path (`isSameOriginPath`: `/…`, never `//…`, a URL or a scheme) renders no link; the toast shows without the action.
- Docs: `docs/CONCEPTS.md` §9 and §16 (events, a unit's own runs, flow cookies), `.claude/rules/kit/plugin-server.md`, `.claude/rules/kit/ui.md`.

## How to apply

- Find every agent whose `meta.startedBy` is `'unit'` and that also declares `bindable`. Drop one of the two: keep `startedBy: 'unit'` and start the agent from the unit's own event handler with `ctx.startAgentRun`, or drop `startedBy` if a form's choice should start it. Until then `startBoundAgent` refuses the agent with 403 `agent_not_bindable` and `plugins.test.ts` fails.
- In `apps/web/tests/config/plugins.test.ts`, the test "declares its events under its own id, once, and subscribes only to declared ones" passes `unitOnly: a.meta.startedBy === 'unit'` on each `bindable` entry it hands `eventDeclarationIssues`. Take the kit's version of the test, or add the field by hand if the app changed the file.
- Find every route the app mounted outside a unit (in `apps/web/src/api/` rather than under a domain's or plugin's mount) that calls `requestCtx(c).startAgentRun` or `settleAgentRun(ctx, …)`. Move each call to a route of the agent's unit (or of a unit that `dependsOn` it); from a core route each now answers 403 `agent_outside_unit`. The kit's own routes make no such call.
- Find every call to `setFlowCookie`, `readFlowCookie`, `clearFlowCookie` and `cookieJar(c)` from `@rocketflare/kit-sdk/http` in a domain or plugin. Rename each cookie to `__Host-<unit id>_<name>` (for a plugin `example-feature`: `__Host-example-feature_oauth`); a bare name or another unit's prefix now throws. A flow in flight across the upgrade loses its cookie once: the person starts the connect again.
- Find every call to kit-sdk's `cookieJar(c)` outside a unit's mount (a route in `apps/web/src/api/`). Use kit-core's `cookieJar` there instead, or move the route under the unit's mount; kit-sdk's now throws with no unit stamped.
- Find every `showToast(…, { action: { to } })` whose `to` is a full URL or another site. Give it an in-app path, or use an `onClick` action that opens the URL on purpose; an external `to` now shows the toast with no link.

## Conflicts to expect

None.

## Verify

- `TEST_KIT_PACKAGES=kit-sdk pnpm test api packages/kit-sdk/tests/api/plugin-events.test.ts` passes.
- `pnpm test config apps/web/tests/config/plugins.test.ts` passes.
- `TEST_KIT_PACKAGES=kit-sdk pnpm test api packages/kit-sdk/tests/api/route-agent-runs.test.ts packages/kit-sdk/tests/api/route-settle-agent-runs.test.ts` passes.
- `TEST_KIT_PACKAGES=kit-sdk pnpm test config packages/kit-sdk/tests/config/flow-cookie.test.ts` passes.
- `TEST_KIT_PACKAGES=kit-ui pnpm test ui packages/kit-ui/tests/ui/toast.test.tsx` passes.
- `pnpm gate` passes.
