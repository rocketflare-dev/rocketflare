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
import {
  type BuiltUnitTools,
  buildUnitTools,
  egressReportOf,
  stubToolContext,
} from '@rocketflare/kit-ai/tool-loop/internal/egress'
import { acts } from '@rocketflare/kit-ai/tool-loop/internal/governance'
import type { KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import type { ConfigLoader } from '@rocketflare/kit-core/platform/host'
import type { ZodType } from 'zod'
import {
  egressProblems,
  governanceProblems,
  unitToolDeclarations,
} from '../plugins/internal/plugin-lib.mjs'
import { type IntegrationFactsUnit, integrationFacts } from './integration-facts'
import { jobPayloadFindings } from './job-payloads'

/** What the report reads from the app: its units, its contracts, its config loader and its agents. */
export interface ToolEgressApp {
  readonly units: readonly (ToolSourceUnit & InventorySourceUnit & IntegrationFactsUnit)[]
  readonly contracts: KitContracts
  /** The app's config loader (`kit.config`): it validates the stub context's env. */
  readonly config: ConfigLoader
  readonly agents: AgentDirectory
}

/** The one JSON document the script prints: the egress report and the governance findings. */
export async function toolEgressReport(app: ToolEgressApp) {
  const ctx = stubToolContext(app, app.config)
  const built = await buildUnitTools(installedToolUnits(app.units), ctx)
  const report = egressReportOf(built)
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
  const untied = untiedContextTools(app.units, built)
  return {
    ...report,
    governance: [...governance, ...contexts, ...untied],
    jobPayloads,
    integrations: await integrationFacts(app.units, ctx),
  }
}

const unitKindOf = (kind: ToolSourceUnit['kind']) => (kind === 'kit' ? ('core' as const) : kind)

/** The field names an object schema has, or each side of a union together; null for any other. */
function fieldNames(schema: ZodType): readonly string[] | null {
  const { shape, options } = schema as { shape?: object; options?: readonly ZodType[] }
  if (shape) return Object.keys(shape)
  const sides = Array.isArray(options) ? options.map(fieldNames) : [null]
  return sides.some(side => side === null) ? null : sides.flatMap(side => side ?? [])
}

/**
 * The tools that act, in a chat context's own list (or its unit's own, where it has none), that nothing
 * ties to the open record: their input has no field of the ref's name, so the kit cannot refuse a call
 * about another, and they do not say that they check it themselves (`Tool.ownContextCheck`).
 */
export function untiedContextTools(
  units: readonly Pick<ToolSourceUnit, 'id' | 'kind' | 'chatContexts'>[],
  built: readonly Pick<BuiltUnitTools, 'unit' | 'tools'>[]
) {
  return units.flatMap(({ id: unit, kind: unitKind, chatContexts = [] }) =>
    chatContexts
      .filter(context => !context.readOnly)
      .flatMap(({ kind, ref, tools: listed }) => {
        const names = fieldNames(ref)
        if (!names) return []
        return built
          .flatMap(({ unit: owner, tools }) =>
            (tools ?? []).filter(tool =>
              Array.isArray(listed) ? listed.includes(tool.name) : owner.id === unit
            )
          )
          .filter(tool => {
            const fields = fieldNames(tool.schema)
            if (!acts(tool) || tool.ownContextCheck?.trim() || !fields) return false
            return !names.some(name => fields.includes(name))
          })
          .map(tool => ({
            kind: 'chat_context_tie' as const,
            unit,
            unitKind: unitKindOf(unitKind),
            tool: tool.name,
            message: `in a chat about '${kind}', '${tool.name}' may change something other than the open record: its input has none of ${names.map(name => `\`${name}\``).join(', ')}`,
          }))
      })
  )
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
      unitKind: unitKindOf(unitKind),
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
