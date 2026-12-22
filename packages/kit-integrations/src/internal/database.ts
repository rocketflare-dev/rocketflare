/**
 * kit-integrations' view of the database: every lower package's tables, and its own
 * (`../schema`). `@rocketflare/kit-ai/internal/database` says how it is used.
 */

import type { AgentsSchema } from '@rocketflare/kit-agents/internal/database'
import type { KitDatabase } from '@rocketflare/kit-core/db/client'

export type IntegrationsSchema = AgentsSchema & typeof import('../schema')

export type IntegrationsDatabase = KitDatabase<IntegrationsSchema>
