---
breaking: true
migrations: ["documents.domain (NOT NULL, default core)", "prompt_overrides.domain + visibility (NOT NULL, defaults core / tenant)"]
areas: [api, ui, plugins, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Prompts and a unit's knowledge collection now follow the unit's access mode and grants, and the kill switch refuses a plugin's unwrapped published functions and plain cron tasks (breaking only for a plugin or domain the gate now fails).

- **Prompts follow their unit.** `prompt_overrides` gains `domain` and `visibility`; `GET /api/ai/prompts` and `GET /:key` show a unit's prompt only to its admins and to people who may open the unit, and a `groups` prompt only to the groups granted in it. A hidden prompt is 404 `prompt_not_found`. `PUT` takes an optional `visibility`; a core prompt refuses `groups` (400 `invalid_visibility`). Settings → Prompts sets it (`docs/CONCEPTS.md` §1, "Prompts follow their unit").
- **A unit's knowledge collection.** `documents.domain` (default `core`); `ingestDocument(ctx, { domain: '<id>' })` puts a document in the unit's collection, read only by people who may open the unit, admins too, through `AccessScope.domains` in `visibleDocuments` — the list, viewer, search, facts and the knowledge tools on chat, agents and MCP (`docs/CONCEPTS.md` §1, "A unit's knowledge collection").
- **`example-hr` drops `knowledgeSources` keyed on `scope.bypass`**: its policies are tenant documents in its collection, written by `POST /api/example-hr/policies`.
- **The kill switch refuses, not warns.** The boundary check fails a plugin server-entry function that is not `definePublic`; the config test fails any unit cron task that is neither `perTenantTask` nor `allTenants: true`; the scheduler refuses such a task (`UnitTaskUndeclaredError`) while its unit is off for any organisation. `DomainUnavailableError` is exported from `@/plugins/api`.

## How to apply

- Port `apps/web/src/db/schema/documents.ts` and `apps/web/src/db/schema/prompt-overrides.ts`, run `pnpm db:generate` for the three new columns, then `pnpm db:migrate`. Both new columns are NOT NULL with defaults (`core`, `tenant`), so existing rows keep today's behaviour.
- Port `apps/web/tests/api/knowledge-unit-collections.test.ts` (new) and `apps/web/tests/api/run-requester.test.ts`.
- Port `apps/web/src/api/services/access-sql.ts`, `access.ts`, `member-ability.ts`, `ai/ingest.ts`, `prompts.ts`, the new `prompt-visibility.ts`, `apps/web/src/api/routes/ai-prompts.ts`, `apps/web/src/plugins/api/knowledge.ts` and `packages/shared/src/ai/prompts.ts`.
- Port `apps/web/src/ui/pages/settings/Prompts.tsx`, then run `pnpm design:lint`.
- In app code that builds an `AccessScope` by hand for a person, add `domains` (the person's `auth.domains`); a scope without it reads only `core` documents unless it is `bypass`.
- In a unit that offered "HR-only" knowledge through `knowledgeSources(scope)` keyed on `scope.bypass`, ingest the documents with `ingestDocument(ctx, { source: '<id>:<kind>', domain: '<id>', … })` instead, and remove that `knowledgeSources` builder.
- Run `pnpm test config apps/web/tests/config/units.test.ts` and fix each failure it names.
- For a failure naming an unwrapped function in `apps/web/src/plugins/<id>/index.ts`, wrap the function as `definePublic('<id>', async (caller, …) => …)`, or move a helper that needs no tenant into the shared contracts.
- For a failure naming a unit cron task, rewrite a task that loops over organisations as `perTenantTask('<id>.<name>', fn)`, or mark one that must span every organisation `allTenants: true` and skip `ctx.tenantsOff` inside it.
- Where a caller can carry on without another unit, catch `DomainUnavailableError` from `@/plugins/api`.

## Conflicts to expect

- `apps/web/src/example-hr/index.ts` → `knowledgeSources` removed → keep your version if you deleted or changed `example-hr`.

## Verify

- `pnpm test api apps/web/tests/api/knowledge-unit-collections.test.ts apps/web/tests/api/run-requester.test.ts` passes.
- `pnpm test api apps/web/tests/example-hr/api/policies.test.ts apps/web/tests/example-sales/api/prompt-visibility.test.ts` passes, if the examples are still in the app.
- `pnpm test config apps/web/tests/config/units.test.ts` passes.
- `pnpm plugin check` passes.
- `pnpm gate` passes.
