/**
 * What a model id implies about the request body. Providers change the rules per model, not
 * per provider: Claude 4.7+ refuses `temperature`, Opus 5.5 refuses `thinking: disabled` and a
 * forced `tool_choice`, Sonnet 5.5 turns thinking down with `between_tools` instead. The adapters
 * (`@rocketflare/kit-ai/models/internal/client`) build bodies from these traits and the settings
 * form reads them to decide which thinking controls to show, so the two cannot disagree.
 *
 * Pure parsing of the id, no network. A model the parser does not recognise as an older one is
 * treated as the NEWEST generation — the most restrictive shape, which every current model accepts
 * — because the next release is far likelier to follow the latest rules than to undo them. The
 * adapters still retry once without the offending field on a 400 that names it, so an id this file
 * misreads costs one refused call, not a broken config.
 *
 * Checked against the providers' docs on `MODEL_TRAITS_CHECKED`.
 */

import type { ReasoningLevel } from '../config'

/** When the rules below were last checked against the vendors' docs, ISO date. */
export const MODEL_TRAITS_CHECKED = '2026-12-19'

/**
 * How a model thinks:
 * - `none`: no thinking control at all (send nothing).
 * - `extended`: the manual `{ type: 'enabled', budget_tokens }` mode (Claude 4.5 and earlier).
 * - `adaptive`: `{ type: 'adaptive' }`, depth steered by effort (Claude 4.6+); `budget_tokens` is
 *   refused from 4.7 on, so a stored budget is ignored rather than sent.
 * - `effort`: a word for the depth, no switch (OpenAI reasoning models, Gemini, GLM 5.3).
 */
type ThinkingMode = 'none' | 'extended' | 'adaptive' | 'effort'

/**
 * What "thinking off" becomes on the wire:
 * - `disabled`: `{ type: 'disabled' }`.
 * - `between_tools`: Sonnet 5.5's lowest setting — no up-front thinking, short notes between tools.
 * - `omit`: the model always thinks and refuses `disabled`; send no `thinking` field.
 * - `lowest_effort`: OpenAI — the lowest `reasoning.effort` the model takes.
 */
type ThinkingOff = 'disabled' | 'between_tools' | 'omit' | 'lowest_effort'

export interface ModelTraits {
  thinking: ThinkingMode
  thinkingOff: ThinkingOff
  /** Thinking runs when the config leaves it off — the model cannot be told not to. */
  thinksAnyway: boolean
  /** Accepts a FORCED `tool_choice` (`any` / a named tool). False → ask in the prompt instead. */
  forcedToolChoice: boolean
  /** Accepts a non-default `temperature` / `top_p` / `top_k`. */
  sampling: boolean
  /**
   * Reads image content blocks. False → the client refuses a call that carries one before any
   * request, rather than the provider answering with a 400 (or, worse, ignoring the image).
   */
  images: boolean
}

const PERMISSIVE: ModelTraits = {
  thinking: 'none',
  thinkingOff: 'omit',
  thinksAnyway: false,
  forcedToolChoice: true,
  sampling: true,
  images: true,
}

// ---- Anthropic -----------------------------------------------------------------------------------

type ClaudeFamily = 'opus' | 'sonnet' | 'haiku' | 'fable' | 'mythos'

interface ClaudeModelId {
  family: ClaudeFamily | 'unknown'
  /** `major + minor / 10` — `claude-sonnet-4-5` → 4.5; `claude-opus-5` → 5. Null for a preview. */
  version: number | null
  /** Pre-4 naming (`claude-3-5-sonnet-…`) — every rule below predates it. */
  legacy: boolean
}

const FAMILIES = new Set<string>(['opus', 'sonnet', 'haiku', 'fable', 'mythos'])

/**
 * `claude-<family>-<major>[-<minor>][-<yyyymmdd>]`, with a Bedrock `anthropic.` prefix tolerated.
 * Minor is one or two digits; eight digits is a snapshot date.
 */
export function parseClaudeModel(model: string): ClaudeModelId {
  const id = model
    .trim()
    .toLowerCase()
    .replace(/^anthropic\./, '')
  const parts = id.split('-')
  if (parts[0] !== 'claude') return { family: 'unknown', version: null, legacy: false }
  if (/^\d+$/.test(parts[1] ?? '')) return { family: 'unknown', version: null, legacy: true }
  const family = FAMILIES.has(parts[1] ?? '') ? (parts[1] as ClaudeFamily) : 'unknown'
  const major = parts[2] && /^\d+$/.test(parts[2]) ? Number(parts[2]) : null
  if (major === null) return { family, version: null, legacy: false }
  const minor = parts[3] && /^\d{1,2}$/.test(parts[3]) ? Number(parts[3]) : 0
  return { family, version: major + minor / 10, legacy: false }
}

/** A version at or above the newest one the rules below were written against. */
const NEWEST = 5.5

/**
 * The Claude rules, from the vendor's per-model thinking table (thinking-troubleshooting) and the
 * sampling / forced-tool notes in the thinking guide.
 */
export function anthropicModelTraits(model: string): ModelTraits {
  const { family, version, legacy } = parseClaudeModel(model)
  if (legacy) return { ...PERMISSIVE, thinking: 'extended', thinkingOff: 'disabled' }
  // Unrecognised or a preview: assume the newest generation's rules (see the module comment).
  const v = version ?? Number.POSITIVE_INFINITY
  const unknown = family === 'unknown' || version === null

  if (!unknown && v < 4.6) {
    // Opus/Sonnet/Haiku 4.5 and the retired 4.x: extended thinking only, everything else allowed.
    return { ...PERMISSIVE, thinking: 'extended', thinkingOff: 'disabled' }
  }

  const alwaysOn =
    unknown ||
    family === 'fable' ||
    family === 'mythos' ||
    (family === 'opus' && v >= 5.5) ||
    v > NEWEST
  const thinkingOff: ThinkingOff = alwaysOn
    ? 'omit'
    : family === 'sonnet' && v >= 5.5
      ? 'between_tools'
      : 'disabled'
  return {
    thinking: 'adaptive',
    thinkingOff,
    thinksAnyway: alwaysOn,
    forcedToolChoice: !(
      unknown ||
      v > NEWEST ||
      ((family === 'opus' || family === 'sonnet') && v >= 5.5) ||
      ((family === 'fable' || family === 'mythos') && v >= 5.1)
    ),
    sampling:
      !unknown &&
      v <= NEWEST &&
      !(family === 'fable' || family === 'mythos') &&
      !(family === 'opus' && v >= 4.7) &&
      !(family === 'sonnet' && v >= 5) &&
      !(family === 'haiku' && v >= 5.5),
    // Every Claude model since 3 reads images.
    images: true,
  }
}

// ---- OpenAI --------------------------------------------------------------------------------------

/** `reasoning.effort` values, lowest first. Not every model takes every one. */
const OPENAI_REASONING_EFFORTS = ['none', 'low', 'medium', 'high', 'xhigh', 'max'] as const
type OpenAiReasoningEffort = (typeof OPENAI_REASONING_EFFORTS)[number]

/**
 * OpenAI reasoning models: the o-series and GPT-5 onwards. They take `reasoning.effort` and refuse
 * `temperature` while reasoning; `gpt-4.1` / `gpt-4o` take no reasoning field at all.
 */
function isOpenAiReasoningModel(model: string): boolean {
  const id = model.trim().toLowerCase()
  if (/^o\d/.test(id)) return true
  const match = /^gpt-(\d+)/.exec(id)
  if (!match) return false
  return Number(match[1]) >= 5
}

/**
 * The lowest effort a reasoning model takes — what "thinking off" sends. Every GPT-6 Astra and
 * every Sol from 6.1 on refuse `none` (their model pages: 6-astra, 6.1-sol, 6.2-astra, 6.2-sol,
 * 6.3-astra); Luna and Terra take it. The o-series and GPT-5.0–5.x predate it. The
 * adapter steps up to `low` on a 400 that names the effort, so a model missing here costs one call.
 */
export function openAiLowestEffort(model: string): OpenAiReasoningEffort {
  const id = model.trim().toLowerCase()
  if (/^gpt-6(\.\d+)?-astra/.test(id) || /^gpt-6\.[1-9]\d*-sol/.test(id)) return 'low'
  if (/^o\d/.test(id) || /^gpt-5(\.[0-5])?(-|$)/.test(id)) return 'low'
  return 'none'
}

/**
 * OpenAI models that read no image: GPT-3.5, the original GPT-4 (`gpt-4`, `gpt-4-0613`,
 * `gpt-4-32k`; `gpt-4-turbo` and later do), and the text-only `o1-mini` / `o3-mini`.
 */
function openAiReadsImages(model: string): boolean {
  const id = model.trim().toLowerCase()
  if (/^gpt-3\.5/.test(id)) return false
  if (/^gpt-4(-\d{4}|-32k(-\d{4})?)?$/.test(id)) return false
  if (/^o[13]-mini/.test(id)) return false
  return true
}

export function openAiModelTraits(model: string): ModelTraits {
  const images = openAiReadsImages(model)
  if (!isOpenAiReasoningModel(model)) return { ...PERMISSIVE, images }
  return {
    thinking: 'effort',
    thinkingOff: 'lowest_effort',
    // `low` still reasons; `none` does not.
    thinksAnyway: openAiLowestEffort(model) !== 'none',
    forcedToolChoice: true,
    sampling: false,
    images,
  }
}

// ---- Workers AI ----------------------------------------------------------------------------------

/**
 * The Workers AI text-generation models that read images in a chat message: the catalog marks
 * them `vision`, and their input schema takes OpenAI's content parts with an `image_url` whose
 * `url` is a `data:` URI (some schemas require one; none documents fetching an `https://` URL).
 * Hand-kept, like the tool-choice list in kit-ai's `providers.ts`: re-derive from
 * `wrangler ai models list --json` (property `vision`) and `wrangler ai models schema <model>`
 * (an `image_url` part under `messages[].content`). Catalog-marked models whose schema takes no
 * image part (`@cf/cloudflare/clef*`, `clairic*`, `apertus`) are left off: the binding would
 * refuse the transcript.
 */
export const WORKERS_AI_VISION_MODELS: readonly string[] = [
  '@cf/google/gemma-4-26b-a4b-it',
  '@cf/qwen/qwen3.8-27b',
  '@cf/deepseek-ai/deepseek-v4.1-flash-1017',
  '@cf/thinkingmachines/inkling-2-small',
  '@cf/meta/llama-4-scout-17b-16e-instruct',
  '@cf/mistralai/mistral-small-3.1-24b-instruct',
  '@cf/meta/llama-3.2-11b-vision-instruct',
]

/**
 * The Workers AI models the kit sends `reasoning_effort` to: they take `low`, `high` and `max`, always
 * reason, and are at `max` when told nothing. Checked against the model pages and the input types
 * `wrangler types` writes, 2026-12-26. Any other word (`medium`) counts as `max`. GLM 5.2 takes other values, and
 * GLM 4.7 Flash none.
 */
const WORKERS_AI_EFFORT_MODELS: ReadonlySet<string> = new Set([
  '@cf/zai-org/glm-5.3',
  '@cf/zai-org/glm-5.3-flash',
])

const VISION_MODELS: ReadonlySet<string> = new Set(WORKERS_AI_VISION_MODELS)

// ---- Per provider --------------------------------------------------------------------------------

/**
 * The traits for a `(provider, model)` pair — what the adapter sends and what the settings form
 * offers. `anthropic_compatible` vendors serve their OWN models behind Anthropic's wire format, so
 * they keep the original contract (explicit `disabled`, `enabled` + budget) rather than Claude's.
 */
export function modelTraits(provider: string, model: string): ModelTraits {
  switch (provider) {
    case 'anthropic':
      return anthropicModelTraits(model)
    case 'anthropic_compatible':
      return { ...PERMISSIVE, thinking: 'extended', thinkingOff: 'disabled' }
    case 'openai':
      return openAiModelTraits(model)
    case 'workers_ai': {
      const id = model.trim().toLowerCase()
      const effort = WORKERS_AI_EFFORT_MODELS.has(id)
      return {
        ...PERMISSIVE,
        ...(effort && { thinking: 'effort' as const, thinksAnyway: true }),
        images: VISION_MODELS.has(id),
      }
    }
    case 'openai_compatible':
      // Gemini on Google's OpenAI-compatible endpoint: `reasoning_effort`, and Gemini 3 and later
      // cannot stop reasoning ("Reasoning cannot be turned off"): off sends none, Google's default.
      return isGemini(model)
        ? { ...PERMISSIVE, thinking: 'effort', thinkingOff: 'omit', thinksAnyway: true }
        : PERMISSIVE
    default:
      return PERMISSIVE
  }
}

// ---- Reasoning levels ----------------------------------------------------------------------------

/** A Gemini id as Google's own endpoint names it (`gemini-helium`, `gemini-4-neon`). */
function isGemini(model: string): boolean {
  return /^gemini-/.test(model.trim().toLowerCase())
}

/** Gemini models that take `xhigh` (the OpenAI-compatibility guide); the rest stop at `high`. */
function geminiTakesXhigh(model: string): boolean {
  return /^gemini-(helium|4-neon|4-hydrogen)/.test(model.trim().toLowerCase())
}

/** What the answer needs above a budget, as `THINKING_ANSWER_HEADROOM` in `../config`. */
const ANSWER_HEADROOM = 512
/** Anthropic's advice for a live call (`THINKING_MAX_BUDGET` in `../config`). */
const LIVE_BUDGET_CEILING = 32_000

/**
 * The most a budget may be on a Claude model that takes one: its output limit less the answer's
 * room, and never above the live-call ceiling. Opus 4 and 4.1 write 32k at most; every other
 * budget Claude (Sonnet 4 and 4.5, Haiku 4.5, Opus 4.5) 64k (the models overview).
 */
function claudeBudgetCeiling(model: string): number {
  const { family, version } = parseClaudeModel(model)
  const maxOutput = family === 'opus' && version !== null && version < 4.5 ? 32_000 : 64_000
  return Math.min(LIVE_BUDGET_CEILING, maxOutput - ANSWER_HEADROOM)
}

/** One offered level and what it sends: tokens for a budget model, the vendor's word otherwise. */
export interface ReasoningOption {
  level: ReasoningLevel
  value: number | string
}

/**
 * What the kit's reasoning setting becomes for one model — the levels it offers and what each
 * sends. Read by the settings form (which levels to offer), the server (which to accept) and the
 * adapters (what to send), so the three cannot disagree.
 * - `budget`: `thinking.budget_tokens` (Claude 4.5 and earlier, Anthropic-compatible vendors);
 * - `effort`: OpenAI's `reasoning.effort`, Claude's `output_config.effort` (4.6 and later), or
 *   the `reasoning_effort` of Gemini and of GLM 5.3 on Workers AI;
 * - `none`: no control; a level is ignored.
 * `canTurnOff` is false where the model always reasons: "off" is then its Default, which sends no
 * setting, so the provider's recommended depth applies.
 */
export interface ReasoningControl {
  kind: 'none' | 'budget' | 'effort'
  levels: readonly ReasoningOption[]
  canTurnOff: boolean
  /** A budget model's ceiling: a stored budget above it is refused. */
  maxBudget?: number
}

const NO_REASONING: ReasoningControl = { kind: 'none', levels: [], canTurnOff: true }

function budgetControl(maxBudget: number): ReasoningControl {
  return {
    kind: 'budget',
    canTurnOff: true,
    maxBudget,
    levels: [
      { level: 'light', value: Math.min(4096, maxBudget) },
      { level: 'standard', value: Math.min(8192, maxBudget) },
      { level: 'deep', value: Math.min(16_384, maxBudget) },
      { level: 'max', value: maxBudget },
    ],
  }
}

function effortControl(
  efforts: { light: string; standard: string; deep: string; max?: string },
  canTurnOff: boolean
): ReasoningControl {
  const levels: ReasoningOption[] = [
    { level: 'light', value: efforts.light },
    { level: 'standard', value: efforts.standard },
    { level: 'deep', value: efforts.deep },
  ]
  if (efforts.max) levels.push({ level: 'max', value: efforts.max })
  return { kind: 'effort', levels, canTurnOff }
}

export function reasoningControl(provider: string, model: string): ReasoningControl {
  const traits = modelTraits(provider, model)
  if (traits.thinking === 'none') return NO_REASONING
  if (traits.thinking === 'extended') {
    return budgetControl(
      provider === 'anthropic' ? claudeBudgetCeiling(model) : LIVE_BUDGET_CEILING
    )
  }
  const canTurnOff = !traits.thinksAnyway
  if (provider === 'anthropic') {
    // Adaptive Claude: `output_config.effort` (low · medium · high · xhigh · max).
    return effortControl({ light: 'low', standard: 'medium', deep: 'high', max: 'max' }, canTurnOff)
  }
  if (provider === 'workers_ai') {
    return effortControl({ light: 'low', standard: 'high', deep: 'high', max: 'max' }, canTurnOff)
  }
  if (provider === 'openai_compatible') {
    return effortControl(
      {
        light: 'low',
        standard: 'medium',
        deep: 'high',
        max: geminiTakesXhigh(model) ? 'xhigh' : undefined,
      },
      false
    )
  }
  // OpenAI: GPT-6 and later go to `max`; the o-series and GPT-5.x stop at `high`.
  const sixOrLater = /^gpt-([6-9]|\d{2,})/.test(model.trim().toLowerCase())
  return effortControl(
    { light: 'low', standard: 'medium', deep: 'high', max: sixOrLater ? 'max' : undefined },
    canTurnOff
  )
}

/**
 * What a level sends on this model: the level itself, or where the model lacks it the nearest
 * one it has below it (Maximum on a model that stops at Deep sends Deep), or its lowest.
 */
export function reasoningValue(
  control: ReasoningControl,
  level: ReasoningLevel
): number | string | undefined {
  const order: readonly ReasoningLevel[] = ['light', 'standard', 'deep', 'max']
  for (let i = order.indexOf(level); i >= 0; i--) {
    const found = control.levels.find(o => o.level === order[i])
    if (found) return found.value
  }
  return control.levels[0]?.value
}

/**
 * Why a config's reasoning setting cannot be saved for this model, or null: the ONE rule the server
 * (`kit-ai`'s `models/configs.ts`) and the settings form (`kit-ui`'s `useAiConfigForm`) both apply,
 * so the form never refuses what the server takes, nor sends what it refuses.
 * - `unsupported`: on, where the provider or the model has no reasoning control;
 * - `level_unavailable`: a level this model does not offer;
 * - `budget_required`: on for a budget model with neither a level nor a budget;
 * - `budget_too_large`: a budget above the model's ceiling.
 */
export type ThinkingIssue =
  | 'unsupported'
  | 'level_unavailable'
  | 'budget_required'
  | 'budget_too_large'

export function thinkingIssue(
  provider: string,
  model: string,
  providerSupportsThinking: boolean,
  thinking: { enabled: boolean; level?: ReasoningLevel; budgetTokens?: number } | undefined
): ThinkingIssue | null {
  if (!thinking?.enabled) return null
  const control = reasoningControl(provider, model)
  if (!providerSupportsThinking || control.kind === 'none') return 'unsupported'
  if (thinking.level && !control.levels.some(o => o.level === thinking.level))
    return 'level_unavailable'
  if (control.kind === 'budget') {
    if (!thinking.level && !(thinking.budgetTokens && thinking.budgetTokens > 0))
      return 'budget_required'
    if (thinking.budgetTokens && control.maxBudget && thinking.budgetTokens > control.maxBudget)
      return 'budget_too_large'
  }
  return null
}
