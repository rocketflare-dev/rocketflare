---
breaking: false
migrations: []
areas: [api, ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Every plugin context now carries the platform its invocation holds (`ctx.platform`), and the plugin API reaches the queue, store, hub, models and run engine through it rather than through `env`.

- `PluginContext` gains a required `platform: PluginPlatform` (the neutral `Platform`), so every context a plugin is handed has it: request, detached, public, job, cron, email, event, step and workflow. `ctx.enqueue`, `ctx.nudge`, `ctx.storage()`, `ctx.startAgentRun`, the knowledge helpers, `provisionFor` and `chatModelAvailable` use it. `ctx.env` is unchanged, for a plugin's own bindings. Nothing a plugin imports was removed or renamed; `docs/plugin-surface.json` only grows (`PluginPlatform`, `DurableObjectNamespaceLike`, `PluginContext.platform`, `WorkflowCtx.platform`).
- `apps/web/src/plugins/api/index.ts` and `peers.ts` are the app's files over the plugin SDK (the other `plugins/api/*` files), which import nothing from `platform/cloudflare/`. The barrel adds what needs the app: `listAgents`, the env-taking `createStepRealtimeFor(env)` and `workflowCtx(step, env, config, logger)`, and, for a context a plugin assembled by hand without `platform`, the app's platform built from its `env` (`searchKnowledge`, `chatModelAvailable`, `provisionFor`, `ingestDocument`, `ingestDocumentFile`, `deleteIngestedDocument`, `ingestPlatformDocument`, `prunePlatformDocuments`).
- Deleted: `plugins/api/jobs-queue.ts` (`jobsOf`), `plugins/api/models.ts` (`modelsOf`), and `storageOf`, `pluginUploadBucket`, `runsOf`, `hubOf`. The SDK's `stepRealtime(hub)`, `searchKnowledgeWith`, `chatModelAvailableWith`, `listAgentsIn(directory)` and `workflowCtxOn(step, invocation)` take the capability explicitly.
- `durableObject` is structural: `durableObject<Id, Stub>(namespace: DurableObjectNamespaceLike<Id, Stub>, tenantId, key?)` answers the namespace's own stub type, as before.
- A plugin's or domain's `uploadTargets` are adapted by the SDK (`plugins/api/upload-targets.ts`, `adaptPluginUploadTarget`) where the app builds its units (`src/units/server.ts`); the kit's upload service reads only `uploadTargetHandlers`. `PluginConfirmedUpload` gains `storage` (the target's store); `bucket` stays, deprecated, still the raw bucket.
- `cloudflareStep` (the `WorkflowStep` adapter) moved from `api/workflows/agent-run.ts` to `platform/cloudflare/step.ts`.
- The public-surface slot types (`PluginPublicMount`, `PublicSitesDeclaration` and the rest) are declared in `api/middleware/public-types.ts` and the UI slot types in `ui/components/plugin-slots.ts`, `SideNav.tsx` and `useNavigationEntries.ts`; `@/plugins/types` re-exports each under the same name.
- Core contexts widened: `AgentToolContext.platform` is `Pick<Platform, 'ai' | 'storage'>`, `AgentContext.platform` and `ReplayOptions.platform` `Pick<Platform, 'ai' | 'storage' | 'jobs'>`, and `RunPlatform` adds `storage` and `jobs`.

## How to apply

- Take the kit's `apps/web/src/plugins/api/` (delete `jobs-queue.ts` and `models.ts`; add `upload-targets.ts`), `plugins/types.ts`, `units/server.ts`, `platform/cloudflare/{step,storage}.ts`, `api/workflows/agent-run.ts`, `api/middleware/{public-types,public-mounts,public-sites,security-headers}.ts`, `api/services/uploads/targets.ts`, `api/services/agents/{definition,inventory,replay,runtime}.ts`, `api/services/ai/tools/search-knowledge.ts`, `api/services/mcp/{tools,authorization}.ts`, `ui/components/{plugin-slots.ts,PluginHeaderSlot.tsx,PluginHomeCards.tsx,SideNav.tsx}`, `ui/hooks/useNavigationEntries.ts`, `scripts/agent-replay.ts` and `packages/kit-testkit/src/unit.ts`.
- In the copy's own code, a context built by hand for a plugin API function (`{ db, config, logger, env }`) adds `platform`: `platformOf(c)` in a route, `ctx.platform` from a job, cron or event context, `testPlatform(env)` in a test.
- A hand-built `AgentToolContext`, `AgentContext` or replay platform adds `storage` and `jobs` (`null` when there are none).
- An import of `jobsOf`, `modelsOf`, `storageOf`, `runsOf` or `hubOf` becomes `ctx.platform.jobs`, `.ai`, `.storage`, `.runs` or `.realtime`; an import of `cloudflareStep` from `api/workflows/agent-run` becomes one from `platform/cloudflare/step`.
- A copy's own kit-core or UI code importing a slot type from `@/plugins/types` may keep it, or import it from the new home named above.

## Conflicts to expect

- `apps/web/src/plugins/api/index.ts` → the copy added a re-export → keep it in the ordered list, before `./identity` if a plugin uses it at module scope.
- `apps/web/src/units/server.ts` → the copy changed how units are listed → keep the copy's list and wrap each plugin and domain with `withUploadHandlers`.
- A copy's test building a plugin context without `platform` → fails to compile → add `platform: testPlatform(env)`.

## Verify

- `pnpm test config packages/kit-sdk/tests/config/plugin-context-platform.test.ts apps/web/tests/config/plugin-api-load-order.test.ts` and `pnpm test api packages/kit-core/tests/api/uploads.test.ts packages/kit-core/tests/api/security/plugin-identity-admission.test.ts` pass.
- `node packages/kit-tools/bin/plugin-api-doc.mjs` reports the surface up to date.
- `pnpm gate` passes.
