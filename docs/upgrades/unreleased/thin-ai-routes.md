---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: [feature-knowledge]
requires_surfaces: []
manual: false
---

## What changed

The documents, AI-config and files routes are now thin: their CASL checks, tenant and visibility predicates, owner rules, queries, key handling and activity rows moved into `services/ai/`, with behaviour unchanged.

- New `packages/kit-ai/src/knowledge/documents/documents.ts` (`ingestDocumentText`, `listDocuments`, `searchDocuments`, `documentFacets`, `getDocument`, `readDocumentContent`, `listPassages`, `getDocumentCard`, `documentsHealthFor`, `requestReembed`, `requestContextualizeBackfill`, `deleteDocument`, `retryDocument`, `setDocumentVisibility`, `findVisibleDocument`).
- New `packages/kit-ai/src/models/configs.ts` (`toAiConfig`, `keepsStoredKey`, `listAiConfigs`, `aiProviderCatalog`, `aiReadinessFor`, `testAiConfigAs`, `saveAiConfig`, `deleteAiConfig`); `toAiConfig` is no longer exported from `routes/ai-config.ts`.
- New `packages/kit-core/src/files/files.ts` (`openFile`, `deleteFile`, `canReadOwningDocument`, `fileResponseHeaders`): the inline/attachment and framing choice is made there, and the route applies it.
- Each of those entry points asserts its own CASL action from `auth.ability` first (`assertCan`), then takes the RAW path id and checks it with `requireUuid`, so the 403-before-404 order is unchanged. Effects arrive as arguments: `defer`, `realtime`, `jobs`, a `StorageService` or null, and the AI bindings.
- `routes/ai-documents.ts`, `routes/ai-config.ts` and `routes/files.ts` keep every path, status code, error code, message, header and body; each handler is now validate, one service call with `auth`, respond — no `guardPermission`. The `ai-test` rate limit stays on `POST /api/ai/config/test`.
- New service-level tests: `packages/kit-ai/tests/api/knowledge-document-rules.test.ts`, `file-access-rules.test.ts` and `ai-config-rules.test.ts`.
- `.rocketflare.json` lists `services/ai/documents.ts` and `knowledge-document-rules.test.ts` under the `feature-knowledge` surface.

## How to apply

- Take the kit's new `packages/kit-ai/src/models/configs.ts` and `packages/kit-core/src/files/files.ts`, and the kit's new `packages/kit-ai/tests/api/ai-config-rules.test.ts` and `packages/kit-core/tests/api/file-access-rules.test.ts`, unchanged.
- If the copy keeps the `feature-knowledge` surface, take the kit's new `packages/kit-ai/src/knowledge/documents/documents.ts` and `packages/kit-ai/tests/api/knowledge-document-rules.test.ts` unchanged, and add both paths to that surface's `paths` in `.rocketflare.json`.
- If the copy has not edited `apps/web/src/api/routes/ai-documents.ts`, `apps/web/src/api/routes/ai-config.ts` or `apps/web/src/api/routes/files.ts`, take the kit's version of each unedited file unchanged.
- If the copy has edited `apps/web/src/api/routes/ai-documents.ts`, keep the copy's edits and replace the logic in each kit handler with the `services/ai/documents.ts` call the kit's handler now makes: `POST /ingest` → `ingestDocumentText` (answer 200 when the result's `deduplicated` is true, else 201); `GET /` → `listDocuments` then `paginated(items, total, query)`; `POST /search` → `searchDocuments`; `GET /facets` → `documentFacets`; `GET /health` → `documentsHealthFor`; `POST /reembed` → `requestReembed`; `POST /contextualize` → `requestContextualizeBackfill` with `{ path: new URL(c.req.url).pathname }`; `GET /:id` → `getDocument`; `GET /:id/content` → `readDocumentContent`; `GET /:id/passages` → `listPassages` then `paginated`; `GET /:id/card` → `getDocumentCard`; `DELETE /:id` → `deleteDocument` with `storage: c.env.FILES ? createR2Storage(c.env.FILES) : null`; `POST /:id/retry` → `retryDocument`; `PUT /:id/visibility` → `setDocumentVisibility`. Pass `auth` from `withAuthAndDb(c)`, pass a path id as `c.req.param('id')` rather than `uuidParam(c, 'id')`, pass `jobs: c.env.JOBS_QUEUE` and `env: c.env` where the service asks for them, delete each handler's `guardPermission` and `can(c, …)` calls, and delete the route's local `findVisibleDocument`, `groupsOf`, `optionalStorage` and `ingestResponse` once nothing in the route calls them.
- If the copy has edited `apps/web/src/api/routes/ai-config.ts`, keep the copy's edits and replace each kit handler's logic with the `services/ai/configs.ts` call the kit's handler now makes: `GET /` → `listAiConfigs` (answer `{ items }`); `GET /providers` → `aiProviderCatalog(auth, cfg)`; `GET /readiness` → `aiReadinessFor`; `POST /test` → `testAiConfigAs` (keep the `aiTestRateLimit` middleware on the route); `POST /` → `saveAiConfig` (answer 201 when `created` is true, else 200, with its `config`); `DELETE /:id` → `deleteAiConfig` with `c.req.param('id')`. Delete each handler's `guardPermission` call and the route's local `toAiConfig`, `keepsStoredKey`, `validateUpsert`, `makeDefault`, `lockConfig` and `hasDefault` once nothing in the route calls them.
- If the copy has edited `apps/web/src/api/routes/files.ts`, keep the copy's edits and make `GET /:id` call `openFile` with `{ db, tenantId, auth, storage, logger }` and `c.req.param('id')`, then set `c.set('embeddable', true)` when the answer's `embeddable` is true BEFORE comparing `If-None-Match` with its `etag`, answer 304 with its `cacheHeaders` (cancelling its `body`) or 200 with its `body` and `headers`; make `DELETE /:id` call `deleteFile`. Delete each handler's `guardPermission` and `can(c, …)` calls and the route's local `canReadOwningDocument` and `storageFor`.
- If the copy's own code imported `toAiConfig` from `apps/web/src/api/routes/ai-config.ts`, import it from `packages/kit-ai/src/models/configs.ts` instead.

## Conflicts to expect

- `apps/web/src/api/routes/ai-documents.ts`, `ai-config.ts`, `files.ts` → nearly every handler body was replaced by a service call → keep the copy's own handlers and extra checks, and call the kit's service for each rule instead of the copy's copy of it.
- `.rocketflare.json` → two paths were added to the `feature-knowledge` surface → keep the copy's own paths beside them.

## Verify

- `pnpm test api packages/kit-ai/tests/api/knowledge-document-rules.test.ts packages/kit-core/tests/api/file-access-rules.test.ts packages/kit-ai/tests/api/ai-config-rules.test.ts packages/kit-ai/tests/api/ai-config.test.ts packages/kit-core/tests/api/files.test.ts packages/kit-ai/tests/api/access-visibility.test.ts` passes.
- `grep -nE "drizzle-orm|guardPermission|can\(c" apps/web/src/api/routes/ai-documents.ts apps/web/src/api/routes/ai-config.ts apps/web/src/api/routes/files.ts` prints nothing.
- `pnpm gate` passes.
