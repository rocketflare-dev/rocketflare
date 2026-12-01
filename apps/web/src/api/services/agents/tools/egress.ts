/**
 * The `egress` value check: can each tool send this organisation's data outside it?
 *
 * A type check cannot answer that. A unit's tools exist only once its `tools(ctx)` is CALLED, and
 * `as Tool` / `as Tool[]` casts are common, so a cast object literal compiles without the field.
 * This module calls every unit's builder with a stub context — every flag on, every permission
 * granted, so each builder hands back its largest set — and reads `egress` off the values it
 * returns. `pnpm plugin check` (through `scripts/tool-egress.ts`) and the gate's config test both
 * run it, and both FAIL a tool with no answer (`egress` is required); `buildAgentTools` refuses
 * one at run time (`./egress-required.ts`).
 *
 * Unit-agnostic on purpose: a unit is anything with an id and a `tools(ctx)` — the kit's own tool
 * list (plus whatever an app appends in `buildAgentTools`) and each installed plugin today, and
 * any other kind of unit that contributes tools tomorrow.
 *
 * The stub context has NO database: any query a builder makes throws, and that unit is reported
 * as unreadable rather than guessed at. A builder that reads a settings row before it builds
 * is unreadable here; one gated on something the stub lacks (a connection, a configured secret)
 * returns fewer tools than it defines, often `[]`. So a short read is never taken as the whole
 * answer: `plugin check` reads every `defineTool({ … })` call statically too and warns on any
 * defined tool the values did not show, and `units` says which units have a builder at all, so
 * a builder that showed nothing and declares nothing readable is reported as unverifiable.
 */
import { FEATURE_KEYS } from '@rocketflare/shared/features'
import { loadConfig } from '../../../../config'
import type { Database } from '../../../../db/client'
import { EMPTY_PLATFORM } from '../../../../platform/types'
import type { AnyServerPlugin } from '../../../../plugins/server'
import { type ServerUnit, serverUnits } from '../../../../units/server'
import type { Tool } from '../../ai/agent-loop'
import { answersTrifecta } from '../../ai/egress-guard'
import { assembleAgentTools, pluginTools } from './index'
import type { AgentToolContext } from './search-knowledge'

/** Something that contributes tools: the kit's own list, a plugin, or any later kind of unit. */
export interface ToolUnit {
  kind: string
  id: string
  tools(ctx: AgentToolContext): Tool[] | Promise<Tool[]> | undefined
  /** False for a unit that declares no builder at all (a plugin with neither `tools` nor `agentTools`). */
  builder?: boolean
}

/** One unit as the check called it: whether it has a builder, and how many tools came back. */
export interface ToolEgressUnit {
  kind: string
  unit: string
  builder: boolean
  /** The tools its builder returned under the stub context; null when it threw. */
  returned: number | null
}

/** One tool as the check read it. */
export interface ToolEgressEntry {
  kind: string
  unit: string
  tool: string
  egress: boolean | undefined
  readsContent: boolean | undefined
  /** `requiresApproval: true` — what the static trifecta read joins these with. */
  requiresApproval: boolean
  /** It has a source rule (`egressGuard`) or a recorded acceptance (`egressAccepted`). */
  answered: boolean
}

/** A unit whose builder threw under the stub context, so its tools could not be read. */
export interface UnreadableToolUnit {
  kind: string
  unit: string
  error: string
}

export interface ToolEgressReport {
  tools: ToolEgressEntry[]
  unreadable: UnreadableToolUnit[]
  units: ToolEgressUnit[]
}

/** What a builder sees when it touches the stub's database. */
export class StubDatabaseError extends Error {
  constructor() {
    super('the egress check builds tools with no database')
    this.name = 'StubDatabaseError'
  }
}

const STUB_TENANT = '00000000-0000-4000-8000-000000000001'
const STUB_USER = '00000000-0000-4000-8000-000000000002'

/** A database whose every member throws: a builder that queries is unreadable, never guessed. */
function noDatabase(): Database {
  return new Proxy({} as Database, {
    get() {
      throw new StubDatabaseError()
    },
  })
}

/**
 * The context every builder is called with: an owner who may do anything, every feature flag on
 * and no database, so each builder returns the most it ever would without reading a row.
 */
export function stubToolContext(): AgentToolContext {
  // Only what the config schema requires; no binding, so a builder reaching for one gets nothing.
  const env = {
    APP_ENV: 'development',
    APP_URL: 'http://localhost',
    APP_NAME: 'egress check',
    LOG_LEVEL: 'silent',
  }
  return {
    db: noDatabase(),
    cfg: loadConfig(env),
    env,
    platform: EMPTY_PLATFORM,
    scope: { tenantId: STUB_TENANT, userId: STUB_USER, groupIds: [], bypass: true },
    can: () => true,
    features: [...FEATURE_KEYS],
    requesterUrls: new Set<string>(),
    requester: { userId: STUB_USER, role: 'owner', isAdmin: true, groups: [] },
  }
}

/**
 * One unit per installed plugin and per app domain (plugins first), read through the same `tools`
 * / `agentTools` the host calls. A unit without a `kind` is a plugin.
 */
export function pluginToolUnits(
  plugins: readonly (Pick<AnyServerPlugin, 'shared' | 'tools' | 'agentTools'> & {
    kind?: string
  })[] = serverUnits
): ToolUnit[] {
  return plugins.map(p => ({
    kind: p.kind ?? 'plugin',
    id: p.shared.id,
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
export function installedToolUnits(units: readonly ServerUnit[] = serverUnits): ToolUnit[] {
  const plugins = pluginToolUnits(units)
  return [coreToolUnit(plugins), ...plugins]
}

/** One unit's builder, called: the tools it returned, or why it could not be called. */
export interface BuiltUnitTools {
  unit: ToolUnit
  tools: Tool[] | null
  error: string | null
}

/** Call each unit's builder with `ctx`, keeping the VALUES — what every check here reads. */
export async function buildUnitTools(
  units: readonly ToolUnit[],
  ctx: AgentToolContext = stubToolContext()
): Promise<BuiltUnitTools[]> {
  const out: BuiltUnitTools[] = []
  for (const unit of units) {
    try {
      out.push({ unit, tools: (await unit.tools(ctx)) ?? [], error: null })
    } catch (err) {
      out.push({ unit, tools: null, error: err instanceof Error ? err.message : String(err) })
    }
  }
  return out
}

/** Call each unit's builder with `ctx` and read `egress` / `readsContent` off what it returns. */
export async function readToolEgress(
  units: readonly ToolUnit[],
  ctx: AgentToolContext = stubToolContext()
): Promise<ToolEgressReport> {
  return egressReportOf(await buildUnitTools(units, ctx))
}

/** {@link readToolEgress} over builders already called. */
export function egressReportOf(built: readonly BuiltUnitTools[]): ToolEgressReport {
  const report: ToolEgressReport = { tools: [], unreadable: [], units: [] }
  for (const { unit, tools, error } of built) {
    const builder = unit.builder ?? true
    if (tools === null) {
      report.unreadable.push({ kind: unit.kind, unit: unit.id, error: error ?? 'unknown' })
      report.units.push({ kind: unit.kind, unit: unit.id, builder, returned: null })
      continue
    }
    report.units.push({ kind: unit.kind, unit: unit.id, builder, returned: tools.length })
    for (const tool of tools) {
      report.tools.push({
        kind: unit.kind,
        unit: unit.id,
        tool: tool.name,
        egress: typeof tool.egress === 'boolean' ? tool.egress : undefined,
        readsContent: typeof tool.readsContent === 'boolean' ? tool.readsContent : undefined,
        requiresApproval: tool.requiresApproval === true,
        answered: answersTrifecta(tool),
      })
    }
  }
  return report
}

/** The tools with no `egress` answer — what the check fails. */
export function missingEgress(report: ToolEgressReport): ToolEgressEntry[] {
  return report.tools.filter(t => t.egress === undefined)
}
