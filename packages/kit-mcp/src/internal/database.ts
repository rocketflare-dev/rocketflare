/**
 * kit-mcp's view of the database: every lower package's tables, and its own (`./mcp.ts`).
 * `./ai-database.ts` says how it is used.
 */

import type { AgentsSchema } from '@rocketflare/kit-agents/internal/database'
import type { KitDatabase } from '@rocketflare/kit-core/db/client'

export type McpSchema = AgentsSchema & typeof import('../schema')

export type McpDatabase = KitDatabase<McpSchema>
