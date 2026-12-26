/**
 * Row-level security: the policies. drizzle-kit generates them from `tenantIsolation()` on every
 * tenant table, for the `rocketflare_app` role, which `packages/kit-tools/src/database/db-roles.ts`
 * creates NOLOGIN. The Worker logs in as the owner and steps down to the role for each statement it
 * runs for an organisation (`tenantDatabase`, `db/client.ts`).
 */
import { sql } from 'drizzle-orm'
import { pgPolicy } from 'drizzle-orm/pg-core'

/**
 * The least-privileged database role every organisation-scoped statement runs as.
 * Created (with grants) by `packages/kit-tools/src/database/db-roles.ts` — NOT by drizzle-kit, which is why
 * `entities: { roles: true }` must stay OFF in `drizzle.config.ts`.
 */
export const APP_ROLE = 'rocketflare_app'

/**
 * The active tenant, read from the transaction-local GUC that a scoped handle sets.
 *
 * Unset (or empty) → NULL → `tenant_id = NULL` is NULL → no row passes: nothing is
 * readable and nothing is writable. That is the safe default, not a fail-open one.
 */
const TENANT_GUC = sql`nullif(current_setting('app.tenant_id', true), '')::uuid`

/**
 * ONE policy predicate, shared by every table. Do not inline a copy per table: drizzle-kit
 * diffs the rendered SQL text, so a stray space shows up as N spurious `ALTER POLICY`
 * statements in the next migration.
 *
 * `USING` filters reads (and the pre-image of updates/deletes); `WITH CHECK` rejects writing
 * a row belonging to another tenant with a `42501` error.
 *
 * Deliberately no `FORCE ROW LEVEL SECURITY`: the table owner (what the Worker connects as)
 * keeps bypassing these policies, which is what lets sign-in, sweeps and administration work and what
 * makes the rollout reversible by config alone.
 *
 * @param table  table name, used only to name the policy
 * @param column the column holding the tenant id — `tenant_id` everywhere except
 *               `tenants` itself, which is policied on its own primary key
 */
export function tenantIsolation(table: string, column = sql`tenant_id`) {
  return pgPolicy(`${table}_tenant_isolation`, {
    as: 'permissive',
    for: 'all',
    to: APP_ROLE,
    using: sql`${column} = ${TENANT_GUC}`,
    withCheck: sql`${column} = ${TENANT_GUC}`,
  })
}

/**
 * The PLATFORM read policy — a second permissive policy, `FOR SELECT` only, on a table whose
 * `tenant_id` is nullable (`documents`, `chunks`): a row with NO tenant is the app describing
 * itself (a user guide), and every tenant may read it. Permissive policies are OR-ed, so a scoped
 * read sees its own tenant's rows plus the platform rows and nothing else.
 *
 * Writes are deliberately NOT widened. `tenantIsolation()` stays the only policy for INSERT,
 * UPDATE and DELETE, and its `WITH CHECK` (`tenant_id = <guc>`) is NULL for a null tenant — so a
 * scoped connection can neither create, alter nor delete a platform row. Platform rows are written
 * by the owner connection only (`ingestPlatformDocument`, from a job or a cron task).
 *
 * Always paired with `tenantIsolation()` on the same table; `rls-coverage.test.ts` checks the pair.
 */
export function platformReadable(table: string) {
  return pgPolicy(`${table}_platform_read`, {
    as: 'permissive',
    for: 'select',
    to: APP_ROLE,
    using: sql`tenant_id is null`,
  })
}

/**
 * `users` has no `tenant_id` — a user is global and belongs to MANY tenants through
 * `tenant_users` — so it is scoped by MEMBERSHIP of the active tenant instead.
 *
 * `WITH CHECK` is the same predicate: a user row can only be written by a connection scoped
 * to a tenant the user is already a member of. Creating a user is therefore impossible on a
 * scoped connection — deliberately: every path that does so (invite accept, login flows) is
 * pre-tenant by nature and runs on the owner connection, which bypasses RLS.
 *
 * Invariant the app must keep: every person a tenant can see has a `tenant_users` row
 * (invitations insert membership before anything else references the user).
 *
 * `exists` over the row's own id, never `id in (select …)`: Postgres answers `in` by reading the
 * organisation's whole membership, and then often everybody on the platform, to put one name beside a row.
 * `"users"."id"` is written out because `activity_events` has an `id` of its own.
 * Its cast is in a `select` of its own: since Postgres 17.12 a bare one keeps `activity_events`, which has a
 * policy too, from being read by `subject_id`.
 *
 * No recursion: `tenant_users`' own policy filters on `tenant_id` and never looks at `users`.
 */
export function membershipIsolation() {
  const predicate = sql`exists (select 1 from tenant_users m where m.tenant_id = ${TENANT_GUC} and m.user_id = "users"."id")`
  return pgPolicy('users_tenant_isolation', {
    as: 'permissive',
    for: 'all',
    to: APP_ROLE,
    using: predicate,
    withCheck: predicate,
  })
}

/**
 * People who are no longer members, for reading only: a run, a comment or an activity line keeps
 * its author's name after they leave. Someone the organisation has a departure for, or whose
 * membership its activity log mentions (support staff, and people who left before departures were
 * recorded), is readable by it and nobody else is.
 */
export function formerMemberReadable() {
  return pgPolicy('users_former_member_read', {
    as: 'permissive',
    for: 'select',
    to: APP_ROLE,
    using: sql`exists (select 1 from tenant_departures d where d.tenant_id = ${TENANT_GUC} and d.user_id = "users"."id") or exists (select 1 from activity_events e where e.tenant_id = ${TENANT_GUC} and e.subject_type = 'TenantMember' and e.subject_id = (select "users"."id"::text))`,
  })
}

/**
 * Tables the app role must never touch at all — `packages/kit-tools/src/database/db-roles.ts` REVOKEs them, which is
 * strictly stronger than a policy. They are pre-tenant / cross-tenant infrastructure written
 * by the auth paths through the owner connection, so a tenant-scoped connection cannot read
 * another tenant's sessions or OAuth tokens even if a policy were ever missed.
 *
 * `db-roles.ts` only REVOKEs the ones that exist (grants phase runs after migrations).
 */
export const RLS_REVOKED_TABLES = [
  'user_sessions',
  'magic_link_tokens',
  'native_sign_in_codes',
  'oauth_providers',
  'access_requests',
  // The authorization server's client cache and pending requests / codes
  // (`packages/kit-mcp/src/tables/oauth.ts`): written only by `/oauth/*` on the owner connection,
  // before any tenant is chosen.
  'oauth_clients',
  'oauth_requests',
] as const

/**
 * Deliberately NOT policied — every exclusion is a decision recorded here rather than hidden
 * by omission. The rls-coverage kit check asserts the unpolicied set in the live catalog
 * equals exactly this list, and that none of these tables has a `tenant_id` column (one that did
 * would need a policy). Add a table here only with a reason.
 *
 * The revoked tables are excluded because a REVOKE is stronger than a policy. `feature_flags` is
 * excluded for a different reason and is NOT revoked: it is platform-level rollout state with no
 * tenant column at all, readable by the app role on every request. Its per-tenant companion,
 * `tenant_feature_overrides`, is policied like any other tenant table.
 * `invitation_send_counters` has no tenant column either: its rows are daily counters keyed by a
 * `user:` or `tenant:` scope (a person's count spans tenants), holding numbers and no tenant data.
 * `tenant_creation_counters` is the same shape keyed by user: a count of organisations a person
 * created per day, which must outlive the organisations themselves.
 */
export const RLS_EXCLUDED_TABLES = [
  ...RLS_REVOKED_TABLES,
  'feature_flags',
  'invitation_send_counters',
  'tenant_creation_counters',
] as const

/**
 * An installed plugin declares ITS unpolicied tables through `ServerPlugin.rlsExcludedTables`,
 * and the rls-coverage kit check (`packages/kit-testkit/src/conformance/rls-coverage.ts`) unions the two — deliberately NOT here. This module
 * is imported by every schema file and by `drizzle.config.ts`; reading the server barrel from it
 * would close the cycle `rls.ts → plugins/server.ts → <plugin>/index.ts → db/schema → rls.ts`, and
 * the list above is built at module scope, so the loser of that race reads `undefined`. The list
 * has exactly one consumer, and unioning at the consumer costs nothing.
 */
