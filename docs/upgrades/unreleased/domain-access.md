---
breaking: false
migrations:
  - "domain_settings (new table: per organisation and unit, access tenant|groups and the enabled kill switch)"
  - "agent_runs.visibility and conversations.visibility (text NOT NULL default 'tenant')"
areas: [api, db, shared, ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

An organisation's admin can now restrict a domain or plugin to the groups granted a role in it, or turn it off for the organisation, in Settings → Domains. With no settings every unit is open to everyone and on, so nothing changes until an admin chooses.

- New table `domain_settings(tenant_id, domain, access, enabled)`, migration `0042_kit-domain-access.sql`. `access` is `tenant` or `groups` (NULL = the unit's declared default, `defineDomain({ access })`, else `tenant`); `enabled = false` is the kill switch.
- `AuthContext.domains`: the installed unit ids this person may open, and `AuthContext.grantedDomains`, the units they hold any grant in. A `groups` unit is open to members of a group holding any grant in it and to the organisation's admins. A unit that is off is closed to everyone, admins included. The session query reads the rows; API keys, MCP tokens and run requesters read them per request. `SessionResponse.domains` carries the list to the UI (optional, absent = every unit open).
- The doors: a unit's mounts answer 404 `domain_unavailable` (`unitDoorMiddleware`, new in `middleware/auth.ts`); the UI hides a closed unit's routes, nav, Home links and cards, header items and settings tabs (`units/ui.ts` ANDs a new `{ domain: <id> }` guard into each); `GET /api/agents` and `/bindable` leave out its agents and `POST /api/agents/runs` refuses them; chat, agent runs and MCP get none of its tools or knowledge sources (`ToolRequester.domains`, present only when some unit is closed to the person).
- The kill switch also stops, for that organisation: `enqueueRun` / `enqueueRunBatch` (404 `domain_unavailable`), a queued or parked run (settled `cancelled` at its next step), the unit's queued jobs and event handlers (acknowledged without running), a system run's tools (`AgentToolContext.unitsOff`), and its public functions through `requireUnitOn(caller, unitId)`, new in `@/plugins/api`. A cron task receives `ctx.tenantsOff`, the organisations to skip.
- `agent_runs.visibility` / `conversations.visibility` (`tenant | groups`), stamped at creation from the unit's mode. A `groups` run is its requester's only while they still hold a grant in the unit; admins see it as before.
- An ask's notifications and "waiting on you" reach the members of groups granted `admin` of the run's unit, beside the tenant's owners and admins.
- `PATCH /api/domain-grants/:domain { access?, enabled? }` (`manage Group`), recorded as `domain_settings.changed`. `GET /api/domain-grants` adds `settings` (one per unit).

## How to apply

- Take `apps/web/src/db/schema/domain-settings.ts` (and its line in `db/schema/index.ts`) and the `visibility` columns in `agent-runs.ts` and `conversations.ts`, then migration `0042_kit-domain-access.sql`, or run `pnpm db:generate`.
- Take as they are: `apps/web/src/api/services/domain-settings.ts`, `domain-switch.ts`, `permissions/domains.ts` (`resolveOpenDomains`), `units/ui.ts`, and `ui/hooks/useNavGuard.ts` (the `{ domain }` guard).
- Take the kit's `auth/sessions.ts`, `middleware/auth.ts`, `api/index.ts` (the door on each unit mount), `services/member-ability.ts`, `services/mcp/caller.ts`, `services/agents/tools/index.ts`, `services/mcp/listing.ts`, `services/agents/runs.ts`, `runtime.ts`, `hitl.ts`, `visibility.ts`, `routes/agents.ts`, `routes/domain-grants.ts`, `queues/jobs.ts`, `queues/handlers/event-deliver.ts`, `services/events/subscribers.ts` and `scheduled.ts` if you have not changed them. Otherwise, after each `AuthContext` is built, fold the settings in with `openDomainsFor` beside `resolveDomainRoles`.
- In each of your domains' `public.ts` functions (and any plugin entry another unit calls), make the first line `await requireUnitOn(caller, '<your id>')` from `@/plugins/api`, as `example-hr`'s `whoIsOnLeave` does.
- If a domain of yours registers a cron task that loops over organisations, skip `ctx.tenantsOff`.
- If a domain should start closed in every organisation that has not chosen, add `access: 'groups'` to its `defineDomain`.
- Take `packages/shared/src/domain-grants.ts`, `auth.ts`, `errors.ts`, `ai/agents.ts` and `ai/chat.ts`, and the UI's `ui/pages/settings/DomainAccess.tsx`, `ui/hooks/useDomainGrants.ts` and `ui/lib/activity-words.ts`.
- Take `docs/CONCEPTS.md` §1 ("Domain access and the kill switch"), §9, §15, §19 and §20, and the CLAUDE.md files under `apps/web/src/permissions/`, `plugins/`, `api/middleware/`, `db/schema/` and `ui/pages/settings/`, where you have not rewritten them.

## Conflicts to expect

- `apps/web/src/api/index.ts`, if you changed the mount loop → keep `unitDoorMiddleware(unitId)` right after `unitMiddleware(unitId)` on both the prefix and `${prefix}/*`.
- A test that builds an `AuthContext` by hand → add `domains` (every unit id it may open) and `grantedDomains: []`; a hand-built requester without `domains` reads as every unit open.

## Verify

- `pnpm db:generate` prints "No schema changes, nothing to migrate" after the migration is in.
- `pnpm test api apps/web/tests/api/domain-access.test.ts apps/web/tests/api/agent-run-access.test.ts` passes.
- `pnpm test ui apps/web/tests/ui/domain-access.test.tsx apps/web/tests/ui/domain-guard.test.tsx` passes.
- `pnpm gate` passes.
