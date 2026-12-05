---
breaking: false
migrations:
  - "audit_events and activity_events gain nullable actor_kind, actor_unit, actor_via (no backfill)"
areas: [api, shared, db, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

Every context now names who it acts for, a job carries its enqueuer as a stamp, and a job whose person has lost access is refused by default.

- One `Actor` type (`packages/kit-core/src/permissions/internal/actor.ts`): a `person` (with `via`: `session`, `apiKey`, `mcp`, `runRequester` or `callback`), a unit's `system` actor (no `userId`), or the `public`. It replaces the person-only `Actor` of `permissions/conditions.ts`, whose `kind` was the credential; that is now `via`, and `kind` is `'person'`. A `userId` condition matches nothing for a system or public actor.
- `actor` is on the auth context, `JobContext`, `TaskContext` (cron and inbound email), the event delivery's context, the agent run's `AgentContext`, and on `PluginContext` and `AgentCtx` (optional and deprecated there: required with the plugin majors). The test kit's makers default it.
- The job envelope gains an optional `actor` stamp (`jobActorStampSchema`). A request's `platform.jobs` stamps its person; a job, a cron task, an inbound email, an event delivery and an agent run stamp their own actor. An unstamped envelope (everything already queued at deploy) runs as the system actor of the unit that handles its type (`actor-on-every-context`).
- The consumer re-derives a stamped person's access in the job's tenant when the job runs. `LOST_ACCESS_POLICY` (`packages/kit-core/src/jobs/internal/job-actor.ts`) is `'refuse'`: such a job is acknowledged without running, its unit's `onJobDropped` runs, and a `job.refused` row goes in the tenant's activity log. `tenant.purge`, `activity.record` and `event.deliver` are never refused.
- A migration adds nullable `actor_kind`, `actor_unit` and `actor_via` to `audit_events` and `activity_events`. The kit's activity and audit writers fill them; older rows keep nulls. `GET /api/activity`, Home and the audit export answer exactly what they did.

## How to apply

- Take the kit's `packages/kit-core/src/permissions/internal/actor.ts`, `permissions/system-actor.ts`, `api/services/job-actor.ts` and `api/services/activity-writer.ts`, and the kit's changes to `permissions/{conditions,roles,index}.ts`, `api/middleware/auth.ts`, `api/routes/mcp.ts`, `api/queues/jobs.ts`, `api/queues/handlers/{activity-record,event-deliver}.ts`, `api/scheduled.ts`, `api/email.ts`, `api/services/{activity,home,jobs,member-ability,budgets}.ts`, `api/services/events/subscribers.ts`, `api/services/agents/{audit,autonomy-limits,decisions,definition,runtime,triggers}.ts`, `plugins/api/{types,ai,agent-runs,email,emit,http,jobs,public,workflow}.ts`, `db/schema/{activity-events,audit-events}.ts`, `packages/shared/src/kit/jobs.ts` and `packages/kit-testkit/src/unit.ts`.
- After taking the two schema files, run `pnpm db:generate --name kit-actor-columns`, read the SQL (six nullable `ADD COLUMN … text`, no backfill), and run `pnpm db:migrate`.
- Code of the copy's own that built an ability actor by hand (`{ kind: 'session', userId, … }`) takes the person from the context in hand instead: `auth.actor` in a route or service, `ctx.actor` in a job, event handler or agent. Only an edit of the kit's own sign-in code, which builds the ability from a credential, calls `personActor('session', { userId, tenantId, role, groupIds })` from `@/permissions` (a kit-internal module: record the edit as a patch, `pnpm kit:own <package> patch`; `localEdits` on 0.x). A test fixture may write the literal `{ kind: 'person', via: 'session', … }`.
- Code of the copy's own that reads `actor.kind` for the credential reads `actor.via` (a person only).
- Decide whether a member's queued job should still run after they are removed. To keep that, change `LOST_ACCESS_POLICY` to `'run-as-system'`: such a job then runs as its unit, on their behalf.
- Never set `actor` on an envelope by hand: `platform.jobs` writes it, and `buildJobEnvelope` drops one from an input.

## Conflicts to expect

- `packages/kit-core/src/permissions/conditions.ts` → the `Actor` and `ActorKind` declarations moved to `actor.ts` and are re-exported → take the kit's file.
- `packages/kit-core/src/http/middleware/auth.ts` → `authMiddleware` and `globalAdminMiddleware` call `setAuth` → keep any middleware of the copy's own after it.
- `packages/kit-core/src/activity/activity.ts` and `home.ts` → the actor columns are left out of each feed item → keep the destructuring if the copy changed the feed.

## Verify

- `pnpm db:generate` reports no schema changes after the migration is applied.
- `pnpm test api packages/kit-core/tests/api/job-actor.test.ts packages/kit-core/tests/api/job-actor-pins.test.ts` passes.
- `pnpm test config packages/kit-core/tests/config/actor.test.ts` passes.
- `pnpm gate` passes.
