/**
 * What this run actually did — **and an honest gap where the money should be**.
 *
 * `ai_usage` gains a nullable run reference in this release but nothing populates it yet, so there
 * is no truthful per-run cost to show. The tab therefore reports what the rows genuinely know —
 * attempts, stages, tool calls, retries, wall-clock, per-tool totals — and **says in words** that
 * model cost is not attributed per run in this deployment, rather than rendering a `$0.00` that
 * reads as "this was free". That is the `unpricedTurns` honesty rule from the chat inspector,
 * copied across: a figure that leaves something out has to say so, or it is not a figure.
 *
 * It is also where the run's TIMESTAMPS live (requested, started, finished, by whom). They were
 * four rows of chrome in the header above the fold; this panel is already the answer to "what did
 * this run actually do", so they belong in the same list rather than in a second one nobody reads.
 */

import {
  humaniseToolName,
  type RunWorkStats,
} from '@rocketflare/kit-ui/components/agents/timeline/timelineModel'
import { Row, Section } from '@rocketflare/kit-ui/components/chat/StatRows'
import { formatDateTime, formatDuration, runDuration } from '@rocketflare/kit-ui/display/format'
import type { AgentRun } from '@rocketflare/shared/ai/agents'
import { Link } from 'react-router'

export function RunUsageTab({
  run,
  stats,
  requestedBy,
  waitedMs = 0,
}: {
  run: AgentRun
  stats: RunWorkStats
  /** Time parked awaiting input (`runWaitMs`). */
  waitedMs?: number
  /** "you" / "system" / a short id — the row carries only a user id (no name resolution yet). */
  requestedBy: string
}) {
  const elapsed =
    runDuration(run) ??
    (run.startedAt ? formatDuration(Date.now() - run.startedAt.getTime()) : null)

  return (
    <div className="surface-panel p-0 overflow-hidden">
      <Section title="This run">
        <Row label="Status" value={run.status} />
        <Row label="Requested" value={formatDateTime(run.createdAt)} />
        <Row label="Requested by" value={requestedBy} />
        <Row label="Started" value={formatDateTime(run.startedAt)} />
        <Row label="Finished" value={formatDateTime(run.finishedAt)} />
        <Row label="Attempts" value={String(run.attempt)} />
        <Row label="Wall clock" value={elapsed ?? '—'} hint="Started to finished, not CPU." />
        {waitedMs >= 1000 && (
          <Row
            label="Waiting for input"
            value={formatDuration(waitedMs)}
            hint="Part of the wall clock spent parked on a question."
          />
        )}
        <Row label="Stages" value={String(stats.steps)} />
        <Row label="Model turns" value={String(stats.textTurns)} hint="Replies the model wrote." />
        {stats.modelCalls > 0 && (
          <Row
            label="Model calls"
            value={`${stats.modelCalls} · ${stats.inputTokens.toLocaleString()} in · ${stats.outputTokens.toLocaleString()} out`}
            hint={
              stats.failedModelCalls > 0
                ? `${stats.failedModelCalls} failed.`
                : 'Tokens of the calls that answered.'
            }
          />
        )}
      </Section>
      <Section title="Tools">
        <Row label="Calls" value={String(stats.toolCalls)} />
        {stats.failedToolCalls > 0 && (
          <Row label="Failed calls" value={String(stats.failedToolCalls)} />
        )}
        {stats.tools.map(tool => (
          <Row
            key={tool.name}
            label={humaniseToolName(tool.name)}
            value={`${tool.calls}${tool.totalMs === null ? '' : ` · ${formatDuration(tool.totalMs)}`}`}
            hint={
              [
                tool.failed > 0 && `${tool.failed} failed.`,
                tool.totalMs === null && 'One call never reported an end.',
              ]
                .filter(Boolean)
                .join(' ') || undefined
            }
          />
        ))}
        {stats.loadedUnused.length > 0 && (
          <Row
            label="Loaded, not used"
            value={String(stats.loadedUnused.length)}
            hint={stats.loadedUnused.map(humaniseToolName).join(', ')}
          />
        )}
      </Section>
      <Section title="Interventions">
        <Row label="Questions asked" value={String(stats.asks)} />
        <Row label="Notes sent" value={String(stats.steeringNotes)} />
        <Row label="Artifacts" value={String(stats.artifacts)} />
        {stats.decisions > 0 && (
          <Row
            label="Decisions"
            value={`${stats.decisions} · ${stats.questions} question${stats.questions === 1 ? '' : 's'}`}
          />
        )}
        <Row label="Errors" value={String(stats.errors)} />
        <Row label="Retries" value={String(stats.retries)} />
      </Section>
      <section className="px-3 py-2">
        <h3 className="text-xs font-semibold mb-1">Model cost</h3>
        <p className="text-xs text-secondary">
          Not attributed per run in this deployment: <code>ai_usage</code> records every model call
          against the tenant and the feature, not the run. The tenant-wide ledger is on{' '}
          <Link to="/settings?tab=usage" className="link">
            Settings → Usage
          </Link>
          .
        </p>
      </section>
    </div>
  )
}
