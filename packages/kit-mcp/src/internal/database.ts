/**
 * kit-mcp's view of the database: every lower package's tables, and its own (`./mcp.ts`).
 * `@rocketflare/kit-ai/internal/database` says how it is used.
 */

import type { KitDatabase } from '@rocketflare/kit-core/db/client'
import type { IntegrationsSchema } from '@rocketflare/kit-integrations/internal/database'

export type McpSchema = IntegrationsSchema & typeof import('../schema')

export type McpDatabase = KitDatabase<McpSchema>
