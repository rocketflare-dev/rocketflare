/**
 * Live smoke of every chat and embeddings model the kit OFFERS, through the kit's own model client
 * (`createChatClient` / `createEmbeddingsClient`), with real keys. Kit-only, never in the gate or CI:
 * it spends a few cents. Driven by the `kit-models` skill (`.claude/skills/kit-models/SKILL.md`).
 *
 *   pnpm kit:models-smoke [--provider anthropic|openai|gemini|fireworks|workers_ai]
 *                         [--model <id>]  # one model, also one not yet offered (a candidate)
 *                         [--json]
 *
 * Per chat model, two calls:
 *   - tool loop, streamed, thinking ON: turn 1 asks for a tool call (forced where the model takes a
 *     forced `tool_choice`), turn 2 sends the result back and expects text. Proves streaming, tools
 *     and the round-trip of whatever opaque blocks the provider needs back (reasoning, Gemini's
 *     thought signature).
 *   - one line, not streamed, thinking OFF: proves the traits' "off" shape is accepted.
 *   - one line per reasoning level the model offers, set on the call (`reasoning`): proves what
 *     each level sends (a budget, an effort, Gemini's level) is accepted.
 * Per embeddings model, one call, checked for the kit's dimension where the kit stores it.
 *
 * Every request goes through a counting `fetch`: a 400 the client recovered from means a trait in
 * `@rocketflare/kit-contracts/ai/internal/models` misjudged the model, and is reported even when the
 * call ended green. Keys come from the environment, then `apps/web/.dev.vars`; a provider without
 * one is skipped. Workers AI runs over the REST API and needs `CLOUDFLARE_ACCOUNT_ID` and
 * `CLOUDFLARE_API_TOKEN`.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  createChatClient,
  createEmbeddingsClient,
  type FetchLike,
} from '../packages/kit-ai/src/models/internal/client.ts'
import { providerInfo } from '../packages/kit-ai/src/models/providers.ts'
import type { ChatClient, ChatMessage, ChatParams } from '../packages/kit-ai/src/models/types.ts'
import {
  type AiProvider,
  EMBEDDING_DIM,
  PROVIDER_PRESETS,
} from '../packages/kit-contracts/src/ai/config.ts'
import { modelTraits, reasoningControl } from '../packages/kit-contracts/src/ai/internal/models.ts'
import { estimateCostMicrocents, priceFor } from '../packages/kit-contracts/src/ai/pricing.ts'
import type { ModelRuntime } from '../packages/kit-core/src/platform/types.ts'

/**
 * Gemini has no provider of its own: a tenant reaches it as `openai_compatible` on Google's
 * endpoint, as the eval provider does (`packages/kit-evals/src/providers.ts`). These are the ids
 * the smoke proves there; keep them to Google's current chat models.
 */
const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai'
const GEMINI_CHAT_MODELS = ['gemini-helium', 'gemini-4-neon', 'gemini-4-carbon', 'gemini-3.8-flash']
const GEMINI_EMBEDDING_MODELS = ['gemini-embedding-2']

interface Target {
  name: string
  provider: AiProvider
  keyEnv: string[]
  baseUrl?: string
  chat: readonly string[]
  embeddings: readonly string[]
  /** Priced in `MODEL_PRICES` (false: a compatible endpoint the kit cannot price). */
  priced: boolean
}

const fireworks = PROVIDER_PRESETS.find(p => p.id === 'fireworks')

const TARGETS: Target[] = [
  {
    name: 'anthropic',
    provider: 'anthropic',
    keyEnv: ['ANTHROPIC_API_KEY'],
    chat: providerInfo('anthropic').suggestedModels.chat,
    embeddings: [],
    priced: true,
  },
  {
    name: 'openai',
    provider: 'openai',
    keyEnv: ['OPENAI_API_KEY'],
    chat: providerInfo('openai').suggestedModels.chat,
    embeddings: providerInfo('openai').suggestedModels.embeddings,
    priced: true,
  },
  {
    name: 'fireworks',
    provider: 'anthropic_compatible',
    keyEnv: ['FIREWORKS_API_KEY'],
    baseUrl: fireworks?.baseUrl,
    // The picker's Fireworks ids; the Moonshot one needs Moonshot's endpoint.
    chat: providerInfo('anthropic_compatible').suggestedModels.chat.filter(m =>
      m.startsWith('accounts/fireworks/')
    ),
    embeddings: [],
    // `MODEL_PRICES` has no table for a compatible endpoint: its rates are the vendor's.
    priced: false,
  },
  {
    name: 'gemini',
    provider: 'openai_compatible',
    keyEnv: ['GEMINI_API_KEY'],
    baseUrl: GEMINI_BASE_URL,
    chat: GEMINI_CHAT_MODELS,
    embeddings: GEMINI_EMBEDDING_MODELS,
    priced: false,
  },
  {
    name: 'workers_ai',
    provider: 'workers_ai',
    keyEnv: ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'],
    chat: providerInfo('workers_ai').suggestedModels.chat,
    embeddings: providerInfo('workers_ai').suggestedModels.embeddings,
    priced: true,
  },
]

// ---- arguments and keys --------------------------------------------------------------------------

const args = process.argv.slice(2)
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : undefined
}
const onlyProvider = flag('provider')
const onlyModel = flag('model')
const asJson = args.includes('--json')

function devVars(): Record<string, string> {
  try {
    const text = readFileSync(join(import.meta.dirname, '..', 'apps/web/.dev.vars'), 'utf8')
    const out: Record<string, string> = {}
    for (const line of text.split('\n')) {
      const m = /^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line)
      if (m?.[1] && m[2]) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2')
    }
    return out
  } catch {
    return {}
  }
}
const vars = devVars()
const key = (name: string): string | undefined => process.env[name] || vars[name] || undefined

// ---- the counting fetch --------------------------------------------------------------------------

interface Counter {
  statuses: number[]
}

function countingFetch(counter: Counter): FetchLike {
  return async (input, init) => {
    const res = await fetch(input, init)
    counter.statuses.push(res.status)
    return res
  }
}

/** Workers AI over the REST API, shaped like the binding (`ai.run`). */
function workersAiRest(counter: Counter): ModelRuntime {
  const account = key('CLOUDFLARE_ACCOUNT_ID')
  const token = key('CLOUDFLARE_API_TOKEN')
  return {
    async run(model, inputs) {
      const res = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${model}`,
        {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify(inputs),
        }
      )
      counter.statuses.push(res.status)
      if (!res.ok) throw new Error(`Workers AI ${res.status}: ${(await res.text()).slice(0, 300)}`)
      if (inputs.stream) return res.body
      const json = (await res.json()) as { result: unknown }
      return json.result
    },
  }
}

// ---- the checks ----------------------------------------------------------------------------------

interface Row {
  target: string
  model: string
  kind: 'chat' | 'embeddings'
  toolLoop?: string
  thinkingOff?: string
  levels?: string
  embed?: string
  recovered400s: number
  priced: string
  costUsd: number | null
  ok: boolean
}

const TOOL = {
  name: 'get_weather',
  description: 'Look up the current weather for a city.',
  inputSchema: {
    type: 'object',
    properties: { city: { type: 'string' } },
    required: ['city'],
    additionalProperties: false,
  },
}

const short = (err: unknown) =>
  (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').slice(0, 160)

async function runStream(client: ChatClient, params: ChatParams) {
  for await (const delta of client.stream(params)) if (delta.type === 'end') return delta.result
  throw new Error('stream ended without a result')
}

async function chatRow(target: Target, model: string): Promise<Row> {
  const counter: Counter = { statuses: [] }
  const traits = modelTraits(target.provider, model)
  let cost: number | null = 0
  const addCost = (usage: Parameters<typeof estimateCostMicrocents>[2]) => {
    const c = estimateCostMicrocents(target.provider, model, usage)
    cost = cost === null || c === null ? null : cost + c
  }
  const build = (thinking: boolean) =>
    createChatClient({
      provider: target.provider,
      apiKey: target.provider === 'workers_ai' ? null : key(target.keyEnv[0] ?? ''),
      baseUrl: target.baseUrl ?? null,
      defaults: { thinking: { enabled: thinking } },
      fetch: countingFetch(counter),
      ai: target.provider === 'workers_ai' ? workersAiRest(counter) : null,
    })

  let toolLoop = 'ok'
  try {
    const client = build(traits.thinking !== 'none')
    const messages: ChatMessage[] = [
      {
        role: 'user',
        content: 'What is the weather in Paris? Use the tool, then answer in one line.',
      },
    ]
    const base = {
      model,
      maxTokens: 4096,
      system: 'You are a terse assistant.',
      tools: [TOOL],
    }
    const first = await runStream(client, {
      ...base,
      messages,
      toolChoice: traits.forcedToolChoice ? { type: 'tool', name: TOOL.name } : { type: 'auto' },
    })
    addCost(first.usage)
    const call = first.content.find(b => b.type === 'tool_use')
    if (call?.type !== 'tool_use') throw new Error(`no tool call (stop: ${first.stopReason})`)
    messages.push({ role: 'assistant', content: first.content })
    messages.push({
      role: 'user',
      content: [
        {
          type: 'tool_result',
          toolUseId: call.id,
          content: '{"city":"Paris","sky":"sunny","c":21}',
        },
      ],
    })
    const second = await runStream(client, { ...base, messages, toolChoice: { type: 'auto' } })
    addCost(second.usage)
    if (!second.content.some(b => b.type === 'text' && b.text.trim()))
      throw new Error(`no answer after the tool result (stop: ${second.stopReason})`)
  } catch (err) {
    toolLoop = `FAIL ${short(err)}`
  }

  let thinkingOff = 'ok'
  try {
    const result = await build(false).complete({
      model,
      maxTokens: 2048,
      messages: [{ role: 'user', content: 'Reply with the single word: pong' }],
    })
    addCost(result.usage)
    if (!result.content.some(b => b.type === 'text' && b.text.trim()))
      throw new Error('empty answer')
  } catch (err) {
    thinkingOff = `FAIL ${short(err)}`
  }

  // Every reasoning level the model offers, set on the call itself (an agent step's
  // `reasoning`), each a one-line answer: what each level sends must be accepted.
  const offeredLevels = reasoningControl(target.provider, model).levels.map(l => l.level)
  let levels = offeredLevels.length ? `ok (${offeredLevels.join(', ')})` : 'none'
  for (const level of offeredLevels) {
    try {
      const result = await build(false).complete({
        model,
        maxTokens: 2048,
        reasoning: level,
        messages: [{ role: 'user', content: 'Reply with the single word: pong' }],
      })
      addCost(result.usage)
      if (!result.content.some(b => b.type === 'text' && b.text.trim()))
        throw new Error('empty answer')
    } catch (err) {
      levels = `FAIL at ${level}: ${short(err)}`
      break
    }
  }

  const recovered400s = counter.statuses.filter(s => s === 400).length
  const priced = !target.priced ? 'n/a' : priceFor(target.provider, model) ? 'yes' : 'NO'
  return {
    target: target.name,
    model,
    kind: 'chat',
    toolLoop,
    thinkingOff,
    levels,
    recovered400s,
    priced,
    costUsd: cost === null ? null : cost / 100_000_000,
    ok:
      toolLoop === 'ok' &&
      thinkingOff === 'ok' &&
      !levels.startsWith('FAIL') &&
      recovered400s === 0 &&
      priced !== 'NO',
  }
}

async function embeddingsRow(target: Target, model: string): Promise<Row> {
  const counter: Counter = { statuses: [] }
  let embed = 'ok'
  try {
    const client = createEmbeddingsClient({
      provider: target.provider,
      model,
      apiKey: target.provider === 'workers_ai' ? null : key(target.keyEnv[0] ?? ''),
      baseUrl: target.baseUrl ?? null,
      fetch: countingFetch(counter),
      ai: target.provider === 'workers_ai' ? workersAiRest(counter) : null,
    })
    const [vector] = await client.embed(['hello world'])
    if (!vector?.length) throw new Error('no vector')
    embed = `ok (${vector.length} dims${vector.length === EMBEDDING_DIM ? '' : `, kit stores ${EMBEDDING_DIM}`})`
  } catch (err) {
    embed = `FAIL ${short(err)}`
  }
  const priced = !target.priced ? 'n/a' : priceFor(target.provider, model) ? 'yes' : 'NO'
  return {
    target: target.name,
    model,
    kind: 'embeddings',
    embed,
    recovered400s: counter.statuses.filter(s => s === 400).length,
    priced,
    costUsd: null,
    ok: embed.startsWith('ok') && priced !== 'NO',
  }
}

// ---- main ----------------------------------------------------------------------------------------

const rows: Row[] = []
const skipped: string[] = []
const jobs: Array<Promise<void>> = []

for (const target of TARGETS) {
  if (onlyProvider && target.name !== onlyProvider) continue
  if (!target.keyEnv.every(k => key(k))) {
    skipped.push(`${target.name} (no ${target.keyEnv.join(' / ')})`)
    continue
  }
  const chat = onlyModel ? (target.embeddings.includes(onlyModel) ? [] : [onlyModel]) : target.chat
  const embeddings = onlyModel ? target.embeddings.filter(m => m === onlyModel) : target.embeddings
  // Models of one provider run in sequence (rate limits); providers run side by side.
  jobs.push(
    (async () => {
      for (const model of chat) rows.push(await chatRow(target, model))
      for (const model of embeddings) rows.push(await embeddingsRow(target, model))
    })()
  )
}
await Promise.all(jobs)
rows.sort((a, b) => a.target.localeCompare(b.target) || a.kind.localeCompare(b.kind))

if (asJson) {
  console.log(JSON.stringify({ rows, skipped }, null, 2))
} else {
  for (const r of rows) {
    const status = r.ok ? '✔' : '✘'
    const cost = r.costUsd === null ? '' : ` $${r.costUsd.toFixed(4)}`
    const checks =
      r.kind === 'chat'
        ? `tool loop: ${r.toolLoop} · thinking off: ${r.thinkingOff} · levels: ${r.levels}`
        : `embed: ${r.embed}`
    // A 400 behind a check that still passed was recovered: the traits misjudged the model.
    const passed =
      r.kind === 'chat'
        ? r.toolLoop === 'ok' && r.thinkingOff === 'ok' && !r.levels?.startsWith('FAIL')
        : true
    const trait =
      r.recovered400s && passed ? ` · TRAIT MISJUDGED (${r.recovered400s}× 400 recovered)` : ''
    console.log(`${status} ${r.target} ${r.model} — ${checks} · priced: ${r.priced}${trait}${cost}`)
  }
  for (const s of skipped) console.log(`– skipped ${s}`)
  const total = rows.reduce((sum, r) => sum + (r.costUsd ?? 0), 0)
  console.log(`\n${rows.filter(r => r.ok).length}/${rows.length} ok · about $${total.toFixed(3)}`)
}
process.exit(rows.every(r => r.ok) ? 0 : 1)
