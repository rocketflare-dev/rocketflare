/**
 * The schema kit — the build-time symbols a plugin's table file needs at MODULE scope.
 *
 * **This is one of the two things that cannot be injected.** Every other host capability reaches a
 * plugin through an execution context, but a `pgTable(...)` call runs when the module is
 * evaluated, long before any request, job or run exists. drizzle-kit then reads those tables
 * statically to generate DDL. So these symbols have to be importable, and this file is where
 * they are declared to be.
 *
 * **Why it sits here, beside `rls.ts`, and not somewhere tidier.** `rls.ts` documents the cycle
 * this file has to stay out of: `rls.ts → plugins/server.ts → <plugin>/index.ts → db/schema →
 * rls.ts`. A module that a plugin's SCHEMA imports is as far upstream as anything in the app gets,
 * so it must read neither the plugin barrel nor `db/schema/index.ts` — which re-exports
 * `plugins/schema.ts`, which re-exports every installed plugin. Hence the imports below name
 * individual FILES.
 *
 * **It is deliberately not in `db/schema/index.ts`.** Every line of that barrel is an `export *`
 * over a table file, and drizzle-kit reads it as the schema; a re-export layer in there earns
 * nothing and invites an ambiguous name. Nothing is lost — a plugin imports this module directly.
 *
 * The core tables here serve two distinct needs. `tenants`,
 * `users`, `groups`, `files`, `agentRuns` and `documents` are **FK and relation targets** — what a
 * plugin's own table points AT: `files` for a document the unit stored (`storeUploadedFile`,
 * `./uploads`), `agentRuns` for the run that read or produced a row (a nullable column,
 * `ON DELETE SET NULL`, so a pruned run leaves the row), `documents` for the knowledge-base document
 * a row was ingested as (`ingestDocument`, `./knowledge`; nullable, `ON DELETE SET NULL` likewise). They
 * are the app schema's own objects, so drizzle-kit generates the same constraint it would for a kit
 * table. `agentRuns` is kit-agents' table and `documents` kit-ai's knowledge table: an app that left
 * the agents or the knowledge unit out has no `agent_runs` or `documents`, and a unit referencing
 * one needs that surface.
 * `activityEvents`, `tenantUsers`, `groupTypes` and `groupMembers` are **query targets**: a plugin
 * that aggregates the core rows (a cube, a fact table, a report) names them at module scope,
 * where no context exists yet and `allTables()` cannot be called. Both are legitimate; neither is a
 * licence to reach for a core table that is not on this list, because that is what the injected
 * contexts are for.
 *
 * `groupMembers` reads as the odd one out. It is here because a
 * plugin's own tenant-isolation and visibility TESTS have to put somebody in a group to prove the
 * predicate narrows — and `allTables()`, the widest accessor in the surface, is the wrong tool
 * for a table whose name they already know. A declared name is the narrower answer.
 *
 * Note the rule that goes with all of them: **a plugin declares `relations()`
 * for its OWN tables only.** On drizzle-orm 0.45.2 a second `relations()` for a core table merges
 * at runtime but not at the type level, and silently strips `with:` from that table's query results
 * app-wide (`apps/web/src/plugins/schema.ts` has the measurement). The `one()` side on the plugin's
 * own table expresses the FK fully; only the `many()` back-reference is unavailable.
 */

export { agentRuns } from '@rocketflare/kit-agents/schema'
export { documents } from '@rocketflare/kit-ai/schema'
export { activityEvents } from '@rocketflare/kit-core/activity/internal/tables/activity-events'
export {
  RESOURCE_VISIBILITY_VALUES,
  tenantRef,
  timestamps,
} from '@rocketflare/kit-core/db/internal/columns'
export { membershipIsolation, tenantIsolation } from '@rocketflare/kit-core/db/internal/rls'
export { files } from '@rocketflare/kit-core/files/internal/tables/files'
export { users } from '@rocketflare/kit-core/identity/tables/users'
export { groupMembers, groups, groupTypes } from '@rocketflare/kit-core/org/internal/tables/groups'
export { tenantUsers } from '@rocketflare/kit-core/org/internal/tables/tenant-users'
export { tenants } from '@rocketflare/kit-core/org/tables/tenants'
/**
 * The installation and connection tables of `kit:integrations`, **FK targets only**: a plugin's
 * table keys itself to a connection with a composite foreign key `(tenant_id, connection_id)` onto
 * `integrationConnections` (`tenant_id, id`), cascading, so removing a connection removes its rows.
 * Never the credentials, claims or consents: a secret has no reader but the kit's client.
 */
export {
  integrationConnections,
  integrationInstallations,
} from '@rocketflare/kit-integrations/schema'
