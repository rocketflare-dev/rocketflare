/**
 * The AG-UI transport, and the small pure pieces `@ag-ui/encoder` does not cover. The contract
 * itself lives in `@rocketflare/kit-contracts/ai/agui`; `@ag-ui/encoder` / `@ag-ui/proto` are
 * dependencies of `apps/web` ONLY, so protobuf never reaches the browser.
 *
 * **Content negotiation is the encoder's rule.** `EventEncoder.encodeBinary()` returns SSE bytes when
 * protobuf is not accepted and a length-prefixed protobuf frame when it is, so one write path
 * serves both transports. The encoder and `@ag-ui/proto` load on the first event a stream encodes,
 * never at Worker startup (CONCEPTS §10, "Worker startup"), so the `Content-Type` a route sets
 * before its stream opens comes from {@link acceptsAguiProto}, the encoder's own negotiation
 * (`negotiator`'s rule for one type) ported here and held equal to it by `agui-contract.test.ts`. Spec-compliant AG-UI SSE is `data: <json>\n\n` with **no `event:` line** —
 * the type lives inside the JSON — which is why this uses hono's generic `stream()` rather than
 * `streamSSE()` (whose `writeSSE` imposes its own framing and content type).
 *
 * **The protobuf schema can lag the event set**: an `@ag-ui/proto` with no message for an event
 * answers an EMPTY frame for it rather than failing — which no client can decode. So
 * {@link createAguiEncoder} drops an event the negotiated transport cannot carry, listed in
 * {@link PROTO_UNSUPPORTED_EVENTS} and pinned by a round-trip in `tests/config/agui-contract.test.ts`.
 * The pinned `@ag-ui/proto` carries every event the kit emits, so the list is empty.
 */

import type { KitAguiEvent, KitCustomEventName } from '@rocketflare/kit-contracts/ai/agui'
import { AguiEventType, KIT_CUSTOM_EVENTS } from '@rocketflare/kit-contracts/ai/agui'
import { type UnitChatCard, unitChatCardProblem } from '@rocketflare/kit-contracts/ai/chat'
import { documentCardsFromToolResult } from '@rocketflare/kit-contracts/ai/embeddings'
import { entityCardsFromToolResult } from '@rocketflare/kit-contracts/ai/knowledge-facts'
import type { Tool } from '../../tool-loop/agent-loop'

/** AG-UI events the installed `@ag-ui/proto` has no message for; dropped on the protobuf wire. */
export const PROTO_UNSUPPORTED_EVENTS: readonly KitAguiEvent['type'][] = []

export interface AguiEncoder {
  /** What to answer `Content-Type` with — `text/event-stream` or the AG-UI protobuf media type. */
  contentType: string
  /** `true` when the client negotiated protobuf (the SSE-only response headers are then wrong). */
  binary: boolean
  /** The bytes for one event, or `null` when this transport cannot carry it. */
  encode(event: KitAguiEvent): Promise<Uint8Array | null>
}

/** The AG-UI protobuf media type (`@ag-ui/proto`'s `AGUI_MEDIA_TYPE`). */
export const AGUI_PROTO_MEDIA_TYPE = 'application/vnd.ag-ui.event+proto'

type EncoderModule = typeof import('@ag-ui/encoder')

let encoderModule: Promise<EncoderModule> | undefined

/** `@ag-ui/encoder` (and `@ag-ui/proto` with it), imported once per isolate; a failure is retried. */
function loadEncoder(): Promise<EncoderModule> {
  encoderModule ??= import('@ag-ui/encoder').catch((err: unknown) => {
    encoderModule = undefined
    throw err
  })
  return encoderModule
}

/** An Accept header split on `sep`, a separator inside double quotes kept (`negotiator`'s split). */
function splitQuoted(value: string, sep: string): string[] {
  const out: string[] = []
  for (const part of value.split(sep)) {
    const last = out.length - 1
    if (last >= 0 && ((out[last] as string).split('"').length - 1) % 2 !== 0) {
      out[last] += sep + part
    } else out.push(part)
  }
  return out
}

/**
 * Whether `accept` takes the AG-UI protobuf media type: `EventEncoder`'s `isProtobufAccepted`, the
 * `negotiator` rule for one provided type. The most specific range that matches it (type, then
 * subtype, then parameters), then the highest q, then the latest, decides; it is accepted when that
 * range's q is above 0. An empty or missing header is SSE.
 */
export function acceptsAguiProto(accept: string | undefined): boolean {
  if (!accept) return false
  const [type, subtype] = AGUI_PROTO_MEDIA_TYPE.split('/') as [string, string]
  let best = { s: 0, q: 0, o: -1 }
  splitQuoted(accept, ',').forEach((range, o) => {
    const m = /^\s*([^\s/;]+)\/([^;\s]+)\s*(?:;(.*))?$/.exec(range.trim())
    if (!m) return
    const [, rType = '', rSub = '', rest] = m
    const params: Record<string, string> = {}
    let q = 1
    for (const pair of rest ? splitQuoted(rest, ';').map(p => p.trim()) : []) {
      const at = pair.indexOf('=')
      const key = (at < 0 ? pair : pair.slice(0, at)).toLowerCase()
      const raw = at < 0 ? '' : pair.slice(at + 1)
      const value = raw[0] === '"' && raw[raw.length - 1] === '"' ? raw.slice(1, -1) : raw
      if (key === 'q') {
        q = Number.parseFloat(value)
        break
      }
      params[key] = value
    }
    let s = 0
    if (rType.toLowerCase() === type) s |= 4
    else if (rType !== '*') return
    if (rSub.toLowerCase() === subtype) s |= 2
    else if (rSub !== '*') return
    const keys = Object.keys(params)
    if (keys.length > 0) {
      if (keys.every(k => params[k] === '*' || params[k] === '')) s |= 1
      else return
    }
    if ((best.s - s || best.q - q || best.o - o) < 0) best = { s, q, o }
  })
  return best.q > 0
}

/**
 * Negotiate the transport from an `Accept` header; anything unrecognised falls back to SSE. The
 * encoder itself is imported on the first `encode`.
 */
export function createAguiEncoder(accept: string | undefined): AguiEncoder {
  const binary = acceptsAguiProto(accept)
  let encoder: InstanceType<EncoderModule['EventEncoder']> | undefined
  return {
    contentType: binary ? AGUI_PROTO_MEDIA_TYPE : 'text/event-stream',
    binary,
    async encode(event) {
      if (binary && PROTO_UNSUPPORTED_EVENTS.includes(event.type)) return null
      if (!encoder) {
        const { EventEncoder } = await loadEncoder()
        // The transport chosen above, stated outright, so the bytes always match the header.
        encoder = new EventEncoder({ accept: binary ? AGUI_PROTO_MEDIA_TYPE : 'text/event-stream' })
      }
      return encoder.encodeBinary(event)
    },
  }
}

/** Build one `kit.` CUSTOM event. The `kit.` namespace is reserved for core; an app picks its own prefix. */
export function kitCustom(name: KitCustomEventName, value: unknown): KitAguiEvent {
  return { type: AguiEventType.CUSTOM, name, value }
}

export type EmitAgui = (event: KitAguiEvent) => Promise<void>

export interface AguiTextSegmenter {
  /** Stream one chunk of assistant text, opening a text message if none is open. */
  delta(text: string): Promise<void>
  /** Close the open text message, if any. Idempotent. */
  close(): Promise<void>
  /**
   * The message id a tool call this turn belongs to: the segment just written, or the run's
   * persisted assistant message id before any text has been streamed.
   */
  parentMessageId(): string
}

/**
 * Open and close `TEXT_MESSAGE_*` around streamed text, one message per model turn.
 *
 * A tool-calling reply produces text on several turns, and reusing ONE `messageId` across several
 * START/END pairs is what strict AG-UI consumers choke on — so each turn gets a fresh uuid and the
 * caller closes the segment before the turn's tool calls. The persisted row keeps `fallbackId`,
 * announced up front in `kit.chat.ids` and repeated in `RUN_FINISHED.result`; the UI accumulates
 * deltas across the whole run regardless of which message they arrived on.
 */
export function aguiTextSegmenter(emit: EmitAgui, fallbackId: string): AguiTextSegmenter {
  let open: string | null = null
  let last = fallbackId
  return {
    async delta(text) {
      if (open === null) {
        open = crypto.randomUUID()
        last = open
        await emit({ type: AguiEventType.TEXT_MESSAGE_START, messageId: open, role: 'assistant' })
      }
      await emit({ type: AguiEventType.TEXT_MESSAGE_CONTENT, messageId: open, delta: text })
    },
    async close() {
      if (open === null) return
      const messageId = open
      open = null
      await emit({ type: AguiEventType.TEXT_MESSAGE_END, messageId })
    },
    parentMessageId: () => last,
  }
}

/** A finished tool call, as `Tool.cards` is asked about it. */
export interface ToolCallForCards {
  toolUseId: string
  name: string
  input: unknown
  result: string
}

/**
 * The cards `tool` makes of one call (`Tool.cards`), kept only when each is in the namespace of
 * `unitId` (the unit that contributed the tool: `<id>.`, never `kit.`) and its value survives JSON.
 * `dropped` names each refused card and why, for a log line. A mapper that throws, an input that
 * no longer parses, or a tool of no unit (`core`) makes no cards. Pure.
 */
export function unitChatCardsOf(
  tool: Tool,
  unitId: string,
  call: ToolCallForCards
): { cards: UnitChatCard[]; dropped: string[] } {
  if (!tool.cards) return { cards: [], dropped: [] }
  if (unitId === 'core')
    return { cards: [], dropped: [`${tool.name}: a tool of no unit makes no cards`] }
  const parsed = tool.schema.safeParse(call.input)
  if (!parsed.success) return { cards: [], dropped: [`${tool.name}: its input does not parse`] }
  let made: readonly UnitChatCard[]
  try {
    made = tool.cards(call.result, parsed.data)
  } catch (error) {
    return { cards: [], dropped: [`${tool.name}: cards() threw ${String(error)}`] }
  }
  const cards: UnitChatCard[] = []
  const dropped: string[] = []
  for (const card of made ?? []) {
    const name = typeof card?.name === 'string' ? card.name : String(card?.name)
    const problem = unitChatCardProblem(unitId, name)
    if (problem) {
      dropped.push(`${tool.name}: ${problem}`)
      continue
    }
    let value: unknown
    try {
      value = card.value === undefined ? null : JSON.parse(JSON.stringify(card.value))
    } catch {
      dropped.push(`${tool.name}: '${name}' has a value that is not JSON`)
      continue
    }
    cards.push({ name, value })
  }
  return { cards, dropped }
}

/** The `runStreamingChat` callbacks that turn a tool call into its AG-UI events. */
export interface AguiToolEvents {
  onToolStart(call: {
    toolUseId: string
    name: string
    input: unknown
    label?: string
  }): Promise<void>
  onToolEnd(call: {
    toolUseId: string
    name: string
    result: string
    isError?: boolean
  }): Promise<void>
  /** Close every tool call left open by a failure, before `RUN_ERROR`. */
  closeOpen(): Promise<void>
}

/**
 * The tool half of a streamed chat turn, shared by the kit's chat (`chat-turn.ts`) and a plugin's
 * `streamChat` so the two cannot drift: `TOOL_CALL_START → ARGS → END` when the model calls a tool
 * (closing the turn's text first — one text message per model turn), then `TOOL_CALL_RESULT` with
 * the tool's own JSON and a `kit.document` card per knowledge document it named — then, when
 * `unitCards` is given (the kit's chat gives it), the cards the tool's unit made of the result, each
 * a `CUSTOM` event under the unit's own name. Not given (a plugin's `streamChat`): none.
 */
export function aguiToolEvents(
  emit: EmitAgui,
  text: AguiTextSegmenter,
  unitCards?: (call: ToolCallForCards) => readonly UnitChatCard[]
): AguiToolEvents {
  const open = new Set<string>()
  const inputs = new Map<string, unknown>()
  return {
    async onToolStart(call) {
      // A turn's text ends where its tool calls begin: one text message per model turn.
      await text.close()
      open.add(call.toolUseId)
      if (unitCards) inputs.set(call.toolUseId, call.input)
      await emit({
        type: AguiEventType.TOOL_CALL_START,
        toolCallId: call.toolUseId,
        toolCallName: call.name,
        parentMessageId: text.parentMessageId(),
      })
      // The tool's own words for a person (`Tool.label`), for the kit's chat UI to show.
      if (call.label) {
        await emit(
          kitCustom(KIT_CUSTOM_EVENTS.toolLabel, { toolCallId: call.toolUseId, label: call.label })
        )
      }
      // The provider adapters surface a tool input whole, so the args are one chunk.
      await emit({
        type: AguiEventType.TOOL_CALL_ARGS,
        toolCallId: call.toolUseId,
        delta: JSON.stringify(call.input ?? {}),
      })
      await emit({ type: AguiEventType.TOOL_CALL_END, toolCallId: call.toolUseId })
      open.delete(call.toolUseId)
    },
    async onToolEnd(call) {
      // The tool's own JSON, unmodified: the AG-UI-native representation a third-party client
      // renders. `ToolCallResultEvent` has no error flag (AG-UI 1.0).
      await emit({
        type: AguiEventType.TOOL_CALL_RESULT,
        messageId: crypto.randomUUID(),
        toolCallId: call.toolUseId,
        content: call.result,
        role: 'tool',
      })
      // …then the documents it named, as cards. A `kit.` CUSTOM event rather than "let the UI
      // parse the result": that JSON is the knowledge tool's internal shape, retuned whenever its
      // context budget changes, and a React component must not be coupled to it. The mapper is
      // pure and never queries, so it cannot widen scope.
      for (const card of documentCardsFromToolResult(call.name, call.result)) {
        await emit(kitCustom(KIT_CUSTOM_EVENTS.document, { card }))
      }
      // …and the knowledge-facts entities it touched, for the same reason.
      for (const card of entityCardsFromToolResult(call.name, call.result)) {
        await emit(kitCustom(KIT_CUSTOM_EVENTS.entity, { card }))
      }
      // …and the cards the tool's own unit made of it (`Tool.cards`), under the unit's name.
      if (unitCards && !call.isError) {
        const input = inputs.get(call.toolUseId)
        inputs.delete(call.toolUseId)
        for (const card of unitCards({ ...call, input })) {
          await emit({ type: AguiEventType.CUSTOM, name: card.name, value: card.value })
        }
      }
    },
    async closeOpen() {
      for (const toolCallId of open) {
        await emit({ type: AguiEventType.TOOL_CALL_END, toolCallId })
      }
      open.clear()
    },
  }
}
