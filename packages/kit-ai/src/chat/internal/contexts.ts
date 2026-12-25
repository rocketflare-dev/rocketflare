/**
 * What a chat on a page is about (`ServerPlugin.chatContexts`).
 *
 * - **The thread's own, for good.** Its kind and ref are stored when it is created and read from its
 *   row ever after: no message, model or tool input carries them.
 * - **Opened as the person, for every turn**, before each call that acts, and on Approve. The unit must
 *   be open to them, its flag on, its guard and its own `open` must let them. Otherwise the turn is
 *   refused: a thread about something never falls back to ordinary chat, whose tools are more. A role
 *   confined to its own paths (every external one) never gets here: `/api/chat` is not theirs.
 * - **It narrows the tools, and adds none**: {@link contextTools}, over what the person's own chat has.
 * - **A browser sends ids, never prompt text.** What the model reads is what `open` wrote, capped and
 *   marked as data. The hint is checked by the unit's schema and grants nothing.
 */
import {
  CHAT_CONTEXT_MAX_TOOL_TURNS,
  CHAT_MAX_TOOL_TURNS,
  type ChatContextHint,
  type ChatContextRef,
} from '@rocketflare/kit-contracts/ai/chat'
import { KNOWLEDGE_TOOLS } from '@rocketflare/kit-contracts/ai/embeddings'
import { BadRequestError, ForbiddenError, NotFoundError } from '@rocketflare/kit-core/http/errors'
import type { ZodType } from 'zod'
import { openUnits, ownTool, unitOfTool } from '../../knowledge/tools'
import type { SystemPrompt } from '../../models/types'
import type { ConversationRow } from '../../schema'
import type { Tool, ToolCallInfo } from '../../tool-loop/agent-loop'
import type {
  AgentToolContext,
  ChatContextAnswer,
  ChatContextDefinition,
  ToolSourceUnit,
} from '../../tool-loop/internal/context'
import { acts } from '../../tool-loop/internal/governance'
import { asUntrusted } from '../../tool-loop/internal/untrusted'
import { jsonDigest } from './approval-card'

/** The most of a context's text a turn sends: it goes with every model turn. */
export const CHAT_CONTEXT_TEXT_MAX_CHARS = 8_000

/** The kit's tools a context offers when it names none, beside its unit's own. */
const DEFAULT_KIT_TOOLS: readonly string[] = [KNOWLEDGE_TOOLS.search, KNOWLEDGE_TOOLS.get]

/** A kind and the unit it belongs to. */
interface UnitChatContext {
  unitId: string
  definition: ChatContextDefinition
}

export interface OpenedChatContext extends UnitChatContext, ChatContextAnswer {
  /** As the unit's schema parsed it: what is stored, and what a tool is told (`call.context`). */
  ref: ChatContextRef['ref']
}

/** What a thread's row says it is about; null for an ordinary chat. */
export function contextOf(
  row: Pick<ConversationRow, 'contextKind' | 'contextRef'>
): ChatContextRef | null {
  return row.contextKind ? { kind: row.contextKind, ref: row.contextRef ?? {} } : null
}

/** `kind` among `units`: its namespace says whose it is. */
export function chatContextOfKind(
  units: readonly ToolSourceUnit[],
  kind: string
): UnitChatContext | undefined {
  const unitId = kind.slice(0, kind.indexOf('.'))
  const definition = units
    .find(unit => unit.id === unitId)
    ?.chatContexts?.find(context => context.kind === kind)
  return definition && { unitId, definition }
}

/** The digest a person's threads about one thing share. */
export const contextKey = (ref: ChatContextRef['ref']) => jsonDigest(ref)

function parsed(schema: ZodType, value: unknown): Record<string, unknown> {
  const result = schema.safeParse(value)
  if (!result.success)
    throw new BadRequestError('What this chat is about was not understood', 'chat_context_invalid')
  return result.data as Record<string, unknown>
}

/**
 * The thing, opened for the person `ctx` was built for: 404 when no unit open to them registers its
 * kind or its flag is off, 403 when its guard refuses, 400 when the ref or the hint does not parse,
 * else whatever the unit's `open` refuses with.
 */
export async function openChatContext(
  ctx: AgentToolContext,
  about: ChatContextRef,
  hint?: ChatContextHint | null
): Promise<OpenedChatContext> {
  const found = chatContextOfKind(openUnits(ctx), about.kind)
  const { feature, guard } = found?.definition ?? {}
  if (!found || (feature !== undefined && !ctx.features?.includes(feature)))
    throw new NotFoundError('What this chat is about can no longer be opened here')
  if (guard && !ctx.can?.(guard.action, guard.subject))
    throw new ForbiddenError('You may not open what this chat is about')
  const { definition, unitId } = found
  const ref = parsed(definition.ref, about.ref)
  const seen = hint && definition.hint ? parsed(definition.hint, hint) : undefined
  const answer = await definition.open({ ...ctx, unitId }, ref, seen)
  refuseWider(definition, answer)
  return { ...answer, definition, unitId, ref: ref as ChatContextRef['ref'] }
}

/**
 * A kind that lists its tools is held to the list, whatever `open` answers for one: the list is what
 * the gate checks for a misspelt name.
 */
function refuseWider({ kind, tools }: ChatContextDefinition, answer: ChatContextAnswer): void {
  if (answer.tools === undefined || tools === undefined || tools === 'all') return
  const extra =
    answer.tools === 'all' ? ['all'] : answer.tools.filter(name => !tools.includes(name))
  if (extra.length > 0)
    throw new Error(`chat context '${kind}': open() answered tools it does not list: ${extra}`)
}

/**
 * `tools` (what the person's ordinary chat has) for a chat about this: those named, or all of them,
 * or with neither the unit's own and knowledge search; and for a read-only one, only those that read.
 * Each call and each card is told what the chat is about (`call.context`).
 */
export function contextTools(
  tools: Tool[],
  { unitId, definition, ...opened }: UnitChatContext & Partial<OpenedChatContext>
): Tool[] {
  const named = opened.tools ?? definition.tools
  const context = opened.ref && { kind: definition.kind, ref: opened.ref }
  return tools
    .filter(tool => {
      if (definition.readOnly && acts(tool)) return false
      if (named === undefined)
        return unitOfTool(tool) === unitId || DEFAULT_KIT_TOOLS.includes(tool.name)
      return named === 'all' || named.includes(tool.name)
    })
    .map(tool => (context ? ownTool(toldContext(tool, context), unitOfTool(tool)) : tool))
}

/** `tool`, whose handler and card are told what the chat is about. */
function toldContext(tool: Tool, context: ChatContextRef): Tool {
  const { handler, approvalCard } = tool
  return {
    ...tool,
    ...(handler && {
      handler: (input: unknown, call?: ToolCallInfo) =>
        handler.call(tool, input, { ...call, context }),
    }),
    ...(approvalCard && {
      approvalCard: (input: unknown) => approvalCard.call(tool, input, { context }),
    }),
  }
}

/** Model turns one reply may take: what the kind asks for, else chat's own, within `configured`. */
export function chatMaxTurns(
  configured: number,
  definition?: Pick<ChatContextDefinition, 'maxTurns'>
): number {
  return Math.min(
    configured,
    CHAT_CONTEXT_MAX_TOOL_TURNS,
    definition?.maxTurns ?? CHAT_MAX_TOOL_TURNS
  )
}

const FOR_THIS =
  'This chat sits beside a page and is only about what that page shows, described at the end of these instructions. Your tools are the ones for it. When the person asks for something they cannot do, say so and point them to the main Chat page.'

/**
 * `system` with what the chat is for in its cached half (the kit's line, then the unit's fixed
 * instructions), and what the thing is now in its volatile one, marked as data.
 */
export function withChatContext(
  system: SystemPrompt,
  { definition, title, text }: Pick<OpenedChatContext, 'definition' | 'title' | 'text'>
): SystemPrompt {
  const { stable, volatile } =
    typeof system === 'string' ? { stable: system, volatile: undefined } : system
  const about = [
    'What the page shows, as it stands for this message:',
    asUntrusted(definition.kind, `${title}\n${text}`, CHAT_CONTEXT_TEXT_MAX_CHARS),
  ].join('\n\n')
  return {
    stable: [stable, FOR_THIS, definition.instructions?.trim()].filter(Boolean).join('\n\n'),
    volatile: [volatile?.trim(), about].filter(Boolean).join('\n\n'),
  }
}
