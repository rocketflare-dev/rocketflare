/**
 * What an eval run is configured with. `scripts/eval.mjs` loads `apps/web/.env.test` (the
 * test database on :5433) and the AI keys from the web app's `.dev.vars` into `process.env`, plus the
 * flags as `EVAL_*`; this module reads them once.
 *
 * Models resolve through the app's own resolver, so a suite exercises the same chain production
 * does: the platform `ANTHROPIC_API_KEY`, pinned per prompt key through `agent_models` when
 * `--model` is given. Without a key there is nothing to evaluate, and every suite SKIPS with the
 * reason instead of failing — `createTestEnv` would otherwise hand the resolver the test `AI` stub,
 * which answers chat with canned text and would score as a real (and terrible) model.
 * `--provider fireworks|gemini` puts the target on a tenant `ai_configs` row instead
 * (`providers.ts`); `--judge-provider` does the same for the judge.
 */
import type { ModelRuntime } from '@rocketflare/kit-core/platform/types'
import {
  createTestEnv,
  type TestEnv,
  withWorkersAi,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { testApp } from '@rocketflare/kit-testkit/fixtures/test-app'
import { evalProvider, evalReranker } from './providers'

export const EVAL_MODEL = process.env.EVAL_MODEL || undefined
export const EVAL_JUDGE_MODEL = process.env.EVAL_JUDGE_MODEL || undefined
/** `--provider` / `--judge-provider`: `anthropic` (default, the platform key), `fireworks`, `openai`, `gemini`. */
export const EVAL_PROVIDER = evalProvider(process.env.EVAL_PROVIDER)
export const EVAL_JUDGE_PROVIDER = evalProvider(process.env.EVAL_JUDGE_PROVIDER)
/**
 * `--rerank none|fireworks`: which reranker knowledge search uses. `none` (the default) searches
 * with `rerank: false`, because the test `AI` stub answers reranks in fused order and would only
 * add noise; `fireworks` writes a tenant `rerank` row (`useRerank`) on FIREWORKS_API_KEY.
 */
export const EVAL_RERANK = evalReranker(process.env.EVAL_RERANK)
/**
 * `--context`: the corpus tenant gets the `knowledge-context` flag and every document's passages
 * are contextualised (`contextualizeDocument`, the target model on prompt key `knowledge-context`)
 * before any case runs — so a retrieval run with and without it compares contextual prefixes and
 * nothing else. Costs one model call per passage, once per process.
 */
export const EVAL_CONTEXT = process.env.EVAL_CONTEXT === '1'
/**
 * `EVAL_TENANT=<slug>`: each case joins that EXISTING tenant as a new owner instead of creating
 * one (`caseWorld`), so a suite can run over real rows in a local copy of a database. Unset = a
 * fresh tenant per case.
 */
export const EVAL_TENANT = process.env.EVAL_TENANT || undefined

/** Why suites cannot run here, or null when both the target's and the judge's models resolve. */
export function evalSkipReason(): string | null {
  for (const provider of new Set([EVAL_PROVIDER, EVAL_JUDGE_PROVIDER])) {
    if (!process.env[provider.keyEnv]) {
      return `no ${provider.keyEnv} in apps/web/.dev.vars — the ${provider.name} provider needs it (see .claude/skills/rf-evals/reference.md)`
    }
  }
  return null
}

let warned = false

/** `describeEval({ skipIf: skipEvals })` — says WHY once per file, rather than skipping in silence. */
export function skipEvals(): boolean {
  const reason = evalSkipReason()
  if (reason && !warned) {
    warned = true
    console.warn(`evals skipped: ${reason}`)
  }
  return reason !== null
}

/**
 * The Worker env a target runs against: the test bindings, with the real keys `createTestEnv`
 * copies from `process.env`. With `EMBEDDINGS_API_KEY` the `AI` stub is dropped so retrieval embeds
 * for real; without it the stub's deterministic vectors apply and retrieval leans on the lexical
 * half of hybrid search — fine for the starter cases, noted in .claude/skills/rf-evals/reference.md.
 */
export function evalWorkerEnv(): TestEnv {
  // `RERANK_CANDIDATES=20 pnpm eval retrieval --rerank …` — `createTestEnv` copies only the vars it
  // names, so a tuning knob an eval compares has to be handed over here.
  const tuning = process.env.RERANK_CANDIDATES
    ? { RERANK_CANDIDATES: process.env.RERANK_CANDIDATES }
    : {}
  // The stub behind the `AI` binding answers a decision too, so Clef is used only when asked for,
  // and then for real: `PLATFORM_DECISIONS_ENGINE=clef pnpm eval …`.
  const engine = process.env.PLATFORM_DECISIONS_ENGINE === 'clef' ? 'clef' : 'chat'
  const decisions = {
    PLATFORM_DECISIONS_ENGINE: engine,
    ...(process.env.TYPESAFE_API_KEY && { TYPESAFE_API_KEY: process.env.TYPESAFE_API_KEY }),
  }
  if (EVAL_RERANK === 'workers-ai' || engine === 'clef') {
    return createTestEnv({ ...tuning, ...decisions, ...withWorkersAi(workersAiRestBinding()) })
  }
  return createTestEnv({
    ...tuning,
    ...decisions,
    ...(process.env.EMBEDDINGS_API_KEY ? { AI: undefined } : {}),
  })
}

/**
 * `--rerank workers-ai`, and Clef: a model runtime whose `run` is Workers AI's REST API — the same models,
 * reached from Node, and put in the env where the `AI` binding goes (`withWorkersAi`). Needs
 * CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN (a token with Workers AI access;
 * `.claude/skills/rf-evals/reference.md`). Only `run` exists: the eval needs nothing else from the binding.
 */
export function workersAiRestBinding(): ModelRuntime {
  const account = process.env.CLOUDFLARE_ACCOUNT_ID
  const token = process.env.CLOUDFLARE_API_TOKEN
  if (!account || !token) {
    throw new Error('Workers AI in an eval needs CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN')
  }
  const run = async (model: string, inputs: unknown) => {
    const res = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${model}`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(inputs),
      }
    )
    const body = (await res.json()) as { success?: boolean; result?: unknown; errors?: unknown }
    if (!res.ok || body.success === false) {
      throw new Error(`Workers AI ${model}: ${res.status} ${JSON.stringify(body.errors ?? body)}`)
    }
    return body.result
  }
  return { run }
}

/** The app's config over an eval env: its own loader (`kit.config`), handed in by the setup file. */
export function evalConfig(env: TestEnv = evalWorkerEnv()) {
  return testApp().kit.config(env)
}
