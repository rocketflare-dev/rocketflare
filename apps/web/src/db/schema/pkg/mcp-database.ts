/**
 * kit-mcp's view of the database: every lower package's tables, and its own (`./mcp.ts`).
 * `./ai-database.ts` says how it is used.
 */
import type { KitDatabase } from '../../client'
import type { AgentsSchema } from './agents-database'

export type McpSchema = AgentsSchema & typeof import('./mcp')

export type McpDatabase = KitDatabase<McpSchema>
