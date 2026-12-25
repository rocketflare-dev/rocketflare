/**
 * The tool egress report `pnpm web tool:egress` prints, over the app its entry hands it
 * (`scripts/tool-egress.ts`): each unit's `tools(ctx)` called with the stub context, each tool's
 * `egress` / `readsContent`, every unit that could not be read (`packages/kit-ai/src/tool-loop/internal/egress.ts`)
 * and the governance findings — the trifecta and each agent's `maxAutonomy`
 * (`packages/kit-agents/src/governance/inventory.ts`). Nothing here imports the app.
 */

import type { AgentDirectory } from '@rocketflare/kit-agents/definition'
import {
  buildInventory,
  governanceFindings,
  type InventorySourceUnit,
} from '@rocketflare/kit-agents/governance/inventory'
import { CORE_TOOL_NAMES } from '@rocketflare/kit-ai/knowledge/tools'
import { installedToolUnits } from '@rocketflare/kit-ai/knowledge/tools/internal/tool-units'
import type { ToolSourceUnit } from '@rocketflare/kit-ai/tool-loop/internal/context'
import { readToolEgress, stubToolContext } from '@rocketflare/kit-ai/tool-loop/internal/egress'
import type { KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import type { ConfigLoader } from '@rocketflare/kit-core/platform/host'
import {
  egressProblems,
  governanceProblems,
  unitToolDeclarations,
} from '../plugins/internal/plugin-lib.mjs'
import { jobPayloadFindings } from './job-payloads'

/** What the report reads from the app: its units, its contracts, its config loader and its agents. */
export interface ToolEgressApp {
  readonly units: readonly (ToolSourceUnit & InventorySourceUnit)[]
  readonly contracts: KitContracts
  /** The app's config loader (`kit.config`): it validates the stub context's env. */
  readonly config: ConfigLoader
  readonly agents: AgentDirectory
}

/** The one JSON document the script prints: the egress report and the governance findings. */
export async function toolEgressReport(app: ToolEgressApp) {
  const report = await readToolEgress(
    installedToolUnits(app.units),
    stubToolContext(app, app.config)
  )
  // The trifecta and each agent's `maxAutonomy`, over the same values (`inventory.ts`).
  const governance = governanceFindings(
    await buildInventory({
      agents: app.agents,
      units: app.units,
      contracts: app.contracts,
      loadConfig: app.config,
    })
  )
  // The ids-only rule over every job payload the units declare (`./job-payloads.ts`), so
  // `pnpm plugin check` reads it from this one run.
  const jobPayloads = jobPayloadFindings(app.contracts.units)
  const contexts = chatContextFindings(
    app.units,
    new Set([...CORE_TOOL_NAMES, ...report.tools.map(t => t.tool)])
  )
  return { ...report, governance: [...governance, ...contexts], jobPayloads }
}

/**
 * What is wrong with the units' chat contexts (`chatContexts`): a kind outside its unit's namespace, or
 * declared twice, which nobody could open, and a tool name no installed unit has (`known`), which
 * would silently leave the tool out.
 */
export function chatContextFindings(
  units: readonly Pick<ToolSourceUnit, 'id' | 'kind' | 'chatContexts'>[],
  known: ReadonlySet<string>
) {
  return units.flatMap(({ id: unit, kind: unitKind, chatContexts = [] }) => {
    const found = (tool: string, message: string) => ({
      kind: 'chat_context' as const,
      unit,
      unitKind: unitKind === 'kit' ? ('core' as const) : unitKind,
      tool,
      message,
    })
    return chatContexts.flatMap(({ kind, tools }, i) => [
      ...(kind.startsWith(`${unit}.`)
        ? []
        : [found(kind, `chat context '${kind}' must be '${unit}.<name>'`)]),
      ...(chatContexts.findIndex(c => c.kind === kind) === i
        ? []
        : [found(kind, `chat context '${kind}' is declared twice`)]),
      ...(Array.isArray(tools) ? (tools as string[]) : [])
        .filter(name => !known.has(name))
        .map(name =>
          found(
            name,
            `chat context '${kind}' lists the tool '${name}', which no installed unit has`
          )
        ),
    ])
  })
}

/** One problem `pnpm plugin check` raises over the app's tools: `fail` fails the check. */
export interface ToolProblem {
  readonly severity: 'fail' | 'warn'
  /** `<unit>:egress:<tool>`, `<unit>:trifecta`, `<unit>:mcp-approval:<tool>`, `<unit>:chat-context:<tool or kind>` or `<unit>:autonomy:<agent>`, as the check prints it. */
  readonly id: string
  /** The unit's source, where the fix goes. */
  readonly file: string
  readonly problem: string
  readonly fix: string
}

/**
 * The tool problems `pnpm plugin check` raises, read in-process over the app its caller hands in:
 * `egress`, each tool with no `egress` answer (`fail`); `governance`, each tool set that breaks the
 * trifecta or whose `mcp.withoutApproval` does not hold and each chat context that names no such tool (`fail`), and each agent whose `maxAutonomy` is below the tools it is offered (`warn`).
 * Both read the values each unit's `tools(ctx)` returns and, for a builder the stub context could
 * not call (`unreadable`), the plugin's or domain's own `defineTool` calls under `repoRoot`. What an
 * app's conformance tests assert empty, so the gate fails where the check would.
 */
export async function toolProblems(
  app: ToolEgressApp,
  repoRoot: string
): Promise<{
  egress: ToolProblem[]
  governance: ToolProblem[]
  unreadable: { kind: string; unit: string; error: string }[]
}> {
  const report = await toolEgressReport(app)
  const declarations = unitToolDeclarations(
    repoRoot,
    app.units.map(u => ({ kind: u.kind, id: u.id }))
  )
  return {
    egress: egressProblems(report, declarations).map(p => ({
      severity: p.severity,
      id: p.kind === 'egress' ? `${p.unit}:egress:${p.tool}` : `${p.unit}:${p.kind}`,
      file: p.file,
      problem: p.problem,
      fix: p.fix,
    })),
    governance: governanceProblems(report, declarations).map(p => ({
      severity: p.severity,
      id: p.id,
      file: p.file,
      problem: p.problem,
      fix: p.fix,
    })),
    unreadable: report.unreadable,
  }
}
