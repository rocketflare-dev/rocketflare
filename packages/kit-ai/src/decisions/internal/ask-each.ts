/** One decision asked as several requests, a few at a time, answered as one: answers and usage together. */
import type { DecisionRequest } from '@rocketflare/kit-contracts/ai/internal/decisions'
import { mapLimited } from '../../models/map-limited'
import type { DecisionResult } from '../types'

const ASK_CONCURRENCY = 6

export async function askEach(
  requests: readonly DecisionRequest[],
  ask: (request: DecisionRequest) => Promise<DecisionResult>
): Promise<DecisionResult> {
  const results = await mapLimited(requests, ASK_CONCURRENCY, ask)
  return {
    answers: Object.assign({}, ...results.map(r => r.answers)),
    usage: {
      inputTokens: results.reduce((sum, r) => sum + r.usage.inputTokens, 0),
      outputTokens: results.reduce((sum, r) => sum + r.usage.outputTokens, 0),
    },
    model: results[0]?.model ?? '',
  }
}
