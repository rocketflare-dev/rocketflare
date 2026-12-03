/**
 * The figures and words of Home's agents area (`pages/agents/HomeRuns.tsx`), pure: the chart's
 * days, the fortnight's headline against the one before, one run's meta line, and the day a bar
 * click narrows the list to.
 */
import type { HomeAgents, HomeRun } from '@rocketflare/kit-contracts/home'
import {
  type AgentRunStatus,
  agentRunStatusSchema,
} from '@rocketflare/kit-contracts/registry/agents'
import { runDuration } from '../../display/format'
import type { ChartDay } from '../shared'

export function chartDays(days: HomeAgents['days']): ChartDay[] {
  return days.map(({ date, ...values }) => ({ date, values }))
}

export const statusOf = (status: string): AgentRunStatus => {
  const parsed = agentRunStatusSchema.safeParse(status)
  return parsed.success ? parsed.data : 'failed'
}

export const dayBounds = (date: string) => {
  const since = new Date(`${date}T00:00:00.000Z`)
  return {
    since: since.toISOString(),
    until: new Date(since.getTime() + 86_400_000).toISOString(),
  }
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** The fortnight in figures, compared with the one before. Pure. */
export function runHeadline(agents: Pick<HomeAgents, 'days' | 'previous'>) {
  const runs = agents.days.reduce((n, d) => n + d.succeeded + d.failed + d.cancelled + d.active, 0)
  const succeeded = agents.days.reduce((n, d) => n + d.succeeded, 0)
  const failed = agents.days.reduce((n, d) => n + d.failed, 0)
  const settled = runs - agents.days.reduce((n, d) => n + d.active, 0)
  const successRate = settled > 0 ? Math.round((succeeded / settled) * 100) : null
  const delta = runs - agents.previous.runs
  const span = agents.days.length
  const change =
    agents.previous.runs === 0 && runs > 0
      ? `none in the ${span} days before`
      : delta === 0
        ? `the same as the ${span} days before`
        : `${Math.abs(delta)} ${delta > 0 ? 'more' : 'fewer'} than the ${span} days before`
  return { runs, failed, successRate, delta, change }
}

/** "21 runs in 14 days · 81% succeeded · 3 failed · 4 more than the 14 days before". Pure. */
export function runSummary(headline: ReturnType<typeof runHeadline>, span: number): string {
  return [
    `${plural(headline.runs, 'run')} in ${span} days`,
    headline.successRate === null ? null : `${headline.successRate}% succeeded`,
    headline.failed > 0 ? `${headline.failed} failed` : null,
    headline.change,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** "Olivia · 52s · 1.2k tokens · $0.004": what a settled run took. Pure. */
export function runMeta(run: HomeRun): string {
  const parts = [
    run.requestedBy?.name.split(/\s+/)[0] ?? null,
    runDuration(run),
    run.tokens === null
      ? null
      : run.tokens >= 1000
        ? `${(run.tokens / 1000).toFixed(1)}k tokens`
        : `${run.tokens} tokens`,
    run.costUsd === null || run.costUsd === 0
      ? null
      : run.costUsd < 0.01
        ? `$${run.costUsd.toFixed(3)}`
        : `$${run.costUsd.toFixed(2)}`,
  ]
  return parts.filter(Boolean).join(' · ')
}
