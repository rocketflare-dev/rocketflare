/**
 * The names this app runs under, as its own files give them: the jobs queue its two tomls
 * declare is the one the queue entry consumes as the jobs queue (`<APP_SLUG>-jobs`, the jobs
 * README's naming rule), and the relay's `SELF` service binding names the toml's own Worker. A
 * queue in the Cloudflare account is state a deployment holds, so a toml that names another is
 * caught here. How kit-core derives each name from the slug is kit-core's test
 * (`packages/kit-core/tests/config/runtime-names.test.ts`); that the kit's config defaults come
 * from its brand file is kit-only (`apps/web/tests/kit-only/brand-config-defaults.test.ts`).
 *
 * A kit check (the always tier): harm (a job sent to a queue nothing consumes, a relay to another
 * Worker), it fails in every app. No database.
 */

import fs from 'node:fs'
import path from 'node:path'
import TOML from '@iarna/toml'
import { beforeAll, describe, expect, it } from 'vitest'
import { createTestEnv } from '../../src/fixtures/bindings'
import { WEB_ROOT as WEB } from '../../src/fixtures/source-files'
import { loadTestApp } from '../../src/fixtures/test-app'

/** The app's slug, as its config loads it from the test env (`APP_SLUG`, from its brand). */
let slug = ''
beforeAll(async () => {
  slug = (await loadTestApp()).kit.config(createTestEnv()).APP_SLUG
})

/** The jobs queue's names start with this, in every environment (`<APP_SLUG>-jobs`). */
const jobsQueue = (name: string) => name.startsWith(`${slug}-jobs`)

/** Every queue name a toml's `[[queues.*]]` blocks give, with the vars it loads config from. */
function tomlQueues(file: string) {
  const toml = TOML.parse(fs.readFileSync(path.join(WEB, file), 'utf8')) as {
    vars?: Record<string, string>
    queues?: {
      producers?: { queue: string; binding: string }[]
      consumers?: { queue: string; dead_letter_queue?: string }[]
    }
  }
  return {
    vars: toml.vars ?? {},
    producers: (toml.queues?.producers ?? []).map(p => ({ queue: p.queue, binding: p.binding })),
    consumers: (toml.queues?.consumers ?? []).map(c => c.queue),
  }
}

describe('the jobs queue', () => {
  it.each(['wrangler.toml', 'wrangler.staging.toml'])(
    '%s: the queue JOBS_QUEUE sends to is one the consumer takes as the jobs queue',
    file => {
      const { producers, consumers } = tomlQueues(file)
      const jobs = producers.find(p => p.binding === 'JOBS_QUEUE')
      expect(jobs, 'a JOBS_QUEUE producer').toBeDefined()
      expect(jobsQueue(jobs?.queue ?? '')).toBe(true)
      expect(consumers).toContain(jobs?.queue)
      for (const queue of consumers) expect(jobsQueue(queue)).toBe(true)
    }
  )
})

describe('the relay', () => {
  it.each(['wrangler.toml', 'wrangler.staging.toml'])(
    '%s: SELF is a service binding to this Worker itself',
    file => {
      const toml = TOML.parse(fs.readFileSync(path.join(WEB, file), 'utf8')) as {
        name: string
        services?: { binding: string; service: string; entrypoint?: string }[]
      }
      const self = (toml.services ?? []).filter(s => s.binding === 'SELF')
      expect(self, 'one SELF service binding').toHaveLength(1)
      // Its own name, and the default entrypoint: placement ignores a named one (#389).
      expect(self[0]).toEqual({ binding: 'SELF', service: toml.name })
    }
  )
})
