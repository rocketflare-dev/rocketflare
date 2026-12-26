/**
 * `ctx.integrations`: the client a plugin's tool, job, event handler or agent run reaches for, so
 * nothing builds one by hand. Whose credential acts is never an argument: the actor, the requester,
 * the run and an `actAs` person come from the CONTEXT the SDK built (`ai.ts`, `jobs.ts`, `emit.ts`),
 * and `acting.ts` decides, by the rules documented there, which connection carries the call. Every
 * resulting call's span carries whom it ran as (`client.ts`).
 *
 * - `client({ integration })` answers the `IntegrationClient`, or throws `NotConnectedError` with a
 *   hint worded for a person (a tool lets it propagate; `tools.ts` turns it into `not_connected`).
 * - `resolveConnection({ integration })` answers the resolution without throwing, for code that
 *   would rather branch than catch.
 * - `mcp(target)` answers `{ listTools, callTool }` for a declared MCP integration's id or an
 *   admin-added server's slug: code calling a tool itself, with no approval, under the policy, the
 *   switch, who acts and the record (`mcp-direct.ts`). Loaded on first use.
 *
 * A context with a tenant (a tool, an event, an agent run) takes no `tenantId`; a job or a cron
 * task, which has none, names it per call.
 */

import { activeToolAudit } from '@rocketflare/kit-agents/governance/internal/tool-notes'
import type { Actor } from '@rocketflare/kit-core/permissions/internal/actor'
import { INTEGRATIONS_FEATURE } from '../connections'
import type { IntegrationClient } from '../define'
import { type ActingRequest, type Resolution, resolveConnection } from './acting'
import { createIntegrationClient } from './client'
import type { ClientEnv } from './env'
import { NotConnectedError } from './errors'
import type { IntegrationMcp } from './mcp-direct'

export type { IntegrationMcp }

export interface IntegrationTarget {
  readonly integration: string
  /** One of several connections of the owner (`many`); absent: the oldest usable one. */
  readonly connectionId?: string
}

/** What a context with a tenant offers. */
export interface ContextIntegrations {
  client(target: IntegrationTarget): Promise<IntegrationClient>
  resolveConnection(target: IntegrationTarget): Promise<Resolution>
  /**
   * A declared MCP integration's id (`<id>/<server>` for one of several servers), or an admin-added
   * server's slug: its tools, called by code.
   */
  mcp(target: string): IntegrationMcp
}

/** What a job or a cron task offers: the organisation per call. */
export interface BackgroundIntegrations {
  client(target: IntegrationTarget & { tenantId: string }): Promise<IntegrationClient>
  resolveConnection(target: IntegrationTarget & { tenantId: string }): Promise<Resolution>
  mcp(target: string, options: { tenantId: string }): IntegrationMcp
}

/** Who the context's calls run as: set by the SDK from the context, never by the plugin. */
export interface ContextActor {
  readonly actor: Actor
  /** The person behind the context (a run's requester, a chat caller); null: nobody. */
  readonly requesterUserId?: string | null
  /** A trigger acting as a person (`AgentEventTrigger.actAs`); needs that person's consent. */
  readonly actAs?: { readonly userId: string; readonly triggerKey?: string }
  /** The run the context belongs to; a function for a context that learns it per call (a tool). */
  readonly runId?: string | null | (() => string | null)
}

export interface ContextIntegrationsDeps {
  readonly env: ClientEnv
  readonly who: ContextActor
  /** The organisation's feature keys; absent: the installation's switch alone decides. */
  readonly features?: (tenantId: string) => Promise<readonly string[]>
}

async function resolveFor(
  deps: ContextIntegrationsDeps,
  tenantId: string,
  target: IntegrationTarget & { readonly server?: string }
): Promise<Resolution> {
  if (deps.features && !(await deps.features(tenantId)).includes(INTEGRATIONS_FEATURE)) {
    return {
      ok: false,
      error: 'not_connected',
      hint: 'Integrations are not turned on for this organisation.',
    }
  }
  const { who } = deps
  const request: ActingRequest = {
    actor: who.actor,
    tenantId,
    integrationId: target.integration,
    requesterUserId: who.requesterUserId ?? null,
    ...(who.actAs && { actAs: who.actAs }),
    ...(target.connectionId && { connectionId: target.connectionId }),
    ...(target.server && { server: target.server }),
    runId: typeof who.runId === 'function' ? who.runId() : (who.runId ?? null),
  }
  return resolveConnection(deps.env, request)
}

async function clientFor(
  deps: ContextIntegrationsDeps,
  tenantId: string,
  target: IntegrationTarget
): Promise<IntegrationClient> {
  const resolution = await resolveFor(deps, tenantId, target)
  if (!resolution.ok) {
    activeToolAudit()?.note({ integration: target.integration, connectionId: null, actingAs: null })
    throw new NotConnectedError(resolution.hint)
  }
  const { row, acting } = resolution
  // Inside an audited tool call the row says whom the call ran as, as an integration tool's does.
  activeToolAudit()?.note({
    integration: target.integration,
    connectionId: row.id,
    connectionOwner: row.ownerType === 'user' ? `user:${row.ownerUserId}` : 'org',
    actingAs: acting.actingAs,
  })
  return createIntegrationClient(deps.env, resolution)
}

/** `mcp(target)`, its code loaded on the first call so a context that never uses it pays nothing. */
function mcpFor(deps: ContextIntegrationsDeps, tenantId: string, target: string): IntegrationMcp {
  const opened = async () => {
    const { integrationMcp } = await import('./mcp-direct')
    return integrationMcp(deps, tenantId, target, (integration, server) =>
      resolveFor(deps, tenantId, { integration, ...(server && { server }) })
    )
  }
  return {
    listTools: async () => (await opened()).listTools(),
    callTool: async (name, args) => (await opened()).callTool(name, args),
  }
}

/** For a context that has a tenant. */
export function contextIntegrations(
  deps: ContextIntegrationsDeps,
  tenantId: string
): ContextIntegrations {
  return {
    client: target => clientFor(deps, tenantId, target),
    resolveConnection: target => resolveFor(deps, tenantId, target),
    mcp: target => mcpFor(deps, tenantId, target),
  }
}

/** For a job or a cron task. */
export function backgroundIntegrations(deps: ContextIntegrationsDeps): BackgroundIntegrations {
  return {
    client: ({ tenantId, ...target }) => clientFor(deps, tenantId, target),
    resolveConnection: ({ tenantId, ...target }) => resolveFor(deps, tenantId, target),
    mcp: (target, { tenantId }) => mcpFor(deps, tenantId, target),
  }
}
