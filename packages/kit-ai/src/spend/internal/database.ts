/**
 * The view of kit-ai's lowest context, `spend` (the usage ledger and the budget engine): kit-core's
 * tables and the ledger's. kit-ai is held in four contexts, lowest first (spend, inference,
 * knowledge, conversation), and a file may not import a later one, so each context types its
 * handle by its own view and the whole package's, `../../internal/database.ts`, belongs to the top
 * one. Each view is the one below it plus its context's table files; the app's `Database`, a higher
 * view and a transaction all fit a lower one with no cast (`KitDatabase`, `db/client.ts`). Type
 * aliases, never interfaces.
 */
import type { CoreSchema, KitDatabase } from '@rocketflare/kit-core/db/client'

export type AiSpendSchema = CoreSchema & typeof import('../tables/ai-usage')

export type AiSpendDatabase = KitDatabase<AiSpendSchema>
