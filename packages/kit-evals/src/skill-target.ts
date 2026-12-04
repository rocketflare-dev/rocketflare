/**
 * The skill target: one case → one model answer given a coding-agent SKILL (`.claude/skills/<name>/
 * SKILL.md`) as its instructions, with the repository documents that skill sends the agent to read.
 * A skill is prose a coding agent follows, not an app route, so there is no route to drive: the
 * eval measures whether the skill's TEXT steers a model to the right answer, and a skill edit that
 * blurs a rule shows up as a lower score.
 *
 * The model resolves through the kit's own resolver on prompt key `chat` (the platform key, the
 * `--provider` row, `--model` as an `agent_models` pin), in a tenant of its own per case, and the
 * call is costed in `ai_usage` under feature `evals.skill` and traced as `invoke_agent
 * evals-skill`, so `pnpm eval`'s table reads the same as for every other suite.
 *
 * The case's `context` documents (the app as it stands, what `pnpm plugin list --available`
 * printed) are given in the user turn, because the model cannot run commands here. `task` says
 * which part of the skill to answer and how to end, so a deterministic judge can read the answer.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveChat } from '@rocketflare/kit-ai/models/internal/resolve'
import { traceChatClient } from '@rocketflare/kit-ai/models/internal/tracing'
import { agentModels } from '@rocketflare/kit-ai/schema'
import { recordUsage } from '@rocketflare/kit-ai/spend/usage'
import type { EvalCase } from '@rocketflare/kit-contracts/ai/evals'
import { withEvalScope } from '@rocketflare/kit-core/observability/internal/context'
import { databaseSpanStore } from '@rocketflare/kit-core/observability/internal/span-store'
import { tracerFor, withAgentTrace } from '@rocketflare/kit-core/observability/internal/tracing'
import { createTestTenant } from '@rocketflare/kit-testkit/fixtures/auth'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { createHarness, type Harness } from 'vitest-evals'
import { EVAL_MODEL, EVAL_PROVIDER, evalConfig, evalWorkerEnv } from './env'
import { evalDb } from './fixtures'
import { useProvider } from './providers'
import { promptHash, tenantSpend } from './spend'

export const SKILL_FEATURE = 'evals.skill'
const PROMPT_KEY = 'chat'

/** The repository root: `packages/kit-evals/src/` is three levels down. */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

/** A document the skill reads: a whole file, or one `## ` section of it (by its heading's start). */
export interface SkillDoc {
  path: string
  section?: string
}

/** The text after a leading `---` front-matter block. */
export function stripFrontMatter(text: string): string {
  const m = /^---\n[\s\S]*?\n---\n/.exec(text)
  return m ? text.slice(m[0].length) : text
}

/** One `## ` section of a markdown file, from its heading to the next `## `. Throws when absent. */
export function markdownSection(text: string, heading: string, file = 'file'): string {
  const lines = text.split('\n')
  const start = lines.findIndex(l => l.startsWith(`## ${heading}`))
  if (start < 0) throw new Error(`${file}: no "## ${heading}" section`)
  const end = lines.findIndex((l, i) => i > start && l.startsWith('## '))
  return lines
    .slice(start, end < 0 ? undefined : end)
    .join('\n')
    .trim()
}

/**
 * The system prompt: the skill's body, then each document it points at, each under its path. Read
 * from disk at run time, so an eval always grades the skill as it stands in this checkout.
 */
export function skillPrompt(skill: string, docs: readonly SkillDoc[], root = REPO_ROOT): string {
  const file = `.claude/skills/${skill}/SKILL.md`
  const body = stripFrontMatter(readFileSync(path.join(root, file), 'utf8')).trim()
  const attached = docs.map(doc => {
    const text = readFileSync(path.join(root, doc.path), 'utf8')
    const content = doc.section ? markdownSection(text, doc.section, doc.path) : text.trim()
    const label = doc.section ? `${doc.path} (## ${doc.section})` : doc.path
    return `<document path="${label}">\n${content}\n</document>`
  })
  return [
    `You are a coding agent working in a copy of the Rocketflare kit. The user has invoked the project skill \`${skill}\`; its instructions follow, then the repository documents it tells you to read.`,
    `<skill name="${skill}">\n${body}\n</skill>`,
    ...attached,
  ].join('\n\n')
}

/** The user turn: the case's documents (what the agent would have looked at), then the request. */
export function skillUserTurn(evalCase: EvalCase, task: string): string {
  if (typeof evalCase.input !== 'string') {
    throw new Error(`case ${evalCase.id}: a skill case's input is the user's request (a string)`)
  }
  const context = evalCase.context
    .map(d => `<context title="${d.title}">\n${d.text}\n</context>`)
    .join('\n\n')
  return [context, `The user's request: ${evalCase.input}`, task].filter(Boolean).join('\n\n')
}

export interface SkillHarnessOptions {
  /** The skill's directory name under `.claude/skills/`. */
  skill: string
  /** What the skill sends the agent to read, attached after it. */
  docs?: readonly SkillDoc[]
  /** Which step to answer, and the line the answer ends with. */
  task: string
  maxTokens?: number
}

export function skillHarness(options: SkillHarnessOptions): Harness<EvalCase, string> {
  return createHarness<EvalCase, string>({
    name: `rocketflare-skill · ${options.skill}`,
    run: async ({ input: evalCase }) => {
      const system = skillPrompt(options.skill, options.docs ?? [])
      const prompt = skillUserTurn(evalCase, options.task)
      const db = evalDb()
      const env = evalWorkerEnv()
      const cfg = evalConfig(env)
      const tenant = await createTestTenant(db, { name: 'Eval skill' })
      await useProvider(db, cfg, tenant.id, EVAL_PROVIDER, EVAL_MODEL)
      if (EVAL_MODEL) {
        await db
          .insert(agentModels)
          .values({ tenantId: tenant.id, promptKey: PROMPT_KEY, model: EVAL_MODEL })
      }
      const resolved = await resolveChat(db, cfg, testPlatform(env), tenant.id, {
        promptKey: PROMPT_KEY,
      })
      const tracer = tracerFor(cfg, { store: databaseSpanStore(db) })
      const started = Date.now()
      const result = await withEvalScope(() =>
        withAgentTrace(
          'evals-skill',
          {
            tracer,
            tenantId: tenant.id,
            tags: ['eval', 'skill', options.skill],
            metadata: { model: resolved.model },
          },
          trace =>
            traceChatClient(
              resolved.client,
              trace,
              { provider: resolved.provider },
              tracer
            ).complete({
              model: resolved.model,
              maxTokens: options.maxTokens ?? 1500,
              system,
              messages: [{ role: 'user', content: prompt }],
            })
        )
      )
      const totalMs = Date.now() - started
      await tracer.flush()
      await recordUsage(db, {
        tenantId: tenant.id,
        feature: SKILL_FEATURE,
        provider: resolved.provider,
        model: result.model,
        usage: result.usage,
      })
      const output = result.content
        .map(block => (block.type === 'text' ? block.text : ''))
        .join('')
        .trim()
      return {
        output,
        messages: [
          { role: 'user', content: prompt },
          { role: 'assistant', content: output },
        ],
        usage: {
          provider: resolved.provider,
          model: result.model,
          ...(await tenantSpend(db, tenant.id)),
        },
        timings: { totalMs },
        artifacts: {
          skill: options.skill,
          promptKey: PROMPT_KEY,
          // The skill and its documents ARE the prompt: `--compare` groups runs by this hash, so a
          // skill edit reads as a prompt change.
          promptHash: promptHash(system),
        },
      }
    },
  })
}
