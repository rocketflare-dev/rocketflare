/**
 * kit-agents' view of the database: kit-core's and kit-ai's tables, and its own (`../schema.ts`).
 * `@rocketflare/kit-ai/internal/database` says how it is used.
 */

import type { AiSchema } from '@rocketflare/kit-ai/internal/database'
import type { KitDatabase } from '@rocketflare/kit-core/db/client'

export type AgentsSchema = AiSchema & typeof import('../schema')

export type AgentsDatabase = KitDatabase<AgentsSchema>
