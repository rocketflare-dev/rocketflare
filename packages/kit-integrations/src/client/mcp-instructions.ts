/**
 * A remote MCP server's instructions for its tools, whole. A server may write far more about a tool
 * than belongs in every request (Google's document editing: 35,000 characters), and cut short
 * without a word the model guesses at the rest. So the model is sent the opening of a long one, told
 * there is more, and given one tool that reads it: all of it is there, and it costs only when used.
 *
 * The text is the server's word, so it reaches the model marked as data. Only the tools offered in
 * the same request can be read about: the list is built with them.
 */
import { LOAD_TOOLS, type Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import { asUntrusted } from '@rocketflare/kit-ai/tool-loop/internal/untrusted'
import { z } from 'zod'
import { MCP_TOOL_DESCRIPTION_MAX_CHARS } from './mcp-tool-shape'

export const MCP_INSTRUCTIONS_TOOL = 'mcp_tool_instructions'

/** The whole instructions of each offered tool whose description was cut, by the name the model calls. */
export type LongInstructions = Map<string, { readonly from: string; readonly text: string }>

/**
 * `description` as the model is sent it with every request; a long one is cut, says where the rest
 * is, and is kept whole in `long` under `name`.
 */
export function sentDescription(
  description: string | null | undefined,
  name: string,
  from: string,
  long: LongInstructions
): string {
  const text = description?.trim() ?? ''
  if (text.length <= MCP_TOOL_DESCRIPTION_MAX_CHARS) return text
  long.set(name, { from, text })
  return `${text.slice(0, MCP_TOOL_DESCRIPTION_MAX_CHARS)}\n${CUT}`
}

const CUT = `[Cut here. Before the first use of this tool in a conversation, read the rest with ${MCP_INSTRUCTIONS_TOOL}.]`
const CUT_WHERE_LOADED = `[Cut here. ${LOAD_TOOLS} answers the rest: read it before the first use of this tool in a conversation.]`

/**
 * What `tools` say of themselves where a loop sends them as cards (`Tool.longText`): there the answer
 * that loads one holds the whole text, and {@link instructionsTool} is not offered. In place, so each
 * tool stays its unit's.
 */
export function withLongText(tools: readonly Tool[], long: LongInstructions): void {
  for (const tool of tools) {
    const text = long.get(tool.name)?.text
    if (!text) continue
    tool.longText = { text, description: tool.description.replace(CUT, CUT_WHERE_LOADED) }
  }
}

/** The tool that reads them, or null when nothing offered was cut. */
export function instructionsTool(long: LongInstructions): Tool | null {
  const names = [...long.keys()]
  if (names.length === 0) return null
  const tool: Tool<{ tool: string }> = {
    name: MCP_INSTRUCTIONS_TOOL,
    description:
      'Read the full instructions of a tool whose description was cut, before you first use it.',
    label: 'Reading how a tool works',
    schema: z.object({ tool: z.enum(names as [string, ...string[]]) }),
    egress: false,
    sideEffects: false,
    readsContent: true,
    onlyWithoutCards: true,
    surfaces: ['chat', 'agents'],
    async handler(input) {
      const found = long.get(input.tool)
      if (!found) return JSON.stringify({ error: 'unknown_tool' })
      const source = `the instructions of ${input.tool} from ${found.from}, a remote MCP server`
      return asUntrusted(source, found.text, found.text.length)
    },
  }
  return tool as unknown as Tool
}
