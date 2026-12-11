---
breaking: false
migrations: []
areas: [api, plugins, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A unit's handler can now load its module on its first call, so a plugin's or a domain's job, agent, event, email, task and hook code leaves the Worker's startup graph. No slot type changed.

- New `lazyHandler(load, exportName)` (`@rocketflare/kit-sdk/units`, from `@rocketflare/kit-core/units/lazy-handler`, with the type `AsyncExportName`): `lazyHandler(() => import('./jobs/sync'), 'handleSync')` is a function with the export's type and name that loads the module once per isolate on its first call (concurrent first calls share the load; a failed load, or a module without that export, is tried again on the next call) and passes `this`, arguments, result and error through unchanged. Only an export that returns a promise is accepted.
- It goes wherever a slot takes an async function: a `jobHandlers` value, an agent's `run`, an event or email handler's `handle`, a scheduled task's `run`, a hook, `onJobDropped`. What the kit reads without calling it stays eager: job types, agent keys, `meta` and `triggers`, event names, email local parts, task names and crons. A builder slot (`tools`, `agentTools`, `knowledgeSources`) may `await import()` in its own body instead.
- The example-feature plugin's ping job is registered with `lazyHandler`, the knowledge unit's `knowledge.extract` uses it, and `example-sales`'s `tools` imports its module inside the builder.

## How to apply

- Take the release: `pnpm kit:upgrade` brings kit-core, kit-sdk, kit-ai and the example-feature package.
- Optional: in a domain or plugin whose job, agent, event or tool code is heavy, register that handler with `lazyHandler` (`.claude/rules/kit/worker-startup.md`); `pnpm build`'s Worker report shows the code leave the startup graph. A handler whose module the unit's eager routes also import moves nothing.
- Optional: `apps/web/src/example-sales/index.ts` (scaffold), if the app keeps the examples: `tools: async ctx => (await import('./server/tools')).exampleSalesTools(toolCtx(ctx))`, dropping the static import.

## Conflicts to expect

None: a new export and one changed line in the example plugin's engine.

## Verify

- `TEST_KIT_PACKAGES=kit-core pnpm test config packages/kit-core/tests/config/lazy-handler.test.ts` passes.
- `pnpm gate` passes.
