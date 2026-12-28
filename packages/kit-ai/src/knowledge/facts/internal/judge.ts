/**
 * The questions extraction asks a decision model where comparing text would be guessing:
 *
 * - **Values** — two facts give one entity and key different values (`valueKey` differs). Do
 *   they say the same thing ("per call-out" / "per visit"), is one a more specific form of the
 *   other ("Marcus" / "Marcus Bell"), or do they disagree?
 * - **Entities** — a mention resolved to no entity, but known entities of its type look close
 *   ("Winter gritting (annual plan)" beside "Car park and entrances gritting (annual plan, per
 *   site)"). Is it one of them, or a new one?
 *
 * **The model answers, code decides.** Each is a typed `choice` (`DecisionRequest`) through
 * `resolveDecisions` — TypeSafe's Jev when configured, else Clef on Workers AI, else the chat model on
 * `knowledge-decide` (its own prompt key; a model an organisation assigns to it beats Clef). An answer changes something only at
 * `JUDGE_MIN_PROBABILITY`; anything less, a failure, or no model at all is `null`, and the caller
 * keeps the literal rule — so a weak or absent model can only leave a false alarm in place, never
 * hide a disagreement or link two different things.
 *
 * No string rules about names, units or languages live here: the passages are handed over as
 * written, in whatever language, and the model judges meaning.
 *
 * **One question a request** (`JUDGE_CONCURRENCY` at once): with several unrelated pairs in one state
 * the models mix them up, and link two different things with confidence. Metered as
 * `knowledge.extraction` (it counts against `KNOWLEDGE_TENANT_DAILY_COST_USD`).
 */
import type { TokenUsage } from '@rocketflare/kit-contracts/ai/chat'
import type {
  DecisionMethod,
  DecisionQuestion,
} from '@rocketflare/kit-contracts/ai/internal/decisions'
import { KNOWLEDGE_USAGE_FEATURES } from '@rocketflare/kit-contracts/ai/usage'
import { traceStep } from '@rocketflare/kit-core/observability/internal/context'
import type { Platform } from '@rocketflare/kit-core/platform/types'
import type { AiConfig } from '../../../config'
import { AiNotConfiguredError } from '../../../models/internal/errors'
import { type ResolvedDecisions, resolveDecisions } from '../../../models/internal/resolve'
import { mapLimited } from '../../../models/map-limited'
import { type PromptUnit, resolvePrompt } from '../../../prompts/internal/registry'
import type { ValueVerdict } from '../../../schema'
import { recordUsage } from '../../../spend/usage'
import type { AiKnowledgeDatabase } from '../../internal/database'

/** The prompt key the chat fallback resolves its model and system prompt on. */
export const KNOWLEDGE_DECIDE_PROMPT_KEY = 'knowledge-decide' as const

/** At or above it an answer is acted on; below, the literal rule stands. */
export const JUDGE_MIN_PROBABILITY = 0.8

/** Questions in flight at once. */
const JUDGE_CONCURRENCY = 6

export interface FactSide {
  /** The value as stored (`valueText`). */
  value: string
  /** The passage it was read from, verbatim. */
  quote: string
  /** The document's title, for context. */
  document: string
}

export interface ValueQuestion {
  entity: { type: string; label: string; name: string }
  key: string
  /** The key's `.describe()`, when it has one — what the value means. */
  meaning?: string
  a: FactSide
  b: FactSide
}

export interface Judgement<T> {
  answer: T
  /** The probability of `answer`. */
  confidence: number
  method: DecisionMethod
  model: string
}

export interface EntityCandidateView {
  id: string
  name: string
  aliases: readonly string[]
  /** `key = value` lines of what is held about it, a few. */
  facts: readonly string[]
}

export interface EntityQuestion {
  type: string
  label: string
  mention: {
    names: readonly string[]
    /** `key = value` lines this section states about the mention. */
    facts: readonly string[]
    /** The passages those facts were read from. */
    quotes: readonly string[]
    document: string
  }
  candidates: readonly EntityCandidateView[]
}

/**
 * Per question: the answer, `null` (asked, and the model was unsure — the literal rule, and worth
 * remembering), or `undefined` (not answered: no engine, or the call failed — ask again later).
 */
export type JudgeAnswer<T> = Judgement<T> | null | undefined

export interface KnowledgeJudge {
  /** The engine that would answer, or null when none resolves (no model at all). */
  engine(): Promise<{ method: DecisionMethod; model: string } | null>
  /** A verdict per question: `same`, or `compatible` (one a more specific form of the other). */
  values(
    questions: readonly ValueQuestion[]
  ): Promise<JudgeAnswer<Exclude<ValueVerdict, 'different'>>[]>
  /** Per question: a candidate's id (the same entity), or `'new'` (confidently none of them). */
  entities(questions: readonly EntityQuestion[]): Promise<JudgeAnswer<string>[]>
}

const VALUE_OPTIONS = {
  same: 'The two values say the same thing: another wording, format, unit name, spelling or language of ONE value.',
  more_specific:
    'They do not contradict, but one is a shorter or less specific form of the other: a first name and the full name, a street and the full address.',
  different:
    'They disagree: two different amounts, dates, people, places or options — or the passages do not make clear that they agree.',
} as const

/** The pieces `createKnowledgeJudge` needs; a test passes its own `resolve`. */
export interface JudgeDeps {
  db: AiKnowledgeDatabase
  tenantId: string
  userId: string | null
  resolve: () => Promise<ResolvedDecisions | null>
  logger?: { warn: (obj: object, msg: string) => void }
}

/** The judge for one tenant, resolving its engine on first use; null engine = every answer null. */
export function createKnowledgeJudge(deps: JudgeDeps): KnowledgeJudge {
  let engine: Promise<ResolvedDecisions | null> | undefined
  const engineOnce = () => {
    engine ??= deps.resolve().catch(err => {
      deps.logger?.warn({ error: String(err).slice(0, 200) }, 'knowledge judge: no decision engine')
      return null
    })
    return engine
  }

  /** One question's answer; null = no engine, or the call failed. */
  async function ask(name: string, state: unknown, question: DecisionQuestion) {
    const resolved = await engineOnce()
    if (!resolved) return null
    try {
      return await traceStep({ name, kind: 'span' }, async () => {
        const request = { state, questions: { answer: question } }
        const result = await resolved.client.ask(request, { model: resolved.model })
        await meter(result.usage, resolved, result.model)
        const answer = result.answers.answer
        if (!answer?.choice) return null
        const { method, model } = resolved
        return {
          choice: answer.choice,
          p: answer.probabilities?.[answer.choice] ?? 0,
          method,
          model,
        }
      })
    } catch (err) {
      deps.logger?.warn(
        { error: err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200) },
        'knowledge judge: decision failed, literal rule kept'
      )
      return null
    }
  }

  async function meter(usage: TokenUsage, resolved: ResolvedDecisions, model: string) {
    try {
      await recordUsage(deps.db, {
        tenantId: deps.tenantId,
        userId: deps.userId,
        feature: KNOWLEDGE_USAGE_FEATURES.extraction,
        provider: resolved.provider,
        model,
        usage,
      })
    } catch {
      // Metering never fails the judgement.
    }
  }

  return {
    async engine() {
      const resolved = await engineOnce()
      return resolved ? { method: resolved.method, model: resolved.model } : null
    },

    async values(questions) {
      return mapLimited(questions, JUDGE_CONCURRENCY, async q => {
        const a = await ask(
          'knowledge judge values',
          {
            pair: {
              entity: `${q.entity.label} "${q.entity.name}"`,
              fact: q.key,
              meaning: q.meaning,
              first: q.a,
              second: q.b,
            },
          },
          {
            type: 'choice',
            instructions: `In the pair of the state, two passages give the "${q.key}" of the same ${q.entity.label}. Do the two values agree?`,
            criteria: VALUE_OPTIONS,
          }
        )
        if (!a) return undefined
        if (a.p < JUDGE_MIN_PROBABILITY || a.choice === 'different') return null
        return {
          answer: a.choice === 'same' ? 'same' : 'compatible',
          confidence: a.p,
          method: a.method,
          model: a.model,
        }
      })
    },

    async entities(questions) {
      return mapLimited(questions, JUDGE_CONCURRENCY, async q => {
        const criteria: Record<string, string> = {}
        q.candidates.forEach((c, n) => {
          criteria[`known_${n}`] =
            `The mention is the same ${q.label} as the known one called "${c.name}" (known.known_${n} of the state).`
        })
        criteria.new = `The mention is a different ${q.label} from every known one listed — or the passages do not make clear that it is one of them.`
        const a = await ask(
          'knowledge judge entities',
          {
            type: q.label,
            mention: q.mention,
            known: Object.fromEntries(
              q.candidates.map((c, n) => [
                `known_${n}`,
                { name: c.name, otherNames: c.aliases, facts: c.facts },
              ])
            ),
          },
          {
            type: 'choice',
            instructions: `In the state, a passage of "${q.mention.document}" names a ${q.label}. Is it one of the known ${q.label} entities listed beside it?`,
            criteria,
          }
        )
        if (!a) return undefined
        if (a.p < JUDGE_MIN_PROBABILITY) return null
        const answer =
          a.choice === 'new' ? 'new' : q.candidates[Number(a.choice.replace('known_', ''))]?.id
        return answer ? { answer, confidence: a.p, method: a.method, model: a.model } : null
      })
    },
  }
}

/** The judge extraction uses, on whichever engine `resolveDecisions` picks. */
export function knowledgeJudgeFor(
  db: AiKnowledgeDatabase,
  cfg: AiConfig,
  platform: Pick<Platform, 'ai'>,
  units: readonly PromptUnit[],
  tenantId: string,
  userId: string | null,
  tenantName: string,
  logger?: JudgeDeps['logger']
): KnowledgeJudge {
  return createKnowledgeJudge({
    db,
    tenantId,
    userId,
    logger,
    resolve: async () => {
      try {
        return await resolveDecisions(db, cfg, platform, tenantId, {
          fallbackPromptKey: KNOWLEDGE_DECIDE_PROMPT_KEY,
          fallbackSystem: await resolvePrompt(db, units, tenantId, KNOWLEDGE_DECIDE_PROMPT_KEY, {
            appName: cfg.APP_NAME,
            tenantName,
          }),
        })
      } catch (err) {
        if (err instanceof AiNotConfiguredError) return null
        throw err
      }
    },
  })
}
