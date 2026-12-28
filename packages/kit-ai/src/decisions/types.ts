/**
 * The decisions seam: one interface every engine answers — TypeSafe's Jev (`typesafe.ts`),
 * Cloudflare's Clef (`clef.ts`) and the chat-model fallback (`llm.ts`). `ctx.decide` codes against
 * this and never against a vendor, exactly as the tool loop codes against `ChatClient`.
 */
import type { TokenUsage } from '@rocketflare/kit-contracts/ai/chat'
import type { AiProvider, ModelCallOptions } from '@rocketflare/kit-contracts/ai/config'
import type {
  DecisionAnswers,
  DecisionMethod,
  DecisionRequest,
} from '@rocketflare/kit-contracts/ai/internal/decisions'

export interface DecisionResult {
  /** One answer per question id in the request — engines throw rather than return a partial set. */
  answers: DecisionAnswers
  usage: TokenUsage
  /** The model that answered, as the engine reports it (`jev-1.13.0` for `jev-latest`). */
  model: string
}

export interface DecisionClient {
  readonly provider: AiProvider
  readonly method: DecisionMethod
  /**
   * `ModelCallOptions` reach the chat fallback's every request; a decision model takes no temperature
   * and no privacy flag, so it ignores them (the resolver has already applied `requireConfigured`).
   */
  ask(
    request: DecisionRequest,
    opts: { model: string; signal?: AbortSignal } & ModelCallOptions
  ): Promise<DecisionResult>
}
