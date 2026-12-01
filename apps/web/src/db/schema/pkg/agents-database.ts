/**
 * kit-agents' view of the database: kit-core's and kit-ai's tables, and its own (`./agents.ts`).
 * `./ai-database.ts` says how it is used.
 */
import type { KitDatabase } from '../../client'
import type { AiSchema } from './ai-database'

export type AgentsSchema = AiSchema & typeof import('./agents')

export type AgentsDatabase = KitDatabase<AgentsSchema>
