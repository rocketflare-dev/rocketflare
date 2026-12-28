/**
 * What the two System One engines share: TypeSafe's Jev (`./typesafe.ts`) and Cloudflare's Clef
 * (`./clef.ts`) take one request format and answer in one shape. Only transport and errors differ.
 *
 * A `noul` answer carries no confidence (by design: one probability says it all), so it is derived
 * here with TypeSafe's own `|2p − 1|`; every answer leaves this module complete.
 */
import type {
  DecisionAnswer,
  DecisionAnswers,
  DecisionRequest,
} from '@rocketflare/kit-contracts/ai/internal/decisions'
import {
  choiceConfidence,
  noulConfidence,
  scoreConfidence,
} from '@rocketflare/kit-contracts/ai/internal/decisions'
import { z } from 'zod'
import { AiError } from '../models/internal/errors'
import type { DecisionResult } from './types'

/** Who answered, for an error's text. */
export interface SystemOneEngine {
  provider: 'typesafe' | 'workers_ai'
  name: string
}

const probability = z.number().min(0).max(1)
const responseSchema = z.object({
  model: z.string().optional(),
  answers: z.record(
    z.string(),
    z
      .object({
        type: z.enum(['noul', 'choice', 'score']),
        noul: probability.optional(),
        choice: z.string().optional(),
        score: z.number().optional(),
        probabilities: z.record(z.string(), z.number()).optional(),
        confidence: probability.optional(),
      })
      .passthrough()
  ),
  usage: z
    .object({
      input_tokens: z.number().int().optional(),
      output_tokens: z.number().int().optional(),
    })
    .partial()
    .optional(),
})

/** A response body as a complete result, or an `AiError`: never a partial set of answers. */
export function parseSystemOne(
  engine: SystemOneEngine,
  request: DecisionRequest,
  body: unknown,
  model: string,
  status?: number
): DecisionResult {
  const parsed = responseSchema.safeParse(body)
  if (!parsed.success) {
    throw new AiError(
      'unknown',
      engine.provider,
      `${engine.name} returned an unexpected response shape`,
      status
    )
  }
  return {
    answers: completeAnswers(engine, request, parsed.data.answers),
    usage: {
      inputTokens: parsed.data.usage?.input_tokens ?? 0,
      outputTokens: parsed.data.usage?.output_tokens ?? 0,
    },
    model: parsed.data.model ?? model,
  }
}

type RawAnswer = z.infer<typeof responseSchema>['answers'][string]

/** Every question answered, every answer with a confidence — or an `AiError`, never a partial set. */
function completeAnswers(
  engine: SystemOneEngine,
  request: DecisionRequest,
  raw: Record<string, RawAnswer>
): DecisionAnswers {
  const out: DecisionAnswers = {}
  for (const [id, question] of Object.entries(request.questions)) {
    const answer = raw[id]
    if (!answer || answer.type !== question.type) {
      throw new AiError(
        'unknown',
        engine.provider,
        `${engine.name} returned no ${question.type} answer for "${id}"`
      )
    }
    out[id] = withConfidence(answer)
  }
  return out
}

function withConfidence(answer: RawAnswer): DecisionAnswer {
  const probabilities = answer.probabilities
  const values = probabilities ? Object.values(probabilities) : []
  const confidence =
    answer.confidence ??
    (answer.type === 'noul'
      ? noulConfidence(answer.noul ?? 0.5)
      : answer.type === 'choice'
        ? choiceConfidence(values)
        : scoreConfidence(
            Object.entries(probabilities ?? {})
              .sort(([a], [b]) => Number(a) - Number(b))
              .map(([, p]) => p)
          ))
  return {
    type: answer.type,
    ...(answer.noul !== undefined && { noul: answer.noul }),
    ...(answer.choice !== undefined && { choice: answer.choice }),
    ...(answer.score !== undefined && { score: answer.score }),
    ...(probabilities && { probabilities }),
    confidence,
  }
}
