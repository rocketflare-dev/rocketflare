/**
 * What the units' integrations declare, as VALUES: the part of the value report
 * (`./tool-egress.ts`) that `pnpm plugin check` holds to `../plugins/integration-rules.mjs`. Each
 * tools builder is called as Settings calls it, with a client that reaches nobody.
 */
import type { AgentToolContext, Tool } from '@rocketflare/kit-sdk/ai'
import type { IntegrationClient, IntegrationDefinition } from '@rocketflare/kit-sdk/integrations'

export interface IntegrationFacts {
  readonly unit: string
  readonly id: string
  readonly mcp: boolean
  readonly icon: boolean
  /** The titles with no permission sentence of their own or the integration's: products, servers, or it. */
  readonly unexplained: readonly string[]
  /** The tools that start on Always allow and change something (MCP: do not say they only read), by the name the model sees. */
  readonly unasked: readonly string[]
  /** Why the tools could not be listed. */
  readonly error: string | null
}

export interface IntegrationFactsUnit {
  readonly id: string
  readonly integrations?: readonly IntegrationDefinition[]
}

const nobody = new Proxy({} as IntegrationClient, {
  get(_target, key) {
    // Awaited or printed by accident, it is an ordinary object.
    if (typeof key === 'symbol' || key === 'then') return undefined
    throw new Error(`client.${key} was used while the tools were built`)
  },
})

const said = (sentences: readonly string[] | undefined) => sentences?.some(s => s.trim()) ?? false

/** Always allow from the start, on a tool that says it changes something. */
const unasked = (tool: Tool) =>
  tool.sideEffects === true && tool.requiresApproval === false && !tool.requiresApprovalWhen

async function changingTools(definition: IntegrationDefinition, ctx: AgentToolContext) {
  const { id, mcp, tools, products = {} } = definition
  if (mcp) {
    // Which of the server's tools change something only the server says, and nobody has asked it: one its
    // author did not mark as reading counts, unless an agent run asks (`approvalInRuns`).
    return mcp.tools
      .filter(tool => tool.approval === 'never' && !tool.reads && !tool.approvalInRuns)
      .map(tool => `${id}_${tool.name.replace('.', '_')}`)
  }
  const own = ((await tools?.(ctx, nobody)) ?? []).filter(unasked).map(t => `${id}_${t.name}`)
  const theirs = await Promise.all(
    Object.entries(products).map(async ([key, product]) =>
      (await product.tools(ctx, nobody)).filter(unasked).map(t => `${id}_${key}_${t.name}`)
    )
  )
  return [...own, ...theirs.flat()]
}

export async function integrationFacts(
  units: readonly IntegrationFactsUnit[],
  ctx: AgentToolContext
): Promise<IntegrationFacts[]> {
  const out: IntegrationFacts[] = []
  for (const unit of units) {
    for (const definition of unit.integrations ?? []) {
      const { id, title, icon, permissions, products, mcp } = definition
      const parts = Object.values(products ?? mcp?.servers ?? {})
      let changing: string[] = []
      let error: string | null = null
      try {
        changing = await changingTools(definition, ctx)
      } catch (err) {
        error = err instanceof Error ? err.message : String(err)
      }
      out.push({
        unit: unit.id,
        id,
        mcp: mcp !== undefined,
        icon: Boolean(icon?.trim()),
        unexplained: said(permissions)
          ? []
          : parts.length > 0
            ? parts.filter(p => !said(p.permissions)).map(p => p.title)
            : [title],
        unasked: changing,
        error,
      })
    }
  }
  return out
}
