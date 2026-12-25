/**
 * The tools, prompts and unit instructions a member's client sees. The tools: `toolsFor('mcp')` built from THEIR access scope and CASL
 * grant, then the organisation's exposure. One function, so the `/mcp` server and the consent
 * screen ("the tools that will be available") can never disagree.
 */

import { type ToolSourceUnit, toolsFor } from '@rocketflare/kit-ai/knowledge/tools'
import type { Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type { AgentToolContext } from '@rocketflare/kit-ai/tool-loop/internal/context'
import { isRemoteMcpTool } from '@rocketflare/kit-ai/tool-loop/internal/surfaces'
import { type ToolPerson, withToolPerson } from '@rocketflare/kit-ai/tool-loop/internal/tool-person'
import {
  MCP_TOOL_NAME_PATTERN,
  type McpPromptDef,
  type McpSettings,
} from '@rocketflare/kit-contracts/mcp'
import type { KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import type { RegisteredBindings } from '@rocketflare/kit-contracts/registry/registry'
import { asAppConfig } from '@rocketflare/kit-core/config/registry'
import { asAppDatabase } from '@rocketflare/kit-core/db/client'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import { accessScopeOf } from '@rocketflare/kit-core/permissions/internal/access'
import { actorOfAuth } from '@rocketflare/kit-core/permissions/internal/actor'
import { authRequester } from '@rocketflare/kit-core/permissions/internal/member-ability'
import type { Platform } from '@rocketflare/kit-core/platform/types'
import { type CoreUnit, isGovernedUnit } from '@rocketflare/kit-core/units/units'
import type { McpConfig } from '../config'
import { MCP_GET_DOCUMENT_MAX_CHARS } from '../limits'
import type { McpDatabase } from './database'
import { exposedOverMcp } from './settings'

export async function mcpToolsFor(input: {
  /** A handle scoped to the member's tenant (`tenantDatabase`). */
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
  /** For a list whose tools will run: what they call the units' services as the person with. */
  person?: Omit<ToolPerson, 'auth'>
}): Promise<Tool[]> {
  const { auth, person } = input
  const ctx: AgentToolContext = {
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
  }
  const tools = await toolsFor('mcp', person ? withToolPerson(ctx, { ...person, auth }) : ctx)
  // A remote MCP server's tool is never served here, whatever else says so: `toolsFor('mcp')`
  // refuses it already, and this list refuses it again, so no change to one can launder a remote
  // server's tool through the app to another client.
  return tools.filter(tool => !isRemoteMcpTool(tool) && exposedOverMcp(tool, input.settings))
}

/** What the prompt list and the instructions read from a unit: a plugin or a domain may fill them. */
export type McpPromptSourceUnit = CoreUnit & {
  readonly mcpPrompts?: readonly McpPromptDef[]
  readonly mcpInstructions?: string
}

/**
 * Every problem with the units' MCP prompts, one line each naming the unit: a name that is not an
 * `MCP_TOOL_NAME_PATTERN` name, a name an earlier unit (or the same one) already has, or an
 * argument named twice in one prompt. `assertMcpPrompts` refuses the app on any of them.
 */
export function mcpPromptProblems(units: readonly McpPromptSourceUnit[]): string[] {
  const out: string[] = []
  const owner = new Map<string, string>()
  for (const unit of units) {
    for (const prompt of unit.mcpPrompts ?? []) {
      const at = `${unit.id}: MCP prompt '${prompt.name}'`
      if (!MCP_TOOL_NAME_PATTERN.test(prompt.name)) {
        out.push(`${at}: the name is not 1–64 of A–Z a–z 0–9 _ -`)
        continue
      }
      const taken = owner.get(prompt.name)
      if (taken !== undefined) {
        out.push(`${at}: the name is already ${taken === unit.id ? 'its own' : `'${taken}'s`}`)
        continue
      }
      owner.set(prompt.name, unit.id)
      const args = (prompt.arguments ?? []).map(arg => arg.name)
      for (const name of new Set(args.filter((name, i) => args.indexOf(name) !== i))) {
        out.push(`${at}: the argument '${name}' is declared twice`)
      }
    }
  }
  return out
}

/** Whether `unit` is open to the member: the kit's always are; a plugin or a domain by `domains`. */
function openTo(auth: AuthContext, units: readonly CoreUnit[]) {
  const open = authRequester(auth, units).domains
  return (unit: CoreUnit) => !open || !isGovernedUnit(unit) || open.includes(unit.id)
}

/**
 * The prompts a member's client sees: those of the units open to THEM (a unit turned off for the
 * organisation, or closed to the person, contributes none: the tools' door), less any whose
 * `guard` their abilities refuse. Names are unique: `assertMcpPrompts` refused the app otherwise.
 * Pure: no read, so `prompts/list` costs nothing beyond the caller it already has.
 */
export function mcpPromptsFor(input: {
  units: readonly McpPromptSourceUnit[]
  auth: AuthContext & { tenantId: string }
}): McpPromptDef[] {
  const { auth, units } = input
  if (!units.some(unit => unit.mcpPrompts?.length)) return []
  const isOpen = openTo(auth, units)
  return units
    .filter(unit => unit.mcpPrompts?.length && isOpen(unit))
    .flatMap(unit => unit.mcpPrompts ?? [])
    .filter(prompt => !prompt.guard || auth.ability.can(prompt.guard.action, prompt.guard.subject))
}

/**
 * The units' own lines for the server's instructions: those of the units open to the member (the
 * prompts' door), in unit order, each trimmed. Pure.
 */
export function mcpUnitInstructionsFor(input: {
  units: readonly McpPromptSourceUnit[]
  auth: AuthContext & { tenantId: string }
}): string[] {
  const { auth, units } = input
  if (!units.some(unit => unit.mcpInstructions?.trim())) return []
  const isOpen = openTo(auth, units)
  return units
    .filter(unit => unit.mcpInstructions?.trim() && isOpen(unit))
    .map(unit => (unit.mcpInstructions ?? '').trim())
}
