// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/services/agents/examples/summarize-text.ts`. Do not edit: it is written from the kit's own file.
/**
 * `summarize-text` — the single-call example agent, shaped like the simplest real
 * definition: exclusive per tenant, a precheck, ONE terminal tool (`submit_summary`) forced through
 * `callStructuredTool`, output persisted by the runtime, usage ledgered by the runtime's meter under
 * `feature: 'agent:summarize-text'` (the agent writes no usage row itself). Emits `step` and `text`
 * events — the model call's own row (model, tokens, the answer's shape) the runtime records — and
 * polls for cancellation before and after the model call. With `input.index: true` it also stores
 * the summary as a searchable document through `ingestText` — the reason retrieval is never dead
 * code — wrapped in `ctx.once` so a retried attempt replays the recorded document instead
 * of indexing a second copy. Copy this file to start a real agent. Because it ingests, the example
 * requires the knowledge base: removing `feature-knowledge` removes it too.
 *
 * It is also the simplest **human-in-the-loop** example, and deliberately uses
 * `ctx.interrupt` rather than a gated tool. This agent has no tool loop — it is one
 * `callStructuredTool`, and the write is straight-line code — so `Tool.requiresApproval` has
 * nothing to attach to. Bolting a loop onto the file every adopter copies, purely to demonstrate a
 * flag, would make the simplest agent the most complicated one. The contrast is the lesson:
 *
 * | The write is… | Ask with |
 * |---|---|
 * | straight-line code the agent runs itself | `ctx.interrupt({ key, spec })` — here |
 * | a tool the MODEL decides to call | `Tool.requiresApproval` — `research-topic` |
 *
 * Both park the same way and resume the same way; only who decided to do the thing differs.
 */

import type { AgentDefinition } from '@rocketflare/kit-agents/definition'
import { ingestText } from '@rocketflare/kit-ai/knowledge/documents/ingest'
import { callStructuredTool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import { approvalPayloadSchema } from '@rocketflare/kit-contracts/ai/interrupts'
import type { PromptDefinition } from '@rocketflare/kit-contracts/ai/prompts'
import { z } from 'zod'
import {
  type SummarizeTextInput,
  type SummarizeTextOutput,
  summarizeTextInputSchema,
  summarizeTextOutputSchema,
} from '../../../../../../shared/ai/agents'

/**
 * The agent's system prompt (`meta.promptKey`), an entry of the app's prompt registry that an
 * organisation may override in Settings → Prompts. `../registry.ts` registers it (`AGENT_PROMPTS`).
 */
const SUMMARIZE_TEXT_DEFAULT = `You are a summarisation agent inside {{appName}}, working for {{tenantName}}.

Read the text the user provides and call the \`submit_summary\` tool exactly once with:
- \`summary\`: a faithful summary in the requested style ({{style}}) — no new facts, no opinions;
- \`keyPoints\`: the 3–8 most important points as short, self-contained sentences.

Keep the author's terminology. If the text is too short to summarise, return it verbatim as the
summary with a single key point. Never call any other tool and never answer in prose.`

export const summarizeTextPrompt = {
  key: 'summarize-text',
  title: 'Summarize text (example agent)',
  description:
    'System prompt for the `summarize-text` agent run (one forced `submit_summary` tool call).',
  variables: ['appName', 'tenantName', 'style'],
  defaultText: SUMMARIZE_TEXT_DEFAULT,
} as const satisfies PromptDefinition

export const SUBMIT_SUMMARY_TOOL = 'submit_summary'

/** Longest subject an indexed summary's title carries, before the "Summary: " prefix. */
export const SUMMARY_TITLE_MAX_CHARS = 80

/** Markdown decoration a first line may carry: heading marks, list bullets, emphasis. */
function plainLine(line: string): string {
  return line
    .replace(/^\s{0,3}(#{1,6}\s+|[-*+•]\s+|>\s*)/, '')
    .replace(/[*_`]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max - 1)
  const space = cut.lastIndexOf(' ')
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.–—-]+$/, '')}…`
}

/**
 * The title an indexed summary is stored, searched and CITED under — "Summary: <what it is
 * about>", never a timestamp nobody can tell apart from the next one (the document's own
 * `createdAt` already says when). The subject is the text's heading when it opens with one, else
 * its first sentence, else the summary's; clipped at a word to `SUMMARY_TITLE_MAX_CHARS`.
 */
export function summaryDocumentTitle(text: string, summary: string): string {
  const firstSentence = (value: string) => {
    const line = plainLine(value.split('\n').find(l => l.trim()) ?? '')
    return line.match(/^(.+?)[.!?](\s|$)/)?.[1] ?? line
  }
  const opening = text.split('\n').find(l => l.trim()) ?? ''
  const heading = /^\s{0,3}#{1,6}\s/.test(opening) ? plainLine(opening) : ''
  const subject = heading || firstSentence(text) || firstSentence(summary)
  return subject ? `Summary: ${clip(subject, SUMMARY_TITLE_MAX_CHARS)}` : 'Summary'
}

/** What the model returns — the `documentId` is added by the agent, not the model. */
const submitSummarySchema = z.object({
  summary: z.string().min(1).describe('The summary, in the requested style.'),
  keyPoints: z
    .array(z.string().min(1))
    .min(1)
    .max(20)
    .describe('The most important points as short, self-contained sentences.'),
})

export const summarizeTextAgent: AgentDefinition<SummarizeTextInput, SummarizeTextOutput> = {
  meta: {
    key: 'summarize-text',
    title: 'Summarize text',
    description:
      'Summarises a block of text into a summary and key points with one forced tool call; optionally indexes the result for search.',
    inputSchema: summarizeTextInputSchema,
    outputSchema: summarizeTextOutputSchema,
    promptKey: 'summarize-text',
    exclusive: true,
  },

  async run(ctx) {
    const { input } = ctx

    // Precheck — defence in depth behind the route's schema validation.
    await ctx.step('precheck', 'Checking the input', 'running')
    const text = input.text.trim()
    if (!text) throw new Error('Nothing to summarise: the text is empty')
    await ctx.step('precheck', 'Checking the input', 'done', `${text.length} characters`)
    await ctx.checkCancelled()

    // One forced tool call. `callStructuredTool` re-asks once on invalid input.
    //
    // The whole phase sits inside `ctx.once` because a run that PARKS on the approval below
    // re-enters `run()` from the top when a person answers — possibly days later. Tokens are a side
    // effect like any other, so without this the summary is paid for twice and the timeline shows
    // the phase twice. The recorded value is jsonb, which is exactly what this returns.
    const result = await ctx.once('summary', async () => {
      await ctx.step('summarize', 'Summarising', 'running')
      const system = await ctx.prompt({ style: input.style })
      // No `tool.start`/`tool.end` of our own: the runtime records this call inside the step.
      const summary = await callStructuredTool(ctx.chat.client, {
        model: ctx.chat.model,
        maxTokens: ctx.chat.maxOutputTokens,
        system,
        messages: [{ role: 'user', content: `Summarise the following text:\n\n${text}` }],
        tool: {
          name: SUBMIT_SUMMARY_TOOL,
          description: 'Submit the summary and its key points. Call exactly once.',
          schema: submitSummarySchema,
        },
      })
      await ctx.emit({ type: 'text', data: { text: summary.summary } })
      await ctx.step('summarize', 'Summarising', 'done', `${summary.keyPoints.length} key points`)
      // Recorded BEFORE the ask below, deliberately: the person being asked whether to index this
      // is being asked about something they have to be able to read first. It sits inside the
      // `once` with the rest of the phase, so the re-entered attempt neither rewrites the artifact
      // nor adds a second `artifact` row to the timeline.
      await ctx.artifact({
        key: 'summary',
        title: 'Summary',
        data: {
          kind: 'markdown',
          markdown: [summary.summary, ...summary.keyPoints.map(point => `- ${point}`)].join('\n\n'),
        },
      })
      return summary
    })
    await ctx.checkCancelled()

    const output: SummarizeTextOutput = { summary: result.summary, keyPoints: result.keyPoints }

    if (input.index) {
      // The human-in-the-loop line. Three things about it are load-bearing:
      //
      // 1. `key` is OURS and is stable across attempts. The resumed `execute` step re-enters
      //    `run()` from the top and reaches this line again; `UNIQUE (run_id, key)` is what makes
      //    the second call find the ANSWER instead of asking a second time, forever.
      // 2. Everything after it is on the far side of a park that may last days and a Worker
      //    deploy. That is why the write below is already behind `ctx.once` — the same rule as
      //    any retry, for the same reason.
      // 3. A declined `approval` does not return here at all: the default rejection is
      //    `cancel_run`, so `ctx.interrupt` throws `InterruptDeclinedError` and the runtime
      //    settles the run `cancelled` with `error` NULL. A refusal is a status, not a fault.
      const approval = await ctx.interrupt({
        key: 'approve-index',
        spec: {
          kind: 'approval',
          title: 'Index this summary?',
          message:
            'Add this summary to the knowledge base as a searchable document? It becomes findable in Search and readable by every agent in this workspace.',
          confirmLabel: 'Index it',
          rejectLabel: 'Cancel the run',
        },
      })
      const note = approvalPayloadSchema.safeParse(approval.payload)
      await ctx.step(
        'index',
        'Indexing the summary for search',
        'running',
        note.success && note.data.note ? `approved: ${note.data.note}` : 'approved'
      )
      // `ctx.once` is why a retried run cannot leave two copies of this summary in the knowledge
      // base: an `execute` retry re-enters `run()` from the top, and `ingestText` is a write. The
      // recorded value is jsonb, so this returns the ids and scalars the step needs — never the row.
      const document = await ctx.once('index-summary', async () => {
        const { document: row } = await ingestText(
          ctx.db,
          ctx.cfg,
          ctx.platform,
          {
            tenantId: ctx.tenantId,
            userId: ctx.userId,
            title: summaryDocumentTitle(text, result.summary),
            text: [result.summary, ...result.keyPoints.map(p => `- ${p}`)].join('\n\n'),
            source: 'agent:summarize-text',
          },
          { units: ctx.units, contracts: ctx.contracts, jobs: ctx.platform.jobs }
        )
        return {
          id: row.id,
          status: row.status,
          chunkCount: row.chunkCount,
          error: row.error ?? null,
        }
      })
      output.documentId = document.id
      await ctx.artifact({
        key: 'summary-document',
        title: 'Indexed document',
        description: 'The summary, stored in the knowledge base.',
        data: { kind: 'document', documentId: document.id },
      })
      await ctx.step(
        'index',
        'Indexing the summary for search',
        document.status === 'failed' ? 'error' : 'done',
        document.status === 'failed'
          ? (document.error ?? 'indexing failed')
          : `${document.chunkCount} chunks`
      )
    }
    return output
  },
}
