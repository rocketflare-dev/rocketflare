/**
 * The chat target: one case → one real chat turn, IN-PROCESS, through the same route the UI
 * calls (`POST /api/chat/conversations/:id/messages` → `prepareChatTurn` → `streamChatTurn`). Driving
 * the route rather than calling `streamChatTurn` directly is deliberate: `prepareChatTurn` is where
 * the prompt, the history window and the knowledge tools are decided, and an eval that skipped it
 * would be grading a chat nobody ships.
 *
 * The case's `messages` are seeded as the thread's earlier turns, its `context` documents ingested
 * into a tenant of its own, and the whole turn runs inside `withEvalScope`, so its trace carries
 * `rocketflare.eval=true`. The AG-UI stream comes back as a transcript: the answer, the tool calls,
 * what retrieval returned, usage from the `ai_usage` ledger.
 */

import { getPrompt } from '@rocketflare/kit-ai/prompts/internal/registry'
import { conversationSchema } from '@rocketflare/kit-contracts/ai/chat'
import type { EvalCase, EvalContextDoc } from '@rocketflare/kit-contracts/ai/evals'
import { withEvalScope } from '@rocketflare/kit-core/observability/internal/context'
import { aguiFrames } from '@rocketflare/kit-testkit/fixtures/ai'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { createHarness, type Harness, type JsonValue } from 'vitest-evals'
import type { Corpus } from './corpus'
import { type CaseWorld, caseWorld, corpusWorld, seedHistory } from './fixtures'
import { promptHash, spendSince, tenantSpend } from './spend'
import { type TranscriptToolCall, transcriptFromAgui } from './transcript'

export interface ChatHarnessOptions {
  /**
   * Run every case in this corpus's shared tenant (`corpusWorld`) instead of a tenant of its own:
   * the documents are the corpus, a case's own `context` is not ingested, and its spend is the
   * delta the turn added to that tenant's ledger.
   */
  corpus?: Corpus
  /**
   * Runs (once per case, before the turn) — memoise inside it. The conflicts suite extracts the
   * corpus's facts here, so chat answers with them.
   */
  prepare?: () => Promise<void>
  /**
   * Seed the case's tenant before the turn (records, flags, a plan): runs once per case, after the
   * tenant exists. What it answers is handed to `inspect`.
   */
  seed?: (world: CaseWorld, evalCase: EvalCase) => Promise<unknown>
  /**
   * Read the tenant back AFTER the turn, into `artifacts.inspected` — row counts that prove nothing
   * was written, say. Gets what `seed` answered.
   */
  inspect?: (world: CaseWorld, seeded: unknown) => Promise<JsonValue>
  /**
   * Tools whose RESULTS are the evidence an answer must stand on, by name prefix (`crm_`). Their
   * results join `artifacts.retrieved`, so the rubric and faithfulness judges grade the answer
   * against what the model was shown, and are kept whole in `artifacts.evidence`.
   */
  evidence?: string
}

/** A tool result as a judge reads it in `retrieved`; `evidence` keeps the whole. */
const EVIDENCE_DOC_CHARS = 12_000

/** The calls of tools named `prefix…` that answered, as `retrieved` documents and whole results. */
export function evidenceOf(
  toolCalls: readonly TranscriptToolCall[],
  prefix: string
): { docs: EvalContextDoc[]; results: string[] } {
  const calls = toolCalls.filter(
    call => call.name.startsWith(prefix) && call.result && !call.isError
  )
  return {
    docs: calls.map(call => ({
      title: `${call.name} ${JSON.stringify(call.arguments)}`.slice(0, 200),
      text: (call.result ?? '').slice(0, EVIDENCE_DOC_CHARS),
    })),
    results: calls.map(call => call.result ?? ''),
  }
}

export function chatHarness(options: ChatHarnessOptions = {}): Harness<EvalCase, string> {
  return createHarness<EvalCase, string>({
    name: options.corpus ? `rocketflare-chat · ${options.corpus.name}` : 'rocketflare-chat',
    run: async ({ input: evalCase }) => {
      if (typeof evalCase.input !== 'string') {
        throw new Error(`case ${evalCase.id}: a chat case's input is the user's message (a string)`)
      }
      const question = evalCase.input
      await options.prepare?.()
      const world = options.corpus
        ? await corpusWorld(options.corpus, ['chat'])
        : await caseWorld(evalCase, ['chat'])
      const seeded = options.seed ? await options.seed(world, evalCase) : undefined
      const before = options.corpus ? await tenantSpend(world.db, world.tenantId) : null
      const started = Date.now()
      const { events, conversationId } = await withEvalScope(async () => {
        const created = await request(
          '/api/chat/conversations',
          { method: 'POST', headers: world.cookie },
          { env: world.env }
        )
        if (created.status !== 201) {
          throw new Error(
            `chat: creating the conversation answered ${created.status}: ${await created.text()}`
          )
        }
        const conversation = conversationSchema.parse(await created.json())
        await seedHistory(world, conversation.id, evalCase.messages)
        const res = await request(
          `/api/chat/conversations/${conversation.id}/messages`,
          { method: 'POST', headers: world.cookie },
          { env: world.env, json: { content: question } }
        )
        if (!res.ok) throw new Error(`chat: the turn answered ${res.status}: ${await res.text()}`)
        // Read INSIDE the scope: the stream body is still running, and its spans must carry the flag.
        return { events: await aguiFrames(res), conversationId: conversation.id }
      })
      const totalMs = Date.now() - started
      const transcript = transcriptFromAgui(events, question)
      if (transcript.error) throw new Error(`chat turn failed: ${transcript.error}`)

      // The TEMPLATE (override or default), not the interpolated text: every case has its own
      // tenant name, and "which prompt ran" must hash the same across cases.
      const prompt = (await getPrompt(world.db, testHost.units, world.tenantId, 'chat'))
        .effectiveText
      const evidence = options.evidence ? evidenceOf(transcript.toolCalls, options.evidence) : null
      return {
        output: transcript.output,
        events: transcript.events,
        usage: {
          provider: transcript.provider,
          model: transcript.model,
          toolCalls: transcript.toolCalls.length,
          ...spendSince(before, await tenantSpend(world.db, world.tenantId)),
        },
        timings: { totalMs },
        artifacts: {
          retrieved: evidence ? [...transcript.retrieved, ...evidence.docs] : transcript.retrieved,
          ...(evidence && { evidence: evidence.results }),
          ...(options.inspect && { inspected: await options.inspect(world, seeded) }),
          promptKey: 'chat',
          promptHash: promptHash(prompt),
          conversationId,
        },
      }
    },
  })
}
