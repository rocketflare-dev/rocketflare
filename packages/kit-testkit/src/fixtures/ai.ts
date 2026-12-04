/**
 * AI test doubles: `FakeChatClient` implements `ChatClient` from a script of turns — text,
 * tool calls, usage — records every call, and streams text in word-sized deltas so SSE assertions
 * see more than one frame. `aguiFrames()` parses an AG-UI stream body back into typed events, and
 * `aguiTypes` / `customEvents` let a test assert the SEQUENCE rather than a dozen literals.
 */

import { AiError } from '@rocketflare/kit-ai/models/internal/errors'
import {
  overrideResolveChatForTests,
  overrideResolveDecisionsForTests,
} from '@rocketflare/kit-ai/models/internal/resolve'
import type {
  ChatClient,
  ChatDelta,
  ChatParams,
  ChatResult,
  ContentBlock,
  StopReason,
} from '@rocketflare/kit-ai/models/types'
import { ToolLoopAdmission } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import {
  type KitAguiEvent,
  type KitCustomEventName,
  kitAguiEventSchema,
} from '@rocketflare/kit-contracts/ai/agui'
import type { TokenUsage } from '@rocketflare/kit-contracts/ai/chat'
import type { AiProvider } from '@rocketflare/kit-contracts/ai/config'
import type {
  DecisionAnswers,
  DecisionRequest,
} from '@rocketflare/kit-contracts/ai/internal/decisions'
import type { KitDatabase } from '@rocketflare/kit-core/db/client'
import { databaseSpanStore } from '@rocketflare/kit-core/observability/internal/span-store'
import { tracerFor, withAgentTrace } from '@rocketflare/kit-core/observability/internal/tracing'
import type { TestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { testHost } from './entry-points'

/**
 * For a test of the tool loop ITSELF, run outside an agent: an admission that judges nothing and
 * wraps nothing. An agent's loop under test passes `ctx.admission`, which judges.
 */
export const ADMIT_ALL = new ToolLoopAdmission({ admit: () => {} })

export interface FakeTurn {
  text?: string
  toolUses?: Array<{ id?: string; name: string; input: unknown }>
  usage?: TokenUsage
  stopReason?: StopReason
  model?: string
  /** Throw this instead of answering. */
  error?: Error
}

export type FakeScript = FakeTurn[] | ((params: ChatParams, index: number) => FakeTurn)

export class FakeChatClient implements ChatClient {
  readonly calls: ChatParams[] = []
  constructor(
    private readonly script: FakeScript,
    readonly provider: AiProvider = 'anthropic'
  ) {}

  private next(params: ChatParams): ChatResult {
    const index = this.calls.length
    this.calls.push(params)
    const turn =
      typeof this.script === 'function'
        ? this.script(params, index)
        : (this.script[index] ?? this.script[this.script.length - 1] ?? {})
    if (turn.error) throw turn.error
    const content: ContentBlock[] = []
    if (turn.text) content.push({ type: 'text', text: turn.text })
    for (const [i, t] of (turn.toolUses ?? []).entries()) {
      content.push({
        type: 'tool_use',
        id: t.id ?? `toolu_${index}_${i}`,
        name: t.name,
        input: t.input,
      })
    }
    return {
      content,
      stopReason: turn.stopReason ?? (turn.toolUses?.length ? 'tool_use' : 'end_turn'),
      usage: turn.usage ?? { inputTokens: 10, outputTokens: 5 },
      model: turn.model ?? params.model,
    }
  }

  async complete(params: ChatParams): Promise<ChatResult> {
    return this.next(params)
  }

  async *stream(params: ChatParams): AsyncIterable<ChatDelta> {
    const result = this.next(params)
    for (const block of result.content) {
      if (block.type === 'text') {
        for (const piece of block.text.match(/\S+\s*/g) ?? []) yield { type: 'text', text: piece }
      } else if (block.type === 'tool_use') {
        yield block
      }
    }
    yield { type: 'usage', usage: result.usage }
    yield { type: 'end', result }
  }
}

/**
 * Parse an AG-UI SSE body into the typed events it carried. Spec AG-UI frames are `data:` only —
 * a test that finds an `event:` line here should fail, so `sseEventFields` exists to assert it.
 */
export async function aguiFrames(res: Response): Promise<KitAguiEvent[]> {
  return splitSseFrames(await res.text())
    .map(frame => frame.data)
    .filter(Boolean)
    .map(data => kitAguiEventSchema.parse(JSON.parse(data)))
}

/**
 * Every frame of an SSE body, split into its `event:` (if any), its `id:` (if any) and the joined
 * `data:` lines. A frame with no `data:` — a `: ping` comment — keeps its raw text, so a test can
 * assert that a binary transport wrote no comment frames at all.
 */
export function splitSseFrames(
  text: string
): { event: string | null; id: string | null; data: string; raw: string }[] {
  return text
    .split('\n\n')
    .filter(raw => raw.trim())
    .map(raw => {
      const lines = raw.split('\n')
      return {
        raw,
        id:
          lines
            .find(l => l.startsWith('id:'))
            ?.slice(3)
            .trim() ?? null,
        event:
          lines
            .find(l => l.startsWith('event:'))
            ?.slice(6)
            .trim() ?? null,
        data: lines
          .filter(l => l.startsWith('data:'))
          .map(l => l.slice(5).trim())
          .join('\n'),
      }
    })
}

/** The event types of a run, in order — what a sequence assertion actually cares about. */
export function aguiTypes(events: KitAguiEvent[]): string[] {
  return events.map(e => e.type)
}

/** The kit CUSTOM events of a run, `name` → `value`, in order. */
export function customEvents(events: KitAguiEvent[]): { name: string; value: unknown }[] {
  return events.flatMap(e => (e.type === 'CUSTOM' ? [{ name: e.name, value: e.value }] : []))
}

/** The value of the LAST kit CUSTOM event with this name, or undefined. */
export function customEvent(events: KitAguiEvent[], name: KitCustomEventName): unknown {
  return customEvents(events)
    .filter(e => e.name === name)
    .at(-1)?.value
}

/** Build a `Response` whose body is `chunks` joined as an SSE stream — for fetch-injected clients. */
export function sseResponse(chunks: string[], init: ResponseInit = {}): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const enc = new TextEncoder()
      for (const chunk of chunks) controller.enqueue(enc.encode(chunk))
      controller.close()
    },
  })
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
    ...init,
  })
}

export type {
  DecisionAnswers,
  DecisionRequest,
} from '@rocketflare/kit-contracts/ai/internal/decisions'
/**
 * `scriptPlatformChat(env, turns)` scripts the PLATFORM chat model (the Workers AI fake), so a
 * request resolves a real chat client through the real seam. It lives with the binding fakes it
 * scripts (`packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`); the test kit re-exports it under the same name.
 */
export {
  type PlatformChatCall,
  type PlatformChatTurn,
  scriptPlatformChat,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
/**
 * A model call's failure, as a provider's fault is classified (`unavailable` is retried, `auth`
 * is not): what a scripted turn's `error` throws to stand in for a provider falling over.
 */
export { AiError }

/**
 * Every chat model the code under test resolves (`resolveChat`: chat, agents, the decisions
 * fallback's callers) is `client()` — a tenant's own key, model `fake-model`, read at each call, so
 * a test swaps the client between steps. A null client fails the way a missing key does (an
 * `auth` `AiError`). Holds for the rest of the file; the test kit's api setup resets it after.
 * For a model reached through the platform binding instead, `scriptPlatformChat`.
 */
export function scriptChatClient(client: () => ChatClient | null): void {
  overrideResolveChatForTests(async () => {
    const current = client()
    if (!current) throw new AiError('auth', 'anthropic_compatible', 'no client scripted')
    return {
      client: current,
      provider: 'anthropic_compatible',
      model: 'fake-model',
      source: 'tenant',
      billedToPlatform: false,
      maxOutputTokens: 2048,
    }
  })
}

/**
 * Every typed decision the code under test asks (`ctx.decide`, the decisions engine) is answered
 * by `decide`, as the platform's decisions model (`jev-1.13.0`, 40 tokens in and 4 out per ask).
 * Throw from `decide` to fail an ask. Holds for the rest of the file; reset after, as above.
 */
export function scriptDecisions(decide: (request: DecisionRequest) => DecisionAnswers): void {
  overrideResolveDecisionsForTests(async () => ({
    client: {
      provider: 'typesafe',
      method: 'typesafe',
      ask: async (request: DecisionRequest) => ({
        answers: decide(request),
        usage: { inputTokens: 40, outputTokens: 4 },
        model: 'jev-1.13.0',
      }),
    },
    provider: 'typesafe',
    model: 'jev-latest',
    method: 'typesafe',
    source: 'platform',
  }))
}

/**
 * A finished chat trace for one person in one organisation, stored as a request's is (its spans
 * in `ai_spans`): what the traces pages and the CLI's `traces` command read. Returns its trace id.
 */
export async function seedChatTrace(
  db: KitDatabase,
  env: TestEnv,
  trace: { tenantId: string; userId?: string; input?: string }
): Promise<string> {
  const tracer = tracerFor(testHost.config(env), { store: databaseSpanStore(db) })
  let traceId = ''
  await withAgentTrace(
    'chat',
    { tracer, tenantId: trace.tenantId, userId: trace.userId, input: trace.input ?? 'hi' },
    async t => {
      traceId = t.traceId
    }
  )
  await tracer.flush()
  return traceId
}
