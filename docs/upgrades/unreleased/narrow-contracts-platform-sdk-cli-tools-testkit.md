---
breaking: true
migrations: []
areas: [shared, api, plugins, cli, tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

The contracts, the Cloudflare platform, the plugin SDK, the CLI, the kit's tools and the test kit stop exporting names nothing outside them used, so the 1.0 compatibility promise covers only what callers import.

- Contracts (`@rocketflare/shared`): 291 names that no app file, domain, published plugin or other package imported are no longer exported (mostly `z.infer` aliases and schemas only their own module used); the type aliases that became unused are deleted. The route contracts (`@rocketflare/shared/routes/*`) and the plugin contracts are untouched.
- Contracts, deprecated names removed: `AUDIT_EXPORT_PATH` (use `pathOf(exportAuditRoute)` from `@rocketflare/shared/routes/agents`), `NON_MEMBER_ROLES` (read the role's `countsAsMember` from `contracts.roles.definitions`), `confirmUploadPath` (use `pathOf(confirmUploadRoute, id)` from `@rocketflare/shared/routes/uploads`). `ROLE_LABELS` is no longer exported: use `roleLabelIn(contracts.roles, role)`.
- Contracts barrels: `@rocketflare/shared` and `@rocketflare/shared/ai` now name every re-export instead of `export *`, and no longer carry the modules only the kit's packages read: `linked-providers`, `ai/decisions`, `ai/models`, `ai/traces`. Import those by their own path.
- Platform: `notifications-hub` no longer re-exports `HUB_HEADERS` (import it from `packages/kit-platform-cloudflare/src/internal/hub-headers.ts`); `workflows/agent-run` no longer re-exports `withStepDatabase` (import it from `packages/kit-agents/src/runtime/internal/agent-run-body.ts`); `HubAttachment`, `SOCKET_REVOKED_CODE`, `R2Signer`, `r2BucketOf` and `r2Signer` are module-private.
- Plugin SDK files (`apps/web/src/plugins/api/*.ts`, behind the barrel): `AgentCtxOptions`, `AgentDefinition` (from `ai`), `Database`, `DatabaseHandle` (from `db`), `PluginEmailMessage`, `EmitterContext`, `JobContext`, `TaskContext`, `GenerationParams`, `SpanAttributes`, `Logger` (from `observability`), `NavigationUnit`, `RawUploadBucket` and `WorkflowInvocation` are no longer exported from those files. The plugin surface (`@/plugins/api` and the other declared entries) did not lose a member.
- CLI: the commands' option types, `CliEnvNames`, `AUDIT_LIST_DEFAULT_LIMIT`, `auditDetail`, `DATASETS_DIR`, `CONFIG_FILE_NAME`, `REDACTED_KEY_EXTRA_CHARS`, `cliConfigSchema`, `LoggerOptions` and `OutputOptions` are module-private.
- Tools and test kit: `ReplayApp`, `SeedApp`, `SeedExampleAgents` (`apps/web/scripts/lib/`) and `TestApp`, `TestAppLoader` (`packages/kit-testkit/src/fixtures/test-app.ts`) are module-private; the entries are still handed object literals.
- No behaviour changed: the built Worker, UI and CLI carry the same code.

## How to apply

- Take the kit's versions of `packages/shared/src/**`, `apps/web/src/platform/cloudflare/{notifications-hub,storage}.ts`, `packages/kit-platform-cloudflare/src/agent-run.ts`, `apps/web/src/plugins/api/{ai,db,email,emit,jobs,observability,ui-kit,upload-targets,workflow}.ts`, `apps/cli/src/**` (the files named above), `apps/web/scripts/lib/{seed,agent-replay}.ts`, `packages/kit-testkit/src/fixtures/test-app.ts` and the tests that import `HUB_HEADERS`, `withStepDatabase` and `roleLabel`.
- Run `pnpm typecheck`. A copy-owned file that imported one of the names above fails there by name. Replace it:
  - a removed deprecated name → the replacement listed under "What changed";
  - any other name, the first answer that fits: a re-export → import it from the module that declares it; a type alias of a zod schema or a route contract → `z.infer<typeof schema>`, or the contract's `RouteResponse<typeof route>` / `RouteBody<typeof route>`; any other type → type the value where it is used (never `Parameters<typeof fn>`, which moves when the function does); a module's own helper → copy it into the copy's own code, or keep `export` on it in the kit file as a recorded patch (`pnpm kit:own <package> patch`; `localEdits` on 0.x).
- Plugin code imports from `@/plugins/api`, never an SDK file, and needs nothing.

## Conflicts to expect

- `packages/shared/src/index.ts`, `packages/shared/src/ai/index.ts` → the copy added a module to a barrel → add it as a named re-export in the kit's form.
- A contracts module the copy edited → the kit's version drops `export` from names → keep the copy's edit and take the kit's narrower exports, unless a copy-owned file imports the name.

## Verify

- `pnpm typecheck` and `pnpm gate` pass.
- `node packages/kit-tools/bin/plugin-api-doc.mjs` reports the plugin surface up to date.
