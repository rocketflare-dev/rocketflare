---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The groups, domain-grants, API-keys, notifications and activity routes are now thin: their CASL checks, tenant predicates, transactions, in-use refusal, queries, activity rows and nudges moved into services, with behaviour unchanged.

- New `packages/kit-core/src/org/group-admin.ts` (`listMyGroups`, `listGroupTypesAs`, `createGroupTypeAs`, `updateGroupTypeAs`, `deleteGroupTypeAs`, `listGroupsAs`, `getGroupAs`, `createGroupAs`, `updateGroupAs`, `deleteGroupAs`, `addGroupMembersAs`, `removeGroupMemberAs`, `setMemberGroupsAs`, `refuseWhileInUse`). It also serves `PUT /api/members/:userId/groups`.
- New `packages/kit-core/src/org/domain-grant-admin.ts` (`listDomainGrantsAs`, `updateDomainSettingsAs`, `setDomainGrantAs`, `removeDomainGrantAs`, and the `GovernanceAuditWriter` type). The audit record belongs to the agents layer, so the route passes `audit: recordAudit`; the service calls it inside the change's transaction.
- New `packages/kit-core/src/identity/api-keys/api-key-admin.ts` (`toApiKeyDto`, `listApiKeys`, `createApiKeyAs`, `revokeApiKeyAs`).
- `packages/kit-core/src/notifications/notifications.ts` gains the inbox (`listMyNotifications`, `countMyUnread`, `markMyNotificationsRead`); `packages/kit-core/src/activity/activity.ts` gains `listActivity`. Both now import their tables from `db/schema/<table>.ts` rather than the schema barrel.
- Each entry point asserts its own action from `auth.ability` first (`assertCan`), then a raw path id's shape (`requireUuid`), so the 403-before-404 order is unchanged. Lists return `{ items, total }`. The notification services assert `read` / `update Notification`, which every role holds; the feed keeps its `isAdminLevel` check and message.
- `routes/groups.ts`, `domain-grants.ts`, `keys.ts`, `notifications.ts`, `activity.ts` and the `PUT /:userId/groups` handler of `routes/members.ts` keep every path, status code, error code, message and body; each handler is now validate, one service call with `auth`, respond.
- New service-level tests: `packages/kit-core/tests/api/group-admin-rules.test.ts`, `domain-grant-admin-rules.test.ts` and `keys-inbox-activity-rules.test.ts`.

## How to apply

- Take the kit's new `packages/kit-core/src/org/group-admin.ts`, `packages/kit-core/src/org/domain-grant-admin.ts` and `packages/kit-core/src/identity/api-keys/api-key-admin.ts`, and the kit's new `packages/kit-core/tests/api/group-admin-rules.test.ts`, `packages/kit-core/tests/api/domain-grant-admin-rules.test.ts` and `packages/kit-core/tests/api/keys-inbox-activity-rules.test.ts`, unchanged.
- Take the kit's changes to `packages/kit-core/src/notifications/notifications.ts` and `packages/kit-core/src/activity/activity.ts`; they only add exports and narrow two imports.
- If the copy has not edited `apps/web/src/api/routes/groups.ts`, `domain-grants.ts`, `keys.ts`, `notifications.ts`, `activity.ts` or `members.ts`, take the kit's version of each unedited file unchanged.
- If the copy has edited `apps/web/src/api/routes/groups.ts`, keep the copy's edits and make each kit handler call the `services/group-admin.ts` function the kit's handler now calls, passing `{ db, tenantId, auth }` for a read and `{ db, tenantId, auth, defer, realtime }` for a write from `withAuthAndDb(c)`, the path id as `c.req.param('id')` (and `c.req.param('userId')`) rather than `uuidParam`, and `{ force: c.req.query('force') === '1' }` to the two deletes; answer `{ items }` from a list. Delete each handler's `guardPermission` call and the route's local `nudgeGroups`, `nudgeAccessChanged` and `refuseWhileInUse` once nothing in the route calls them.
- If the copy has edited `apps/web/src/api/routes/domain-grants.ts`, keep the copy's edits and make `GET /` call `listDomainGrantsAs`, `PATCH /:domain` call `updateDomainSettingsAs` with `{ db, tenantId, auth, audit: recordAudit, defer, realtime, env: c.env, logger }`, `PUT /:domain/:groupId` call `setDomainGrantAs` and `DELETE /:domain/:groupId` call `removeDomainGrantAs` with `{ db, tenantId, auth, audit: recordAudit, defer, realtime }`. Delete each handler's `guardPermission` call, its transaction and the route's local `nudgeGrantChanged`.
- If the copy has edited `apps/web/src/api/routes/keys.ts`, `notifications.ts` or `activity.ts`, keep the copy's edits and replace each handler's query with the service call the kit's handler now makes (`listApiKeys`, `createApiKeyAs`, `revokeApiKeyAs`; `listMyNotifications`, `countMyUnread`, `markMyNotificationsRead`; `listActivity`), answering a list with `paginated(items, total, query)`. Delete each handler's `guardPermission` / `isAdminLevel` check and the route's local `toDto`.
- If the copy has edited the `PUT /:userId/groups` handler of `apps/web/src/api/routes/members.ts`, make it call `setMemberGroupsAs({ db, tenantId, auth, defer, realtime }, c.req.param('userId'), c.req.valid('json').groupIds)` and answer `{ items }`, deleting its guard, checks, activity row and nudges.

## Conflicts to expect

- `apps/web/src/api/routes/groups.ts`, `domain-grants.ts`, `keys.ts`, `notifications.ts`, `activity.ts`, `members.ts` → handler bodies were replaced by service calls → keep the copy's own handlers and extra checks, and call the kit's service for each rule instead of the copy's copy of it.
- `packages/kit-core/src/notifications/notifications.ts`, `activity.ts` → new exports appended and the schema import narrowed → keep both sides.

## Verify

- `pnpm test api packages/kit-core/tests/api/group-admin-rules.test.ts packages/kit-core/tests/api/domain-grant-admin-rules.test.ts packages/kit-core/tests/api/keys-inbox-activity-rules.test.ts packages/kit-core/tests/api/groups.test.ts packages/kit-core/tests/api/domain-grants.test.ts packages/kit-core/tests/api/keys.test.ts packages/kit-core/tests/api/notifications.test.ts packages/kit-core/tests/api/activity.test.ts packages/kit-core/tests/api/realtime-nudges.test.ts` passes.
- `grep -nE "drizzle-orm|guardPermission|isAdminLevel" apps/web/src/api/routes/groups.ts apps/web/src/api/routes/domain-grants.ts apps/web/src/api/routes/keys.ts apps/web/src/api/routes/notifications.ts apps/web/src/api/routes/activity.ts` prints nothing.
- `pnpm gate` passes.
