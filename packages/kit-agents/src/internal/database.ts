/**
 * kit-agents' view of the database: kit-core's and kit-ai's tables, and its own (`./agents.ts`).
 * `./ai-database.ts` says how it is used.
 */
import type { KitDatabase } from '@rocketflare/kit-core/db/client'
import type { AiSchema } from '@rocketflare/kit-ai/internal/database'

export type AgentsSchema = AiSchema & typeof import('../schema')

export type AgentsDatabase = KitDatabase<AgentsSchema>
