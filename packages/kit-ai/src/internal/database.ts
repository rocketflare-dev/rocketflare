/**
 * kit-ai's view of the database: kit-core's tables and its own (`./ai.ts`). A kit-ai function that
 * reads only those takes an `AiDatabase`; the app hands it its whole `Database`, and a kit-agents or
 * kit-mcp caller its own narrower one, with no cast (`KitDatabase`, `db/client.ts`). A type alias,
 * never an interface.
 */
import type { CoreSchema, KitDatabase } from '@rocketflare/kit-core/db/client'

export type AiSchema = CoreSchema & typeof import('../schema')

export type AiDatabase = KitDatabase<AiSchema>
