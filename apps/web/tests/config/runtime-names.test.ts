/**
 * The names this app runs under, as its own files give them: the jobs queue its two tomls
 * declare is the one the queue entry consumes as the jobs queue (`<APP_SLUG>-jobs`, the jobs
 * README's naming rule), the relay's `SELF` service binding names the toml's own Worker, and its
 * config defaults come from its brand file. A queue in the
 * Cloudflare account is state a deployment holds, so a toml that names another is caught here. How
 * kit-core derives each name from the slug is kit-core's test
 * (`packages/kit-core/tests/config/runtime-names.test.ts`). No database.
 */

import fs from 'node:fs'
import path from 'node:path'
import TOML from '@iarna/toml'
import { createTestEnv } from '@rocketflare/kit-testkit/fixtures/bindings'
import { describe, expect, it } from 'vitest'
import { BRAND } from '@/brand'
import { loadConfig } from '@/config'

const WEB = path.resolve(__dirname, '../..')

/** The app's config as the test env loads it: `APP_SLUG` from `src/brand.ts`. */
const cfg = loadConfig(createTestEnv())

/** The jobs queue's names start with this, in every environment (`<APP_SLUG>-jobs`). */
const jobsQueue = (name: string) => name.startsWith(`${cfg.APP_SLUG}-jobs`)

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

describe('config defaults', () => {
  it('name the app when the env sets no APP_NAME or APP_SLUG, and send from a mailbox', () => {
    const env = createTestEnv()
    const { APP_NAME: _name, EMAIL_FROM: _from, ...rest } = env as Record<string, unknown>
    const defaults = loadConfig({ ...rest })
    expect(defaults.APP_SLUG).toBe(BRAND.slug)
    expect(defaults.APP_NAME).toBe(BRAND.name)
    // The sender is the app's to choose (`src/config.ts`): a mailbox, bare or with a display name.
    // The kit's own default is pinned kit-only (`tests/kit-only/app-config-defaults.test.ts`).
    expect(defaults.EMAIL_FROM).toMatch(/^(?:[^<>]+ <[^\s@<>]+@[^\s@<>]+>|[^\s@<>]+@[^\s@<>]+)$/)
  })

  it('come from the app’s brand file, so the names it shows and runs under are one decision', () => {
    expect(cfg.APP_SLUG).toBe(BRAND.slug)
    const {
      APP_NAME: _name,
      EMAIL_FROM: _from,
      ...rest
    } = createTestEnv() as Record<string, unknown>
    expect(loadConfig({ ...rest }).APP_NAME).toBe(BRAND.name)
  })

  it('refuse an APP_SLUG that is no slug', () => {
    for (const bad of ['My App', 'my_app', 'my-app-', '-app', '1app', '']) {
      expect(() => loadConfig(createTestEnv({ APP_SLUG: bad } as never)), bad).toThrow(/APP_SLUG/)
    }
    expect(loadConfig(createTestEnv({ APP_SLUG: 'acme-ops' } as never)).APP_SLUG).toBe('acme-ops')
  })
})
