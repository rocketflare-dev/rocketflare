---
breaking: true
migrations: []
areas: [api, ui, cli, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

Whose run, document or file it is now lives in the role matrix as a condition, so a copy that edited the owner check in a run, document or file service writes it as a matrix cell instead.

- The member's `AgentRun` cell is `create` plus `manage` when `requestedByUserId` is the asking person; `Document` is `create`/`read` plus `update`/`delete` when `ownerUserId` is theirs; `File` is `create`/`read` plus `delete` when theirs. Every request is allowed or refused as before.
- A cell is a list of actions or a list of rules `{ actions, when?, fields? }`. `when` names only the fields a subject declares (`SUBJECT_FIELDS`, new `@rocketflare/shared/kit/subjects`), as a value, `null`, `actorRef('userId')`, `$eq`, `$ne`, `$in` or `$nin`. `fields` is a field rule on `TenantMember` `read`.
- `AbilityContext` gains `actor` (`Actor`: `kind`, `userId`, `tenantId`, `role`, `groupIds`); every build site sets it, and an ability built without one matches no conditional record. `TenantAuthInput` gains an optional `actorKind`.
- A check about one run, document or file passes the record: `tenantInstance(type, row, tenantId)` (server, refuses another tenant's row) or `instanceOf(type, row)` (UI, `AbilityContext.tsx`). `assertCanOn(ability, action, instance)` joins `assertCan`. `usePermissions().can` accepts an instance.
- Run lists derive their `WHERE` from the same rules: `rulesToSql` (`api/services/rules-sql.ts`). `canSeeRun`, `visibleRunsSql` and `canAnswerRun` take the caller's ability and tenant; new `canActOnRun` (update on the instance) and `runToStart`. Starting a run, a batch, a follow-up trigger and `GET /api/agents` ask `create` on the run that would start, so a cell may name the agents a role starts. Cancelling or steering a run the caller sees but may not update is 403.
- `deleteDocument`, `retryDocument`, `setDocumentVisibility` and `deleteFile` ask about the instance; retry and re-share check `update` (they checked `manage`, the same answer under the kit's matrix).
- `GET /api/members` returns only the fields the reader's role reads (`rosterFieldsOf`); `memberSchema` marks every field but `userId`, `name`, `role` optional and drops `source`'s default. People draws only readable columns.
- New `GET /api/ai/config/readiness/chat` (`create Conversation`) answers `{ ready }`; the chat page reads it instead of the full readiness, which still needs `read AiConfig`.
- `checkMatrix` also refuses: a condition on an undeclared field (`tenantId` above all), an operator it cannot translate (checked at start), a condition on `read`/`manage` of `Document` or `File`, a field rule off the roster or hiding `userId`/`name`/`role`, owner's governance conditioned, and `support` changed rule by rule.

## How to apply

- Take the kit's `apps/web/src/permissions/{conditions,subjects,roles,abilities,index}.ts`, `packages/kit-core/src/permissions/internal/rules-sql.ts`, `packages/shared/src/kit/{subjects,permissions}.ts`, and the changed run, document, file, member, readiness and auth files (`api/services/agents/{visibility,run-actions,triggers}.ts`, `api/services/ai/{documents,files,configs}.ts`, `api/services/{members,member-ability}.ts`, `api/middleware/auth.ts`, `api/services/mcp/caller.ts`, `api/utils/core/ability.ts`, `api/routes/ai-config.ts`).
- If the copy changed who may delete, retry or re-share a document, delete a file, or see, cancel or answer a run (an edit to `row.ownerUserId !== auth.user.id`, `run.requestedByUserId !== auth.user.id` or `canSeeRun`), take the kit's service and write the rule as the member's cell in `src/kit.ts`: `withCells(kitRoles, 'member', { AgentRun: [{ actions: ['create'], when: { agentKey: { $in: ['my-agent'] } } }, { actions: ['manage'], when: { requestedByUserId: actorRef('userId') } }] })`. A rule the conditions cannot say (a document READ narrowed to its owner) stays a recorded local edit.
- Replace every check about one run, document or file that names only the subject (`can('delete', 'Document')`) with the instance (`can('delete', instanceOf('Document', doc))`); under a conditional cell a name-only check answers "yes".
- Where a copy builds an ability by hand (a test helper, a job), pass `actor: { kind, userId, tenantId, role, groupIds }`, or conditional rules match nothing.
- A copy reading `Member` fields as always present (`m.email`, `m.groups`) handles them absent.

## Conflicts to expect

- `packages/kit-agents/src/runs/internal/visibility.ts` → `canSeeRun`/`visibleRunsSql` take a `RunCaller` and read the rules → take the kit's file; a copy's own visibility rule becomes a cell.
- `packages/kit-core/src/permissions/roles.ts` → the member's `AgentRun`, `Document` and `File` cells are rule lists → keep the copy's other cells.
- `apps/web/src/ui/pages/documents/DocumentsPage.tsx`, `ui/pages/agents/RunPage.tsx`, `ui/hooks/useMayAnswer.ts` (now takes the run), `ui/pages/settings/People.tsx`, `ui/pages/chat/ChatPage.tsx` → instance checks, readable columns, chat readiness → take the kit's lines.
- A copy's own test comparing `/auth/session.permissions` or a type-level `can('delete', 'Document')` for a member → the member's cells are conditional → compare by instance. A kit test the copy edited → take the kit's (the roles-tests-testkit note).

## Verify

- `pnpm test api packages/kit-agents/tests/api/run-access-pins.test.ts packages/kit-core/tests/api/owner-of-record-pins.test.ts packages/kit-core/tests/api/roster-readiness-pins.test.ts packages/kit-core/tests/api/rules-sql-agreement.test.ts` passes. The pins test the kit's own cells whatever the copy's matrix says (`withKitDefaultRoles()`, the roles-tests-testkit note): never edit them to match the copy.
- `pnpm test config packages/kit-core/tests/config/role-matrix.test.ts apps/web/tests/config/instance-checks.test.ts` passes.
- `pnpm gate` passes.
