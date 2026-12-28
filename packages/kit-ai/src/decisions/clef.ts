/**
 * Cloudflare's Clef on Workers AI behind the `DecisionClient` seam: the decision engine that needs no
 * key. It takes Jev's request format (`./system-one.ts`), so this adapter owns only the transport:
 *
 * - **At most 64 questions a call** (`CLEF_MAX_QUESTIONS`). A larger request is split over the same
 *   state, and the state is billed once per call.
 * - **A state past the context window is silently cut by the model**, so a request that may not fit is
 *   refused here (`invalid_request`): an answer about half a document reads like any other.
 * - `ai.run` takes no signal, so each call is raced against a deadline.
 */
import type { DecisionRequest } from '@rocketflare/kit-contracts/ai/internal/decisions'
import type { ModelRuntime } from '@rocketflare/kit-core/platform/types'
import { withDeadline } from '../models/internal/client'
import { AiError, isRetryableAiError, normalizeAiError } from '../models/internal/errors'
import { estimateTokens } from '../spend/tokens'
import { askEach } from './internal/ask-each'
import { parseSystemOne, type SystemOneEngine } from './system-one'
import type { DecisionClient, DecisionResult } from './types'

export const CLEF_MAX_QUESTIONS = 64
/** The context window, 65,536 tokens, less room for an estimate that reads low. */
export const CLEF_MAX_INPUT_TOKENS = 50_000
export const CLEF_TIMEOUT_MS = 30_000
/** The wait before the one retry of a busy or unreachable model. */
export const CLEF_RETRY_DELAY_MS = 500

const ENGINE: SystemOneEngine = { provider: 'workers_ai', name: 'Clef' }

export interface ClefClientOptions {
  ai: ModelRuntime
  timeoutMs?: number
  /** Injected for tests so a retry does not cost real time. */
  sleep?: (ms: number) => Promise<void>
}

export function createClefClient(options: ClefClientOptions): DecisionClient {
  const sleep = options.sleep ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)))
  const timeoutMs = options.timeoutMs ?? CLEF_TIMEOUT_MS

  async function run(request: DecisionRequest, model: string, signal?: AbortSignal) {
    // The body's `model` is the id's last part: `@cf/cloudflare/clef-2` is asked for as `clef-2`.
    const inputs = {
      model: model.slice(model.lastIndexOf('/') + 1),
      state: request.state,
      questions: request.questions,
    }
    for (let attempt = 0; ; attempt++) {
      try {
        const body = await withDeadline(options.ai.run(model, inputs), timeoutMs, signal)
        return parseSystemOne(ENGINE, request, body, model)
      } catch (err) {
        const failure = normalizeAiError(err, 'workers_ai')
        if (attempt > 0 || signal?.aborted || !isRetryableAiError(failure)) throw failure
        await sleep(CLEF_RETRY_DELAY_MS)
      }
    }
  }

  return {
    provider: 'workers_ai',
    method: 'clef',
    async ask(request, { model, signal }): Promise<DecisionResult> {
      const parts = splitQuestions(request)
      for (const part of parts) {
        if (estimateTokens(JSON.stringify(part)) > CLEF_MAX_INPUT_TOKENS) {
          throw new AiError('invalid_request', 'workers_ai', 'The decision is too long for Clef')
        }
      }
      // Clef answers its short name; the full id is what the price table and a record know it by.
      return { ...(await askEach(parts, part => run(part, model, signal))), model }
    },
  }
}

function splitQuestions(request: DecisionRequest): DecisionRequest[] {
  const questions = Object.entries(request.questions)
  const parts: DecisionRequest[] = []
  for (let start = 0; start < questions.length; start += CLEF_MAX_QUESTIONS) {
    parts.push({
      state: request.state,
      questions: Object.fromEntries(questions.slice(start, start + CLEF_MAX_QUESTIONS)),
    })
  }
  return parts
}
