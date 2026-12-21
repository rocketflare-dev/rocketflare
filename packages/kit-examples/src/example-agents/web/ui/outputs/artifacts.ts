/**
 * The Artifacts tab's FALLBACK for a run whose table rows are empty (`AgentOutput.artifacts`):
 * artifacts derived from the output the agent already returns. Both agents here call
 * `ctx.artifact()` for these, so a run of theirs has them from the table; this is the pattern for
 * an agent that declares none. Plain functions, no component: `../index.ts` hands them to the
 * registry eagerly, beside the lazy views.
 */
import type { AgentArtifact } from '@rocketflare/kit-contracts/ai/artifacts'
import type {
  ResearchTopicOutput,
  SummarizeTextOutput,
} from '@rocketflare/kit-examples/example-agents/shared'

/** Shaped like table rows but never stored: `id` is synthesised from the run, for stable keys. */
const rowOf = (runId: string) => {
  const at = new Date(0)
  return { tenantId: runId, runId, description: null, createdAt: at, updatedAt: at }
}

export function summarizeTextArtifacts(
  output: SummarizeTextOutput,
  runId: string
): AgentArtifact[] {
  const base = rowOf(runId)
  const derived: AgentArtifact[] = [
    {
      ...base,
      id: `${runId}:summary`,
      key: 'summary',
      kind: 'markdown',
      title: 'Summary',
      data: { kind: 'markdown', markdown: output.summary },
    },
  ]
  if (output.documentId) {
    derived.push({
      ...base,
      id: `${runId}:document`,
      key: 'document',
      kind: 'document',
      title: 'Indexed document',
      data: { kind: 'document', documentId: output.documentId },
    })
  }
  return derived
}

export function researchTopicArtifacts(
  output: ResearchTopicOutput,
  runId: string
): AgentArtifact[] {
  return [
    {
      ...rowOf(runId),
      id: `${runId}:answer`,
      key: 'answer',
      kind: 'markdown',
      title: 'Answer',
      data: { kind: 'markdown', markdown: output.answer },
    },
  ]
}
