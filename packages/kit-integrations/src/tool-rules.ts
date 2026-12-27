/**
 * What decides how an integration's tools may be used right now: the admin's choice for each and the
 * products that are on (both on the installation), and the choices of the person the call is for. Read
 * when a tool list is built and again before every call, never kept.
 */
import type { IntegrationPolicy } from '@rocketflare/kit-contracts/integrations'
import {
  type IntegrationMcpPersonalApproval,
  mcpStricter,
} from '@rocketflare/kit-contracts/integrations'
import { and, eq, inArray } from 'drizzle-orm'
import type { ConnectionRow } from './connections'
import type { ToolChoices } from './declared-tools'
import type { IntegrationsDatabase } from './internal/database'
import { accountAllowed } from './mcp-servers'
import {
  integrationConnections,
  integrationInstallations,
  integrationMcpConnectionToolChoices,
} from './schema'

export interface ToolRules {
  /** The admin's choice per tool (the installation's `policy.tools`). */
  readonly choices: ToolChoices | undefined
  /** The products an admin turned on or off (`policy.servers`). */
  readonly servers?: IntegrationPolicy['servers']
  /** The person's own choices, while an account of theirs is the one that acts; else null. */
  readonly mine: ReadonlyMap<string, IntegrationMcpPersonalApproval> | null
  /** The installation they were read from, for deciding whose account acts (`client/acting.ts`). */
  readonly installation?: {
    readonly enabled: true
    readonly policy: IntegrationPolicy
    readonly baseUrl: string | null
  }
}

/** A connection that may carry a call: not disconnected, not waiting for a reconnect. */
export const usable = (row: Pick<ConnectionRow, 'state'>) =>
  row.state !== 'disconnected' && row.state !== 'needs_reconnect'

/**
 * The rules of each of `integrationIds` this organisation has turned on, for a call made for `userId`.
 * An account the organisation no longer allows, or one that needs a reconnect, is not the one that
 * acts, so its choices do not count: the organisation's account never runs under a person's.
 */
export async function toolRules(
  db: Pick<IntegrationsDatabase, 'select'>,
  tenantId: string,
  userId: string | null,
  integrationIds: readonly string[]
): Promise<Map<string, ToolRules>> {
  if (integrationIds.length === 0) return new Map()
  const ids = [...integrationIds]
  const [installations, accounts] = await Promise.all([
    db
      .select({
        id: integrationInstallations.integrationId,
        policy: integrationInstallations.policy,
        baseUrl: integrationInstallations.baseUrl,
      })
      .from(integrationInstallations)
      .where(
        and(
          eq(integrationInstallations.tenantId, tenantId),
          inArray(integrationInstallations.integrationId, ids),
          eq(integrationInstallations.enabled, true)
        )
      ),
    userId === null
      ? []
      : db
          .select({
            integrationId: integrationConnections.integrationId,
            state: integrationConnections.state,
            accountDomain: integrationConnections.accountDomain,
            toolName: integrationMcpConnectionToolChoices.toolName,
            approval: integrationMcpConnectionToolChoices.approval,
          })
          .from(integrationConnections)
          .leftJoin(
            integrationMcpConnectionToolChoices,
            and(
              eq(integrationMcpConnectionToolChoices.tenantId, integrationConnections.tenantId),
              eq(integrationMcpConnectionToolChoices.connectionId, integrationConnections.id)
            )
          )
          .where(
            and(
              eq(integrationConnections.tenantId, tenantId),
              inArray(integrationConnections.integrationId, ids),
              eq(integrationConnections.ownerType, 'user'),
              eq(integrationConnections.ownerUserId, userId)
            )
          ),
  ])
  return new Map(
    installations.map(({ id, policy, baseUrl }) => {
      const acting = accounts.filter(
        a =>
          a.integrationId === id &&
          usable(a) &&
          policy.allowUserConnections &&
          accountAllowed(policy, a)
      )
      const mine = new Map<string, IntegrationMcpPersonalApproval>()
      for (const { toolName, approval } of acting) {
        if (toolName && approval) {
          mine.set(toolName, mcpStricter(mine.get(toolName) ?? 'allow', approval))
        }
      }
      return [
        id,
        {
          choices: policy.tools,
          servers: policy.servers,
          mine: acting.length > 0 ? mine : null,
          installation: { enabled: true as const, policy, baseUrl },
        },
      ] as const
    })
  )
}
