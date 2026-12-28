/**
 * `startAgentRun` — how a plugin starts an agent run from somewhere with no HTTP request:
 * a queue job, a cron task, an inbound email, a public webhook.
 *
 * It is the route's own handoff (`POST /api/agents/runs` → `enqueueRun`), not a second one, so
 * everything the route enforces applies here too: the input is validated against the agent's
 * `inputSchema` (400), an exclusive agent answers its active run, the tenant's active-run cap is a
 * 429 `agent_runs_limit` and its daily spend a 429 `ai_budget_exceeded`, a missing
 * run engine (`platform.runs`, the `AGENT_RUN_WORKFLOW` binding on Cloudflare) is a 503
 * `agent_runs_not_configured` before any write, and the run goes onto the engine. The caller never runs the agent. In a job those errors are throws, which
 * means retry with backoff — usually what a cap or a budget wants.
 *
 * **Pass an `idempotencyKey` from a job.** A queue delivers at least once, so the same message can
 * run twice; with a key the run id is derived from (tenant, agent, key), and the second delivery
 * gets the first one's run back (`deduplicated: true`) instead of starting another. Make the key
 * name the WORK — `receipt:<documentId>` — not the message, so a re-enqueued job is caught too.
 *
 * This module names `services/agents/**`, the agent runtime, as `./ai` does. In an app that leaves
 * the agents unit out of `src/kit.ts` (the `feature-agents` surface removed) `startAgentRun` throws
 * `AgentDirectoryMissingError`, so a plugin that starts runs declares
 * `requires.surfaces: ["feature-agents"]`.
 *
 * The runtime is reached through a FUNCTION-SCOPE `await import(...)`, for the reason `./http`'s
 * visibility methods give, and the app's agents are read off the context's own unit list
 * (`agentDirectoryOf(units)`, the directory the agents unit carries) — never from the app's
 * registry, which composes the agent table by reading the plugin barrel.
 */

import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type {
  AgentKey,
  AgentRunStatus,
  RunSubject,
} from '@rocketflare/kit-contracts/registry/agents'
import { runSubjectSchema } from '@rocketflare/kit-contracts/registry/agents'
import { writeActivity } from '@rocketflare/kit-core/activity/internal/activity-writer'
import type { EventName } from '@rocketflare/kit-core/events/internal/registry'
import type {
  AgentEventBinding,
  AgentEventTrigger,
} from '@rocketflare/kit-core/events/internal/types'
import { BadRequestError, ValidationError } from '@rocketflare/kit-core/http/errors'
import { stepRealtime } from './realtime-step'
import type { PluginContext } from './types'

export interface StartAgentRunInput {
  /** A core agent's key or one an installed plugin declared in its `SharedPlugin.agentKeys`. */
  agentKey: AgentKey
  /** The organisation the run belongs to — from the job's payload, never ambient. */
  tenantId: string
  /** Validated against the agent's `inputSchema` here, and again before `run()`. */
  input: unknown
  /**
   * At most one run EVER per (tenant, agent, key): a second call returns the first call's run,
   * whatever its status. Name the work (`receipt:<documentId>`), not the delivery.
   */
  idempotencyKey?: string
  /**
   * At most one ACTIVE run per (tenant, agent, key) — the exclusive slot, narrowed. A new run may
   * start once the previous one settles, which `idempotencyKey` never allows.
   */
  concurrencyKey?: string
  /**
   * The user the run is on behalf of — `agent_runs.requested_by_user_id`, and the requester whose
   * CURRENT access the run's tools are scoped to. Omitted, the run is system-triggered (`null`)
   * and the built-in knowledge tools read tenant-visible documents only.
   *
   * A run in the name of a person who was removed or blocked settles `cancelled`. For automatic
   * work in a STORED person's name, ask `memberCan` (`./public`) first and pass `null` once they
   * have gone, unless `null` widens the run: it opens every unit that is on, also one restricted to
   * groups, and uses the organisation's integration accounts. Keep the id for a run they asked for.
   */
  triggeredBy?: string | null
  /**
   * The record the run is about (`{ type: '<unit id>:<name>', id }`) — stored on the run, listed by
   * (`?subjectType=&subjectId=`) and nudged on each state change to the people who may see the
   * run. A label: it grants nothing. For one active run per record, also pass
   * `concurrencyKey: \`${type}:${id}\``.
   */
  subject?: RunSubject | null
}

export interface StartedAgentRun {
  runId: string
  /** `queued` for a new run; whatever the existing run's status is when `deduplicated`. */
  status: AgentRunStatus
  /**
   * The run already existed — the same `idempotencyKey`, or an active run holding the exclusive
   * slot — and `runId` is THAT run. Nothing new was started.
   */
  deduplicated: boolean
}

/** What `settleAgentRun` is handed: a route's context (`RequestCtx`) carries it. */
export interface AgentRunSettler {
  settleAgentRun(runId: string): Promise<AgentRunStatus>
}

/**
 * Settle one of this organisation's runs against the run engine NOW, rather than at the hourly
 * sweep: a `queued`/`running` run whose instance has ended (errored, terminated, complete, gone) is
 * settled as the runs read settles it (kit-agents' `settleOnRead`: the subject nudged, the settle
 * announced after the response), and an `awaiting_input` run whose every ask has expired is
 * expired. A run the engine still holds (a slow step, a park) is untouched. Answers the run's
 * status after settling.
 *
 * Whether the caller may is the unit's to decide (the record it reads); the kit refuses a run of
 * another organisation (404, as an absent one) and an agent of a unit this one neither is nor
 * `dependsOn` (403 `agent_outside_unit`, as is a core route's call: only a unit's own route
 * settles). Costs one engine status call per active run: call it for
 * a run the unit has reason to think is dead (active past its own deadline), not on every read.
 */
export function settleAgentRun(ctx: AgentRunSettler, runId: string): Promise<AgentRunStatus> {
  return ctx.settleAgentRun(runId)
}

/** A subject from trusted code, still held to the contract: a malformed one is a 400. */
function checkedSubject(subject: RunSubject): RunSubject {
  const parsed = runSubjectSchema.safeParse(subject)
  if (!parsed.success) throw new ValidationError(parsed.error.issues, 'Invalid run subject')
  return parsed.data
}

export type StartAgentRun = (input: StartAgentRunInput) => Promise<StartedAgentRun>

/**
 * Build `startAgentRun` for one background context. A started run is nudged to the tenant's open
 * tabs (awaited — there is no `waitUntil` to hang it on) and leaves an `agent_run.requested`
 * activity row, as the route does (a failure to write it is logged, never thrown); a deduplicated
 * one does neither.
 */
export function agentRunStarter({
  db,
  config,
  logger,
  platform,
  units,
  contracts,
  actor,
}: PluginContext): StartAgentRun {
  return async input => {
    const [{ agentDirectoryOf }, { enqueueRun }, { assertAgentFeatureOnForTenant }] =
      await Promise.all([
        import('@rocketflare/kit-agents/unit'),
        import('@rocketflare/kit-agents/runs/internal/runs'),
        import('@rocketflare/kit-agents/runs/internal/feature-gate'),
      ])
    const agents = agentDirectoryOf(units)
    if (!agents.get(input.agentKey)) {
      throw new BadRequestError(
        `Unknown agent: ${String(input.agentKey)}`,
        ERROR_CODES.validationFailed,
        { agentKey: input.agentKey }
      )
    }
    // An agent behind a flag (`meta.feature`) off for this organisation: 404 `feature_disabled`,
    // read from the organisation's features, as no person is in hand. Nothing is started.
    await assertAgentFeatureOnForTenant(
      db,
      config,
      { units, contracts },
      agents,
      input.tenantId,
      input.agentKey
    )
    const step = stepRealtime(platform.realtime)
    const userId = input.triggeredBy ?? null
    const { run, deduplicated } = await enqueueRun(db, config, platform.runs, {
      agents,
      units,
      tenantId: input.tenantId,
      agentKey: input.agentKey,
      input: input.input,
      userId,
      realtime: step.realtime,
      ...(input.concurrencyKey !== undefined && { concurrencyKey: input.concurrencyKey }),
      ...(input.idempotencyKey !== undefined && { idempotencyKey: input.idempotencyKey }),
      ...(input.subject && { subject: checkedSubject(input.subject) }),
    })
    await step.settle()
    if (!deduplicated) {
      // Logged, never thrown: the run has started, and a throw here would make a job retry —
      // which, without an `idempotencyKey`, starts it a second time.
      await writeActivity(
        db,
        {
          tenantId: input.tenantId,
          userId,
          type: 'agent_run.requested',
          subjectType: 'AgentRun',
          subjectId: run.id,
          metadata: { agentKey: input.agentKey, via: 'plugin' },
        },
        actor
      ).catch(err =>
        logger.warn({ err, runId: run.id }, 'startAgentRun: could not record the activity row')
      )
    }
    return { runId: run.id, status: run.status, deduplicated }
  }
}

// ---- Agents started by plugin events -----------------------------------------------------------

/**
 * Declare an AUTOMATIC start in an agent definition: `triggers: [eventTrigger('sites.form.submitted',
 * { where: p => p.formName === 'contact', input: p => ({ text: p.fields.message }) })]`. Every
 * matching event starts one run, idempotent per (event, agent), through the same gates as the
 * route. Typed by the event's declared payload; the agent's `inputSchema` validates what `input`
 * returns (an invalid one is logged and acknowledged — the delivery does not retry it).
 */
export function eventTrigger<E extends EventName, Input = unknown>(
  event: E,
  spec: Omit<AgentEventTrigger<E, Input>, 'event'>
): AgentEventTrigger<E, Input> {
  return { ...spec, event }
}

/**
 * Declare an OPT-IN: this agent may be started by `event` when a subject names it (an editor's
 * "On submit, start" choice) — never by the event alone. Listed by `listBindableAgents(event)` and
 * `GET /api/agents/bindable?event=`; started by `EventCtx.startBoundAgent(key)`.
 */
export function eventBinding<E extends EventName, Input = unknown>(
  event: E,
  spec: Omit<AgentEventBinding<E, Input>, 'event'>
): AgentEventBinding<E, Input> {
  return { ...spec, event }
}
