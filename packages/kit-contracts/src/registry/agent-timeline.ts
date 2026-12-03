/**
 * The run inspector's contract, the generic half: `GET /api/agents/runs/:id/timeline`, read by
 * The CLI's `agents inspect <runId>` and the admin run-timeline page.
 *
 * One chronological list built from every record a run leaves — events, model turns and tool
 * calls, `ctx.once` effects, decisions, asks, child runs — plus what the timeline cannot show as a
 * row: the versions it ran under, and its spend against its budget (its own, and with every
 * child's included, which is what the budget meters).
 *
 * The timeline itself (`agentRunTimelineSchema`) embeds the run and its children's agent keys, so
 * it is built by `buildAgentContracts` (`./agents.ts`) from these parts;
 * `packages/shared/src/ai/agent-timeline.ts` re-exports the app's.
 */
import { z } from 'zod'

export const AGENT_TIMELINE_ENTRY_KINDS = [
  'event',
  'turn',
  'tool',
  'effect',
  'decision',
  'interrupt',
  'child',
] as const
export type AgentTimelineEntryKind = (typeof AGENT_TIMELINE_ENTRY_KINDS)[number]

export const agentTimelineEntrySchema = z.object({
  at: z.coerce.date(),
  kind: z.enum(AGENT_TIMELINE_ENTRY_KINDS),
  /** One line a person reads: `status running`, `turn 2 (research)`, `once search`… */
  label: z.string(),
  /** The id or key the entry points at — a child's run id, an ask's id, an effect's key. */
  ref: z.string().nullable().default(null),
  /** The record itself, trimmed: an event's data, a tool's result, an ask's answer. */
  detail: z.unknown().optional(),
})
export type AgentTimelineEntry = z.infer<typeof agentTimelineEntrySchema>

/**
 * What a run (or a run and every run it spawned) spent — a part of the timeline for its builder,
 * not a contract of its own (`packages/shared/src/ai/agent-timeline.ts` does not re-export it).
 */
export const agentTimelineSpendSchema = z.object({
  calls: z.number().int().nonnegative(),
  tokens: z.number().int().nonnegative(),
  costUsd: z.number().nonnegative(),
})
