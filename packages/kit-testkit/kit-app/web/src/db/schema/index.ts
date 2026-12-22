// The test kit's fixture app: a snapshot of the kit's `apps/web/src/db/schema/index.ts`. Do not edit: it is written from the kit's own file.
/**
 * Schema barrel — every table file is re-exported from here so `drizzle.config.ts`,
 * `src/db/client.ts` (`typeof schema`) and the RLS coverage test see one surface.
 * Read ./CLAUDE.md before adding a table (RLS checklist).
 *
 * The kit's tables reach it through one slice per kit unit (kit-core's, kit-agents' and kit-mcp's
 * `schema`, and kit-ai's three: the AI base's `models/schema`, `chat/schema` and
 * `knowledge/schema`), so a copy that leaves the chat or knowledge unit out of `src/kit.ts` drops
 * its line here too and its migration drops the tables. A kit file imports from its package's
 * slice, never from here. The app's own domains and the installed plugins sit beside them, and the
 * relations the shell composes.
 */

export * from '@rocketflare/kit-agents/schema'
export * from '@rocketflare/kit-ai/chat/schema'
export * from '@rocketflare/kit-ai/knowledge/schema'
export * from '@rocketflare/kit-ai/models/schema'
export * from '@rocketflare/kit-core/schema'
export * from '@rocketflare/kit-integrations/schema'
export * from '@rocketflare/kit-mcp/schema'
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
export * from './relations'
