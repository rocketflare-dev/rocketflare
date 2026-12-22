/**
 * A remote MCP server's listed tool, made fit for the tool loop: the name the model calls it by,
 * the zod schema its input is checked against, and what is wrong with it when it can never be
 * offered. Pure: no database, no network. `client/mcp-tools.ts` builds the `Tool`s from it, and the
 * admin's tools picker (`mcp.ts`) shows the same answer, so the two can never disagree.
 *
 * - **The name** is `<slug>_<tool>`: every character the model APIs refuse becomes `_`, and it is cut
 *   at 64 (`MCP_TOOL_NAME_PATTERN`). Two of a server's tools that come out the same are BOTH refused
 *   (`name_clash`): never renamed again, never one silently winning. A slug has no `_`, so two
 *   servers' names never meet.
 * - **The schema** is the server's word, so it is capped (size, nesting) and must describe an
 *   object. A `pattern` is dropped before it is compiled, so a server cannot make the Worker run a
 *   regular expression of its choosing on every call (the server checks its own input anyway); a
 *   reference outside the schema, a conditional or an unknown type is refused (`schema_unsupported`).
 */
import type {
  IntegrationMcpTool,
  IntegrationMcpToolProblem,
} from '@rocketflare/kit-contracts/integrations'
import { MCP_TOOL_NAME_PATTERN } from '@rocketflare/kit-contracts/mcp'
import { type ZodType, z } from 'zod'

/** The most a tool's input schema may weigh, as JSON. */
export const MCP_TOOL_SCHEMA_MAX_CHARS = 32_000
/** The deepest a tool's input schema may nest. */
export const MCP_TOOL_SCHEMA_MAX_DEPTH = 16
/** The most of a server's description the model reads. */
export const MCP_TOOL_DESCRIPTION_MAX_CHARS = 2_000
/** The longest name the model APIs take. */
const NAME_MAX = 64

/** Keywords whose value is one schema. */
const ONE_SCHEMA = new Set([
  'items',
  'additionalProperties',
  'not',
  'contains',
  'propertyNames',
  'additionalItems',
  'unevaluatedProperties',
  'unevaluatedItems',
])
/** Keywords whose value is a list of schemas. */
const SCHEMA_LIST = new Set(['anyOf', 'oneOf', 'allOf', 'prefixItems'])
/** Keywords whose value maps names to schemas. */
const SCHEMA_MAP = new Set(['properties', '$defs', 'definitions', 'dependentSchemas'])

/**
 * The name the model calls `tool` of the server `slug` by: `<slug>_<tool>`, unless the server
 * already named it that way (`fling_list` on `fling` stays `fling_list`, never `fling_fling_list`).
 */
export function mcpAgentToolName(slug: string, tool: string): string {
  const clean = tool.replace(/[^A-Za-z0-9_-]/g, '_')
  return (clean.startsWith(`${slug}_`) ? clean : `${slug}_${clean}`).slice(0, NAME_MAX)
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** A copy of a schema node without its `pattern`s; throws `SchemaTooDeep` past the nesting cap. */
function withoutPatterns(node: unknown, depth: number): unknown {
  if (depth > MCP_TOOL_SCHEMA_MAX_DEPTH) throw new SchemaTooDeep()
  if (Array.isArray(node)) return node.map(item => withoutPatterns(item, depth + 1))
  if (!isObject(node)) return node
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(node)) {
    if (key === 'pattern' || key === 'patternProperties') continue
    if (ONE_SCHEMA.has(key)) out[key] = withoutPatterns(value, depth + 1)
    else if (SCHEMA_LIST.has(key) && Array.isArray(value)) {
      out[key] = value.map(item => withoutPatterns(item, depth + 1))
    } else if (SCHEMA_MAP.has(key) && isObject(value)) {
      out[key] = Object.fromEntries(
        Object.entries(value).map(([name, item]) => [name, withoutPatterns(item, depth + 1)])
      )
    } else out[key] = value
  }
  return out
}

class SchemaTooDeep extends Error {}

/** The zod schema a tool's input is checked against, or why there is none. */
export function mcpToolInputSchema(
  inputSchema: Record<string, unknown>
):
  | { ok: true; schema: ZodType<Record<string, unknown>> }
  | { ok: false; problem: IntegrationMcpToolProblem } {
  let size: number
  try {
    size = JSON.stringify(inputSchema).length
  } catch {
    return { ok: false, problem: 'schema_unsupported' }
  }
  if (size > MCP_TOOL_SCHEMA_MAX_CHARS) return { ok: false, problem: 'schema_too_large' }
  if (inputSchema.type !== 'object') return { ok: false, problem: 'schema_not_object' }
  let cleaned: unknown
  try {
    cleaned = withoutPatterns(inputSchema, 0)
  } catch (error) {
    if (error instanceof SchemaTooDeep) return { ok: false, problem: 'schema_too_deep' }
    return { ok: false, problem: 'schema_unsupported' }
  }
  try {
    const { $schema: _version, ...rest } = cleaned as Record<string, unknown>
    const schema = z.fromJSONSchema(rest as never) as ZodType<Record<string, unknown>>
    // The model is sent the schema rendered back from zod: one it cannot render is unusable.
    z.toJSONSchema(schema, { target: 'draft-7', io: 'input', unrepresentable: 'any' })
    return { ok: true, schema }
  } catch {
    return { ok: false, problem: 'schema_unsupported' }
  }
}

/** One listed tool as the tool loop would take it. */
export type McpToolShape =
  | {
      readonly ok: true
      readonly agentName: string
      readonly schema: ZodType<Record<string, unknown>>
    }
  | {
      readonly ok: false
      readonly agentName: string | null
      readonly problem: IntegrationMcpToolProblem
    }

/** Every listed tool of the server `slug`, by its name on the server. */
export function mcpToolShapes(
  slug: string,
  tools: readonly Pick<IntegrationMcpTool, 'name' | 'inputSchema'>[]
): Map<string, McpToolShape> {
  const names = new Map<string, number>()
  for (const tool of tools) {
    const name = mcpAgentToolName(slug, tool.name)
    names.set(name, (names.get(name) ?? 0) + 1)
  }
  const out = new Map<string, McpToolShape>()
  for (const tool of tools) {
    const agentName = mcpAgentToolName(slug, tool.name)
    if ((names.get(agentName) ?? 0) > 1 || !MCP_TOOL_NAME_PATTERN.test(agentName)) {
      out.set(tool.name, { ok: false, agentName: null, problem: 'name_clash' })
      continue
    }
    const input = mcpToolInputSchema(tool.inputSchema)
    out.set(
      tool.name,
      input.ok
        ? { ok: true, agentName, schema: input.schema }
        : { ok: false, agentName: null, problem: input.problem }
    )
  }
  return out
}
