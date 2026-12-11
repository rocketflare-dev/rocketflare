/**
 * The tools a member's client sees: `toolsFor('mcp')` built from THEIR access scope and CASL
 * grant, then the organisation's exposure. One function, so the `/mcp` server and the consent
 * screen ("the tools that will be available") can never disagree.
 */

import { type ToolSourceUnit, toolsFor } from '@rocketflare/kit-ai/knowledge/tools'
import type { Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type { McpSettings } from '@rocketflare/kit-contracts/mcp'
import type { KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import type { RegisteredBindings } from '@rocketflare/kit-contracts/registry/registry'
import { asAppConfig } from '@rocketflare/kit-core/config/registry'
import { asAppDatabase } from '@rocketflare/kit-core/db/client'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import { accessScopeOf } from '@rocketflare/kit-core/permissions/internal/access'
import { actorOfAuth } from '@rocketflare/kit-core/permissions/internal/actor'
import { authRequester } from '@rocketflare/kit-core/permissions/internal/member-ability'
import type { Platform } from '@rocketflare/kit-core/platform/types'
import type { McpConfig } from '../config'
import { MCP_GET_DOCUMENT_MAX_CHARS } from '../limits'
import type { McpDatabase } from './database'
import { exposedOverMcp } from './settings'

export async function mcpToolsFor(input: {
  /** A handle scoped to the member's tenant (`withTenantScope`). */
  db: McpDatabase
  cfg: McpConfig
  env: RegisteredBindings
  /** The request's hosted models (the knowledge tools' search) and its store (plugin tools). */
  platform: Pick<Platform, 'ai' | 'storage'>
  /** The app's units (`unitsOf(c)`): whose tools are offered, and the caller's doors. */
  units: readonly ToolSourceUnit[]
  contracts: KitContracts
  auth: AuthContext & { tenantId: string }
  settings: Pick<McpSettings, 'exposure' | 'exposedTools'>
}): Promise<Tool[]> {
  const { auth } = input
  const tools = await toolsFor('mcp', {
    db: asAppDatabase(input.db),
    cfg: asAppConfig(input.cfg),
    env: input.env,
    platform: input.platform,
    units: input.units,
    contracts: input.contracts,
    actor: actorOfAuth(auth),
    scope: accessScopeOf(auth),
    can: (action, subject) => auth.ability.can(action, subject),
    features: auth.features,
    requester: authRequester(auth, input.units),
    maxDocumentChars: MCP_GET_DOCUMENT_MAX_CHARS,
    // The client's model typed every argument; no URL here was written by a person in our UI.
    requesterUrls: new Set(),
  })
  return tools.filter(tool => exposedOverMcp(tool, input.settings))
}
