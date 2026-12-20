/**
 * Who a queued job is for: the producer's stamp and the consumer's policy.
 *
 * **Producing.** A context that knows who it acts for hands out a `platform` whose `jobs` stamps
 * every envelope it sends with that actor (`platformActingAs`): a request its person (the auth
 * middleware), a job, a cron task, an event delivery, an inbound email or an agent run its own
 * actor. The stamp REPLACES whatever the body carried, and `buildJobEnvelope` never copies one from
 * an input, so a producer cannot write somebody else's. A public request stamps nothing, and nor
 * does a platform somebody built by hand: those envelopes carry no stamp, as every envelope did
 * before. Wrapping a stamping platform again changes nothing: the inner, older stamp is sent, so a
 * context's stamp is never replaced by accident. `platformReplacingStampAs` is the one exception,
 * for a dispatcher handing a unit work of its own on a platform another actor's context built (an
 * after-commit unit hook, `afterCommitFor`; an event subscriber, `event-deliver.ts`): it stamps the
 * unit over the unstamped producer beneath.
 *
 * **Consuming** (`jobs/internal/consumer.ts`). No stamp: dispatched exactly as before, with no
 * actor on the context. A system stamp: the named unit's system actor. A person stamp: that person
 * as they are NOW in the job's own tenant (`currentEnqueuer`), and when they have lost access the
 * {@link LOST_ACCESS_POLICY} decides.
 */
import type { JobActorStamp, JobEnvelope } from '@rocketflare/kit-contracts/registry/jobs'
import type { Actor } from '../../permissions/internal/actor'
import type { JobSendOptions, JobSendRequest, Platform, ValidatedJobs } from '../../platform/types'

/**
 * What the job consumer does with a job whose person stamp names somebody who no longer has access
 * to the job's tenant (removed, blocked, or a tenant they were never in):
 *
 * - `'refuse'`: the job does not run. It is acknowledged, its unit's `onJobDropped` hook runs (a
 *   pending document is left `failed` for Retry), and the tenant's activity log gets a
 *   `job.refused` row naming the person, the job and the reason.
 * - `'run-as-system'`: the job runs as before, its context's actor the system actor of the job's
 *   unit standing in for the person (`onBehalfOf`).
 */
export type LostAccessPolicy = 'refuse' | 'run-as-system'

/**
 * The kit's choice (the design's recommendation: a revoked member's queued export should not run).
 * Flip it here — one line — to run such jobs as their unit's instead.
 */
export const LOST_ACCESS_POLICY: LostAccessPolicy = 'refuse'

/**
 * Job types whose person stamp is recorded but never gates the run, because the work outlives the
 * person by design: `tenant.purge` tears down a tenant nobody is a member of any more (its owner
 * deleted it), and `event.deliver` hands a fact already recorded to its subscribers (an agent
 * trigger re-checks its own requester). They run as their unit's system actor, standing in for the
 * person.
 */
export const UNGATED_JOB_TYPES: ReadonlySet<string> = new Set(['tenant.purge', 'event.deliver'])

/** The stamp an actor leaves on the jobs it enqueues; none for the public or for no actor. */
export function jobStampOf(actor: Actor | null | undefined): JobActorStamp | undefined {
  if (!actor) return undefined
  switch (actor.kind) {
    case 'person':
      return { kind: 'person', userId: actor.userId, via: actor.via, tenantId: actor.tenantId }
    case 'system':
      return { kind: 'system', unit: actor.unit }
    case 'public':
      return undefined
  }
}

const stamped = (body: JobEnvelope, stamp: JobActorStamp): JobEnvelope =>
  ({ ...body, actor: stamp }) as JobEnvelope

// A stamping producer → the unstamped producer it wraps; read only by `platformReplacingStampAs`.
const unstamped = new WeakMap<ValidatedJobs, ValidatedJobs>()

/**
 * `jobs` stamping every envelope with `actor`; `jobs` itself when the actor leaves no stamp. The
 * contracts (and so the validation) are the wrapped producer's own.
 */
export function jobsActingAs(jobs: ValidatedJobs, actor: Actor | null | undefined): ValidatedJobs {
  const stamp = jobStampOf(actor)
  if (!stamp) return jobs
  const acting: ValidatedJobs = {
    contracts: jobs.contracts,
    send: (body: JobEnvelope, options?: JobSendOptions) => jobs.send(stamped(body, stamp), options),
    sendBatch: (messages: Iterable<JobSendRequest>, options?: JobSendOptions) =>
      jobs.sendBatch(
        [...messages].map(message => ({ ...message, body: stamped(message.body, stamp) })),
        options
      ),
  }
  unstamped.set(acting, unstamped.get(jobs) ?? jobs)
  return acting
}

/** `platform` with its `jobs` stamping `actor` (no jobs, or no stamp: `platform` itself). */
export function platformActingAs<P extends Pick<Platform, 'jobs'>>(
  platform: P,
  actor: Actor | null | undefined
): P {
  if (!platform.jobs || !jobStampOf(actor)) return platform
  return { ...platform, jobs: jobsActingAs(platform.jobs, actor) }
}

/**
 * `platform` stamping `actor` over the unstamped producer beneath whatever stamp it already makes
 * (no jobs, or no stamp: `platform` itself). Only a dispatcher that hands out a system actor calls
 * it (`afterCommitFor`, event delivery); everything else keeps the inner stamp.
 */
export function platformReplacingStampAs<P extends Pick<Platform, 'jobs'>>(
  platform: P,
  actor: Actor
): P {
  if (!platform.jobs || !jobStampOf(actor)) return platform
  const base = unstamped.get(platform.jobs) ?? platform.jobs
  return { ...platform, jobs: jobsActingAs(base, actor) }
}
