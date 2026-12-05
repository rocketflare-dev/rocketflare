---
breaking: true
migrations: []
areas: [api, shared, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Every activity and audit row the kit writes now names who acted in its three actor columns, and the activity feed, Home and the audit export answer them as optional fields.

- `recordActivity(db, input)` → `recordActivityAs(db, input, actor)` (`packages/kit-core/src/activity/activity.ts`, and `@/plugins/api`). The actor is a required argument; `null` is written out only where none exists (a sign-in before an ability is built, an IdP identity event, the seed). `recordActivity` stays, deprecated: it records no actor, its row as before.
- `recordAudit(db, input)`: `AuditInput.actor` is required (`Actor | null | undefined`). `ToolAuditDeps.actor`, `GovernanceAuditEvent.actor` and `recordDecision`'s run `actor` are required too.
- `recordRunSettled(db, run)` → `recordRunSettled(db, run, actor)`; `recordApprovals(db, rows)` → `recordApprovals(db, rows, settledBy)`. `run.settled` is written as the person who cancelled the run, else as the run's unit on its requester's behalf (`runActor`, now in `packages/kit-agents/src/runs/run-actor.ts`, still re-exported from `runtime.ts`); `approval.settled` as the person who answered, else the run's unit.
- `requestCancel(db, tenantId, runId, realtime, runs)` → `requestCancel(db, tenantId, runId, realtime, runs, settledBy)` (`PersonActor | null`); `cancelRun` takes an optional `settledBy`. `ResolveInterruptInput.resolvedBy` (`PersonActor | null`) is required.
- Required actor on the plain helpers under the admin console and the accept flow: `CreateTenantForUserInput.actor`, `acceptInvitation`'s `actor`, `decideAccessRequest`'s `actor`, `SetTenantSuspendedInput.actor`, `setGlobalAdmin`'s `actingAs`, `endSupportMemberships`'s `actor`; `setTenantExternalOrg(db, id, org, admin)` → `(db, id, org, admin, actor)`, `enterSupport(db, id, admin, sessionId)` → `(…, sessionId, actor)`, `leaveSupport(db, id, admin, sessionId, realtime?)` → `(…, sessionId, actor, realtime?)`. The MCP revokers take `actor` in their input.
- `selectSessionTenant(db, { sessionId, userId }, tenantId)` → `selectSessionTenant(db, auth, tenantId)` (`auth`: `{ session: { id }, user: { id }, actor? }`, the route's `auth` as it is).
- The service scopes that write a record pick `'actor'` beside `'ability'` from `AuthContext` (group, key, budget, domain-grant, invitation, tenant, prompt, model, config, document, file, conversation, facts, MCP, autonomy and run-action entry points, the admin console's `AdminActor`, `ProfileScope`, `PreferencesScope`, `listMyTenants`): a route passing its `auth` is unchanged.
- `activityEventSchema` and `auditEventSchema` (`packages/shared/src/activity.ts`, `ai/audit.ts`) gain optional `actorKind`, `actorUnit`, `actorVia` (`actorRecordFields`), so `GET /api/activity`, Home's activity and `GET /api/agents/audit/export` (and `rocketflare activity list --json`, `agents audit export`) answer them.
- The kit repository checks which kit functions touching a tenant's rows take no actor: a new one fails, and eight are exempt, each with its reason (deprecated, read-only, or by design).

## How to apply

- Take the kit's files named above, and the kit's `apps/web/src/plugins/example-feature/events/note-created.ts` if the copy still has the reference plugin.
- In the copy's own code, replace each `recordActivity(db, input)` with `recordActivityAs(db, input, actor)`, the actor from the context in hand: `auth.actor` in a route or service, `ctx.actor` in a job, event handler or agent. `recordActivity` keeps working and records no actor. In the kit repository `pnpm plugin check` warns where a plugin still names it; a copy's check compares names only and does not warn.
- Where the copy's own code calls one of the functions above whose actor became required, pass the caller's actor (`auth.actor`), or `null` with a comment where no actor exists. `pnpm typecheck` names each call.
- A copy's own service scope typed `Pick<AuthContext, 'ability'>` that records anything: add `'actor'` and pass `auth.actor`.

## Conflicts to expect

- `packages/kit-sdk/src/events.ts` and `index.ts` → `recordActivityAs` is added beside `recordActivity` → keep the copy's own members, take the kit's lines.
- `packages/kit-agents/src/runtime/internal/runtime.ts` → `runActor` moved out to `run-actor.ts` and is re-exported → take the kit's lines.

## Verify

- `pnpm test api packages/kit-core/tests/api/actor-record-pins.test.ts packages/kit-agents/tests/api/actor-record-mutations.test.ts` passes.
- `GET /api/activity` answers `actorKind`, `actorUnit`, `actorVia` on a row written after the upgrade.
- `pnpm gate` passes.
