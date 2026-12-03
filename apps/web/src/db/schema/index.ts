/**
 * Schema barrel — every table file is re-exported from here so `drizzle.config.ts`,
 * `src/db/client.ts` (`typeof schema`) and the RLS coverage test see one surface.
 * Read ./CLAUDE.md before adding a table (RLS checklist).
 *
 * The kit's tables reach it through one slice per kit package (`pkg/{core,ai,agents,mcp}.ts`, each
 * re-exporting the table files that package owns); a kit file imports from its package's slice,
 * never from here. The app's own domains and the installed plugins sit beside them, and the
 * relations the shell composes.
 */

/**
 * The app domains' tables (`app-schema.ts`, docs/CONCEPTS.md §20), then the installed plugins'.
 * Position in this file decides nothing: a name exported by two
 * `export *` declarations is AMBIGUOUS, and TypeScript reports it (TS2308) instead of silently
 * letting one win — which is the loud failure that wants to happen before `pnpm db:generate`
 * writes DDL for a table that shadows a core one. Biome sorts these lines, so this one sits where
 * the sorter puts them.
 */
export * from '../../app-schema'
export * from '../../plugins/schema'
export * from '@rocketflare/kit-agents/schema'
export * from '@rocketflare/kit-ai/schema'
export * from '@rocketflare/kit-core/schema'
export * from '@rocketflare/kit-mcp/schema'
export * from './relations'
