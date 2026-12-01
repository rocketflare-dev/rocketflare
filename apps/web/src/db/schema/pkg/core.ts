/**
 * kit-core's schema slice: every table file kit-core owns, and the helpers they are built with.
 * A kit package imports a core table from here, never from the app's barrel (`db/schema`),
 * which also holds the app's domains and installed plugins.
 *
 * Each package has one such entry (`pkg/{core,ai,agents,mcp}.ts`), re-exporting its OWN files only;
 * the barrel composes them. A relation part (a `many()` field on a table another package owns) is
 * not a schema member and lives beside the entry (`pkg/<package>-relations.ts`); the shell's
 * `relations.ts` spreads the parts into its one `relations()` call per table; kit-core's own fields
 * on `users` and `tenants` are `./core-relations.ts`. A package's database type (`KitDatabase` over
 * its tables and the lower packages': `CoreSchema` in `db/client.ts`, `pkg/<package>-database.ts`
 * above it) is not a schema member either.
 */
export * from '../_helpers'
export * from '../access-requests'
export * from '../activity-events'
export * from '../ai-spans'
export * from '../api-keys'
export * from '../domain-grants'
export * from '../domain-settings'
export * from '../feature-flags'
export * from '../files'
export * from '../groups'
export * from '../invitation-send-counters'
export * from '../magic-link-tokens'
export * from '../notifications'
export * from '../oauth-providers'
export * from '../pending-uploads'
export * from '../plugin-events'
export * from '../rls'
export * from '../team-invitations'
export * from '../tenant-creation-counters'
export * from '../tenant-settings'
export * from '../tenant-user-settings'
export * from '../tenant-users'
export * from '../tenants'
export * from '../user-sessions'
export * from '../users'
