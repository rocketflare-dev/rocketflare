/**
 * kit-agents' config slice: what a run may spend, how many may be active per tenant, how long a
 * parked run waits, and how long its transcript and the audit record are kept.
 *
 * The app composes it in its `src/config.ts`. `AgentsConfig` is this slice's keys and those of the
 * packages below it: what a kit-agents function reads.
 */

import type { AiConfig } from '@rocketflare/kit-ai/config'
import { configSlice, type SliceConfig } from '@rocketflare/kit-core/config/build'
import {
  optionalBoolean,
  optionalCap,
  optionalPositiveInt,
} from '@rocketflare/kit-core/config/internal/vars'
import { z } from 'zod'

export const agentsConfig = configSlice({
  /**
   * Days a SETTLED agent run keeps its tool-loop journal (`agent_run_turns` — every model turn and
   * tool result), which is what a strict replay answers from. Runs, events and decisions are kept.
   */
  AGENT_TRANSCRIPT_RETENTION_DAYS: optionalPositiveInt(30),
  /**
   * Days the agent audit record (`audit_events`: each run, decision, tool call, approval and admin
   * governance change) is kept — 190 by default, past the six months EU AI Act Art. 26(6) asks a
   * deployer to keep logs. Separate from the transcript above, which goes much sooner.
   */
  AGENT_AUDIT_RETENTION_DAYS: optionalPositiveInt(190),
  /**
   * `true` keeps a tool call's ARGUMENTS in the audit record (secrets redacted). Off by default:
   * the record holds a SHA-256 digest of them, which keeps personal data out of a six-month store.
   */
  AGENT_AUDIT_FULL_ARGS: optionalBoolean(false),
  /**
   * Runs one tenant may have queued, running or parked at once, across every agent. The
   * 51st enqueue is a 429 `agent_runs_limit`. A soft cap — counted, then inserted — so a burst of
   * simultaneous requests can overshoot it by a few; it exists to stop a runaway loop or a
   * mistaken batch, not to meter.
   */
  AGENT_MAX_ACTIVE_RUNS_PER_TENANT: optionalPositiveInt(50),
  /**
   * What one run may spend — tokens (input, output and prompt-cache reads and writes, every call
   * and decision) and USD. Unset = no cap. An agent's `meta.budget` overrides either. Checked before
   * every metered call; a run over it fails with event code `agent_budget_exceeded`, and so does a
   * chat call on a model with no known price while a cost cap applies.
   */
  AGENT_RUN_MAX_TOKENS: optionalCap('int'),
  AGENT_RUN_MAX_COST_USD: optionalCap('number'),
  /**
   * Issue #17: how long a run parked on a human question waits before it expires. Consumed
   * VERBATIM as the `timeout` of `step.waitForEvent`, so it must be a duration string Cloudflare
   * Workflows accepts ("168 hours", "30 minutes", "7 days") — not a number of seconds.
   *
   * Workflows allows 1 second to 365 days here and a `waiting` instance does not count toward
   * concurrency, so parking really is free. The real bound is **instance retention**: 30 days on
   * Workers Paid but only 3 days on Free, and a run parked past retention loses its instance, so
   * `waitForEvent` never fires and only the read-path expiry sweep recovers it. Keep this under
   * 3 days if you are not on Workers Paid.
   */
  AGENT_INTERRUPT_TIMEOUT: z.string().min(1).default('168 hours'),
})

/** This slice's keys alone, as they parse. */
export type AgentsSliceConfig = SliceConfig<typeof agentsConfig>

/** What a kit-agents function reads: this slice and the slices of the packages below it. */
export type AgentsConfig = AiConfig & AgentsSliceConfig
