---
breaking: false
migrations: []
areas: [api, ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The members of the plugin API the app writes itself (`apps/web/src/plugins/api/index.ts`, `peers.ts`, `ui.ts`) now have forms in `@rocketflare/kit-sdk` that take what they need from the context, so a plugin can import them without importing an app file. The app's members keep their names and signatures and become deprecated adapters over the new forms.

- Server forms (`@rocketflare/kit-sdk/<subpath>`): `toolCtx`, `agentCtx`, `chatModelAvailable`, `listAgents(ctx)`, `listBindableAgents(ctx, event)` (`/ai`); `publicCtx`, `memberCan` (`/public`); `identityFor`, `provisionFor` (`/identity`); `ingestDocument`, `ingestDocumentFile`, `deleteIngestedDocument`, `ingestPlatformDocument`, `prunePlatformDocuments`, `searchKnowledge` (`/knowledge`); `extensions(ctx, key)`, `extensionSources(ctx, key)` (new `/units`); `allTables(db)` and the `AllTables` type (`/db`); `stepRealtime(ctx.platform.realtime)` replaces `createStepRealtimeFor(env)`.
- UI forms (`@rocketflare/kit-sdk/ui-kit`, also re-exported from `@/plugins/api/ui`): the hooks `useUiExtensions(key)` and `useUiExtensionSources(key)` replace `uiExtensions` / `uiExtensionSources`; `useNavigationEntries()` replaces `navigationEntries`.
- `ToolCtx` carries the run's `platform`. The kit-sdk `toolCtx` throws on a tool context with no `platform`, `units` or `contracts`; `agentCtx` judges the loop of a context with no admission over `ctx.units`; `identityFor` asks the SSO policy of the request's own units. The deprecated `@/plugins/api` members still fill in the app's for a context assembled by hand.
- `workflowCtx` stays the app's, not deprecated.
- `pnpm plugin check` warns `app-written` for each deprecated member a plugin imports, naming its form, in place of the `deprecated` warning (copies included: it reads the source, not the ledger). `APP_WRITTEN_MEMBERS` in `packages/kit-tools/src/plugins/internal/surface.mjs` is the list.
- The reference plugin `example-feature` imports none of the deprecated members.

## How to apply

- Take the kit's `packages/kit-sdk`, `packages/kit-ui/src/components/plugins/plugin-extensions.ts`, `packages/kit-tools`, `apps/web/src/plugins/api/{index,peers,ui}.ts`, and the example plugin if the copy still has it.
- Nothing of the copy's own code has to change. A plugin or domain of the copy's may move to the forms now; `pnpm plugin check` names each one.

## Conflicts to expect

- `apps/web/src/plugins/api/index.ts` → the app section is rewritten as adapters → keep the copy's own added members, take the kit's lines.

## Verify

- `pnpm plugin check` passes (warnings are expected for published plugins).
- `pnpm gate` passes.
