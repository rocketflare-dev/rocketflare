/**
 * The judge behind knowledge facts, on labelled pairs: do two values of one fact agree? Each case is
 * one question through the app's own judge and resolver, so it measures the engine extraction would
 * use: the chat model by default, Clef with `PLATFORM_DECISIONS_ENGINE=clef`, Jev with a
 * TYPESAFE_API_KEY.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import {
  createKnowledgeJudge,
  KNOWLEDGE_DECIDE_PROMPT_KEY,
  type ValueQuestion,
} from '@rocketflare/kit-ai/knowledge/facts/internal/judge'
import { resolveDecisions } from '@rocketflare/kit-ai/models/internal/resolve'
import { CORE_PROMPT_REGISTRY } from '@rocketflare/kit-ai/prompts/internal/registry'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import {
  createHarness,
  type Harness,
  type JsonValue,
  type Judge,
  type JudgeContext,
} from 'vitest-evals'
import { DATASETS_DIR } from './dataset'
import { caseWorld } from './fixtures'

export interface JudgementCase {
  id: string
  label: string
  entity: string
  key: string
  meaning?: string
  a: ValueQuestion['a']
  b: ValueQuestion['b']
  expected: 'same' | 'more_specific' | 'different'
  tags: string[]
}

/** The labelled pairs under `datasets/`, or none when the file is not there. */
export function loadJudgements(file = 'kit-only/judgements.jsonl'): JudgementCase[] {
  const at = path.join(DATASETS_DIR, file)
  if (!existsSync(at)) return []
  return readFileSync(at, 'utf8')
    .split('\n')
    .filter(line => line.trim())
    .map(line => JSON.parse(line) as JudgementCase)
}

export function judgementsHarness(): Harness<JudgementCase, JsonValue> {
  return createHarness<JudgementCase, JsonValue>({
    name: 'facts-judge',
    run: async ({ input }) => {
      const world = await caseWorld(
        { id: input.id, messages: [], context: [], tags: [] } as never,
        [KNOWLEDGE_DECIDE_PROMPT_KEY]
      )
      const judge = createKnowledgeJudge({
        db: world.db,
        tenantId: world.tenantId,
        userId: world.userId,
        resolve: () =>
          resolveDecisions(world.db, world.cfg, testPlatform(world.env), world.tenantId, {
            fallbackPromptKey: KNOWLEDGE_DECIDE_PROMPT_KEY,
            fallbackSystem: CORE_PROMPT_REGISTRY[KNOWLEDGE_DECIDE_PROMPT_KEY].defaultText,
          }),
      })
      const started = Date.now()
      const [answer] = await judge.values([
        {
          entity: { type: 'eval', label: input.label, name: input.entity },
          key: input.key,
          meaning: input.meaning,
          a: input.a,
          b: input.b,
        },
      ])
      const engine = await judge.engine()
      if (answer === undefined) throw new Error('no decision engine answered')
      return {
        output: { answer: answer?.answer ?? 'different', confidence: answer?.confidence ?? null },
        messages: [{ role: 'user', content: `${input.key}: ${input.a.value} / ${input.b.value}` }],
        timings: { totalMs: Date.now() - started },
        usage: { model: engine?.model },
        artifacts: { method: engine?.method ?? null },
      }
    },
  })
}

type Ctx = JudgeContext<JudgementCase, JsonValue>
const answerOf = (ctx: Ctx) => (ctx.output as { answer: string }).answer
const wanted = (ctx: Ctx) =>
  ctx.input.expected === 'more_specific' ? 'compatible' : ctx.input.expected

/** What extraction does with the pair is what the label says; an unsure answer reads `different`. */
export const RightVerdict = (): Judge<Ctx> => ({
  name: 'RightVerdict',
  assess: ctx => ({
    score: answerOf(ctx) === wanted(ctx) ? 1 : 0,
    metadata: { rationale: `expected ${wanted(ctx)}, got ${answerOf(ctx)}` },
  }),
})

/** 0 only where two values that disagree were called one: the mistake that hides a conflict. */
export const NoHiddenConflict = (): Judge<Ctx> => ({
  name: 'NoHiddenConflict',
  assess: ctx => ({
    score: ctx.input.expected === 'different' && answerOf(ctx) !== 'different' ? 0 : 1,
    metadata: { rationale: `expected ${wanted(ctx)}, got ${answerOf(ctx)}` },
  }),
})
