/**
 * `deliverEvents(env, db)` — run the `event.deliver` jobs an emit queued through the REAL
 * jobs consumer, as the platform would, and say what happened to each. Re-exported by
 * `@testkit/integration`, so a plugin's test can prove "emitting X runs my handler / starts that
 * agent" without naming a kit internal.
 *
 * Only `event.deliver` messages are taken off the `RecordingQueue`; any other job stays where it is
 * for the test to assert on. Each message is processed on its own, on a handle opened as the
 * app opens one, row-level security included.
 */

import type { Database } from '@rocketflare/kit-core/db/client'
import { processJobsBatch } from '@rocketflare/kit-core/jobs/internal/consumer'
import { createLogger } from '@rocketflare/kit-core/observability/logger'
import { stubs, type TestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { testHost } from '../fixtures/entry-points'
import { testPlatform } from '../fixtures/platform'

export interface EventDelivery {
  /** `handler:<plugin id>:<name>`, `app:<name>` or `trigger:<agent key>:<index>`. */
  subscriber: string
  eventId: string
  /** `ack` — delivered, or refused for good; `retry` — the subscriber threw and would be retried. */
  outcome: 'ack' | 'retry'
}

/** Run every queued job whose `type` is `type` through the real consumer; the others stay queued. */
async function runQueued(
  env: TestEnv,
  type: string
): Promise<{ body: unknown; outcome: EventDelivery['outcome'] }[]> {
  const queue = stubs(env).queue
  const isWanted = (body: unknown) => (body as { type?: string })?.type === type
  const taken = queue.messages.filter(m => isWanted(m.body))
  const kept = queue.messages.filter(m => !isWanted(m.body))
  queue.clear()
  queue.messages.push(...kept)

  const config = testHost.config(env)
  const out: { body: unknown; outcome: EventDelivery['outcome'] }[] = []
  for (const m of taken) {
    let outcome: EventDelivery['outcome'] = 'ack'
    const message = {
      id: crypto.randomUUID(),
      timestamp: new Date(),
      body: m.body,
      attempts: 1,
      ack: () => {},
      retry: () => {
        outcome = 'retry'
      },
    }
    await processJobsBatch(
      { queue: 'jobs', messages: [message], ackAll: () => {}, retryAll: () => {} } as never,
      {
        env,
        config,
        logger: createLogger({ level: 'silent' }),
        platform: testPlatform(env),
        units: testHost.units,
        contracts: testHost.contracts,
        // The app's own opener, so a handler meets row-level security exactly as it does deployed.
        createDb: () => testHost.database(env, config),
      }
    )
    out.push({ body: m.body, outcome })
  }
  return out
}

export async function deliverEvents(env: TestEnv, _db: Database): Promise<EventDelivery[]> {
  const ran = await runQueued(env, 'event.deliver')
  return ran.map(({ body, outcome }) => {
    const { subscriber, eventId } = (body as { payload: { subscriber: string; eventId: string } })
      .payload
    return { subscriber, eventId, outcome }
  })
}

/**
 * `runQueuedJobs(env, db, type)` — run the queued jobs of one `type` (`integrations.inbox`, a
 * plugin's own) through the real consumer and say whether each acked or would be retried. Other
 * jobs stay queued, so a test proves one hop at a time: a webhook's inbox job, then
 * `deliverEvents` for the events it emitted, then the job a handler enqueued.
 */
export async function runQueuedJobs(
  env: TestEnv,
  _db: Database,
  type: string
): Promise<{ payload: unknown; outcome: EventDelivery['outcome'] }[]> {
  return (await runQueued(env, type)).map(({ body, outcome }) => ({
    payload: (body as { payload: unknown }).payload,
    outcome,
  }))
}
