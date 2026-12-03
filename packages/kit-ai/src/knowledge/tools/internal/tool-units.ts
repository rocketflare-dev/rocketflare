/**
 * The units the egress check and the inventory call: the kit's own tool list, then each governed
 * unit's `tools` / `agentTools`. The knowledge context's, beside the tool list it reads
 * (`../index.ts`); the check itself (`../../../tool-loop/internal/egress.ts`) is handed what this
 * assembles.
 */
import { isGovernedUnit } from '@rocketflare/kit-core/units/units'
import type { ToolSourceUnit } from '../../../tool-loop/internal/context'
import type { ToolUnit } from '../../../tool-loop/internal/egress'
import { assembleAgentTools, pluginTools } from '../index'

/**
 * One unit per installed plugin and per app domain (plugins first), read through the same `tools`
 * / `agentTools` the host calls. The kit's own units contribute through the core list, never here.
 */
export function pluginToolUnits(units: readonly ToolSourceUnit[]): ToolUnit[] {
  return units.filter(isGovernedUnit).map(p => ({
    kind: p.kind,
    id: p.id,
    builder: Boolean(p.tools ?? p.agentTools),
    tools: ctx => pluginTools(p, ctx),
  }))
}

/**
 * The kit's own tools: everything `buildAgentTools` returns that no other unit contributed — the
 * core knowledge tools and whatever the app appends there. Pass the other units so their tools
 * are not counted twice.
 */
export function coreToolUnit(others: readonly ToolUnit[]): ToolUnit {
  return {
    kind: 'core',
    id: 'core',
    tools: async ctx => {
      const theirs = new Set<string>()
      for (const unit of others) {
        try {
          for (const tool of (await unit.tools(ctx)) ?? []) theirs.add(tool.name)
        } catch {
          // reported against that unit by readToolEgress
        }
      }
      // Unrefused: this check is what reports a missing answer, so it must see the whole list.
      return (await assembleAgentTools(ctx)).tools.filter(tool => !theirs.has(tool.name))
    },
  }
}

/** Every unit here: the kit's own list, then each plugin, then each app domain. */
export function installedToolUnits(units: readonly ToolSourceUnit[]): ToolUnit[] {
  const plugins = pluginToolUnits(units)
  return [coreToolUnit(plugins), ...plugins]
}
