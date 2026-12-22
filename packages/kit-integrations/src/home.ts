/**
 * Home's "Integrations need attention": one line per connection the reader may see that is not
 * working, in plain words, and nothing at all (`null`) when nothing is wrong, so the section is not
 * on the page. It follows the same rule as the connection list (`rulesToSql` on `read`), and the
 * button appears only for a reader who may change that connection; anyone else is told whom to ask.
 */
import type { HomeIntegrations } from '@rocketflare/kit-contracts/home'
import { hasFeature } from '@rocketflare/kit-core/features/internal/flags'
import type { HomeContext } from '@rocketflare/kit-core/home/home'
import { rulesToSql } from '@rocketflare/kit-core/permissions/internal/rules-sql'
import { and, count, desc, eq, inArray } from 'drizzle-orm'
import { CONNECTION_COLUMNS, connectionInstance, INTEGRATIONS_FEATURE } from './connections'
import type { IntegrationsDatabase } from './internal/database'
import { plainWords } from './notices'
import { type IntegrationUnit, registeredIntegration } from './registry'
import { integrationConnections } from './schema'

/** How many lines Home shows; the rest are a count. */
export const HOME_INTEGRATION_ITEMS = 5

export async function homeIntegrations(ctx: HomeContext): Promise<HomeIntegrations | null> {
  const { auth } = ctx
  if (!hasFeature(auth, INTEGRATIONS_FEATURE)) return null
  const db = ctx.db as unknown as IntegrationsDatabase
  const units = (ctx.units ?? []) as unknown as readonly IntegrationUnit[]
  const where = and(
    eq(integrationConnections.tenantId, auth.tenantId),
    inArray(integrationConnections.state, ['needs_reconnect', 'error', 'degraded']),
    rulesToSql(auth.ability, 'read', 'IntegrationConnection', CONNECTION_COLUMNS)
  )
  const [rows, [total]] = await Promise.all([
    db
      .select()
      .from(integrationConnections)
      .where(where)
      .orderBy(desc(integrationConnections.updatedAt), desc(integrationConnections.id))
      .limit(HOME_INTEGRATION_ITEMS),
    db.select({ n: count() }).from(integrationConnections).where(where),
  ])
  if (rows.length === 0) return null
  return {
    total: Number(total?.n ?? rows.length),
    items: rows.map(row => {
      const title =
        registeredIntegration(units, row.integrationId)?.definition.title ?? row.integrationId
      const reconnect = row.state === 'needs_reconnect'
      const canFix = auth.ability.can('update', connectionInstance(row, auth.tenantId))
      const words = plainWords(
        title,
        reconnect ? 'needs_reconnect' : row.state === 'error' ? 'error' : 'degraded'
      )
      return {
        connectionId: row.id,
        integrationId: row.integrationId,
        title,
        status: reconnect ? ('reconnect_needed' as const) : ('needs_attention' as const),
        statusLabel: reconnect ? 'Reconnect needed' : 'Needs attention',
        message: canFix
          ? words.body
          : `${words.body.split('. ')[0]}. Ask an administrator to look at it.`,
        canFix,
        action: canFix ? (reconnect ? 'Reconnect' : 'Test connection') : null,
      }
    }),
  }
}
