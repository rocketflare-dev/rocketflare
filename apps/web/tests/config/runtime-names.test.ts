/**
 * The names the app runs under, pinned: the jobs queue it consumes, the prefix of the API keys it
 * issues, its cookie names, the trace scope and attribute names it exports, the RLS role its
 * policies name, the signed-state label, the reserved plugin-id word and its config defaults.
 *
 * Each of these is something a deployment holds data or external state under — a queue in the
 * Cloudflare account, keys in people's scripts, sessions in browsers, spans in a trace backend,
 * a role in Postgres, state tokens in flight — so a change to any of them is a change to what a
 * running app can still read. No database.
 */

import fs from 'node:fs'
import path from 'node:path'
import TOML from '@iarna/toml'
import { isPluginId } from '@rocketflare/kit-contracts/plugins/types'
import { KIT_NAME } from '@rocketflare/kit-contracts/registry/internal/name'
import { apiKeyPrefix, generateApiKey, hashToken } from '@rocketflare/kit-core/crypto/internal/hash'
import { APP_ROLE } from '@rocketflare/kit-core/db/internal/rls'
import {
  cookieNameFor,
  OAUTH_STATE_COOKIE_NAME,
  SESSION_COOKIE_NAME,
} from '@rocketflare/kit-core/identity/sessions/cookies'
import { isJobsQueue, jobsQueuePrefix } from '@rocketflare/kit-core/jobs/internal/producer'
import { ATTR, rootAttributes } from '@rocketflare/kit-core/observability/internal/genai-attributes'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BRAND } from '@/brand'
import { loadConfig } from '@/config'
import { signState, verifyState } from '@/plugins/api'
import { SCOPE_NAME } from '../../../../packages/kit-core/src/observability/otlp-fetch'

const WEB = path.resolve(__dirname, '../..')

/** The app's config as the test env loads it: `APP_SLUG` from `src/brand.ts`. */
const cfg = loadConfig(createTestEnv())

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
  it('is matched by its prefix in every environment, the dead-letter queue included', () => {
    expect(isJobsQueue('rocketflare-jobs', cfg)).toBe(true)
    expect(isJobsQueue('rocketflare-jobs-staging', cfg)).toBe(true)
    expect(isJobsQueue('rocketflare-jobs-dlq', cfg)).toBe(true)
    expect(isJobsQueue('rocketflare-jobs-dlq-staging', cfg)).toBe(true)
    expect(isJobsQueue('rocketflare-agent-run', cfg)).toBe(false)
    expect(isJobsQueue('other-jobs', cfg)).toBe(false)
    expect(isJobsQueue('', cfg)).toBe(false)
  })

  it.each(['wrangler.toml', 'wrangler.staging.toml'])(
    '%s: the queue JOBS_QUEUE sends to is one the consumer takes as the jobs queue',
    file => {
      const { producers, consumers } = tomlQueues(file)
      const jobs = producers.find(p => p.binding === 'JOBS_QUEUE')
      expect(jobs, 'a JOBS_QUEUE producer').toBeDefined()
      expect(isJobsQueue(jobs?.queue ?? '', cfg)).toBe(true)
      expect(consumers).toContain(jobs?.queue)
      for (const queue of consumers) expect(isJobsQueue(queue, cfg)).toBe(true)
    }
  )
})

describe('API keys', () => {
  it('are `<prefix><43 base64url>`, stored by hash with the prefix and 8 more as the handle', async () => {
    expect(apiKeyPrefix(cfg)).toBe('rocketflare_')
    const { key, keyHash, keyPrefix } = await generateApiKey(apiKeyPrefix(cfg))
    expect(key).toMatch(/^rocketflare_[A-Za-z0-9_-]{43}$/)
    expect(keyPrefix).toBe(key.slice(0, 'rocketflare_'.length + 8))
    expect(keyHash).toBe(await hashToken(key))
  })
})

describe('another app’s slug', () => {
  const acme = loadConfig(createTestEnv({ APP_SLUG: 'acme-ops' } as never))

  it('is another queue: `<slug>-jobs` in every environment', () => {
    expect(jobsQueuePrefix(acme)).toBe('acme-ops-jobs')
    expect(isJobsQueue('acme-ops-jobs-staging', acme)).toBe(true)
    expect(isJobsQueue('rocketflare-jobs', acme)).toBe(false)
  })

  it('is another key prefix, `<snake>_`, and a handle of that prefix and 8 more', async () => {
    expect(apiKeyPrefix(acme)).toBe('acme_ops_')
    const { key, keyPrefix } = await generateApiKey(apiKeyPrefix(acme))
    expect(key).toMatch(/^acme_ops_[A-Za-z0-9_-]{43}$/)
    expect(keyPrefix).toBe(key.slice(0, 'acme_ops_'.length + 8))
  })
})

describe('cookies', () => {
  it('keep their brand-free names', () => {
    expect(SESSION_COOKIE_NAME).toBe('__Host-session')
    expect(OAUTH_STATE_COOKIE_NAME).toBe('__Host-oauth_state')
    const local = { APP_ENV: 'development', APP_URL: 'http://localhost:3001' } as const
    expect(cookieNameFor(local, SESSION_COOKIE_NAME)).toBe('dev-session-3001')
  })
})

describe('traces', () => {
  it('export under the kit scope and the kit attribute namespace', () => {
    // The kit's name, fixed in every app (`KIT_NAME`); the kit-only runtime-names test pins its value.
    expect(SCOPE_NAME).toBe(KIT_NAME)
    const kitAttrs = Object.entries(ATTR)
      .filter(([, name]) => name.startsWith(`${KIT_NAME}.`))
      .sort(([a], [b]) => a.localeCompare(b))
    expect(Object.fromEntries(kitAttrs)).toEqual({
      decisionKey: 'rocketflare.decision.key',
      decisionMethod: 'rocketflare.decision.method',
      decisionMinConfidence: 'rocketflare.decision.min_confidence',
      decisionQuestions: 'rocketflare.decision.questions',
      decisionQuestionsHash: 'rocketflare.decision.questions_hash',
      decisionReplayed: 'rocketflare.decision.replayed',
      eval: 'rocketflare.eval',
      feedbackRating: 'rocketflare.feedback.rating',
      feedbackTarget: 'rocketflare.feedback.target',
      provider: 'rocketflare.provider',
      rfConversationId: 'rocketflare.conversation_id',
      runId: 'rocketflare.run_id',
      runPending: 'rocketflare.run.pending',
      tags: 'rocketflare.tags',
      tenantId: 'rocketflare.tenant_id',
    })
    expect(rootAttributes({ name: 'triage', metadata: { agent_version: 3 } })).toMatchObject({
      'rocketflare.agent_version': 3,
    })
  })
})

describe('the database role', () => {
  it('is the one the policies name', () => {
    expect(APP_ROLE).toBe('rocketflare_app')
  })
})

describe('signed state', () => {
  const config = { OAUTH_ENCRYPTION_KEY: 'pinned-key-for-the-runtime-names-test' } as Parameters<
    typeof signState
  >[0]
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'))
  })
  afterEach(() => vi.useRealTimers())

  // Recorded before the runtime names moved: a token issued by the release before still verifies.
  const ISSUED =
    'eyJ0ZW5hbnRJZCI6InQxIiwicCI6InBpbjpmbG93IiwiZXhwIjoxNzk2MTI3MDAwfQ.q3pN0PeO3XopERRvtsEzVoUkhw_CRO6VAyHo6Uon6yw'

  it('signs exactly as it did, so a token in flight across a deploy still verifies', async () => {
    const token = await signState(config, 'pin:flow', { tenantId: 't1' })
    expect(token).toBe(ISSUED)
    expect(await verifyState(config, 'pin:flow', ISSUED)).toEqual({ tenantId: 't1' })
  })
})

describe('plugin ids', () => {
  it("refuse the kit's name", () => {
    expect(isPluginId(`${KIT_NAME}-extra`)).toBe(false)
    expect(isPluginId('acme-extra')).toBe(true)
  })
})

describe('config defaults', () => {
  it('name the app when the env sets no APP_NAME, EMAIL_FROM or APP_SLUG', () => {
    const env = createTestEnv()
    const { APP_NAME: _name, EMAIL_FROM: _from, ...rest } = env as Record<string, unknown>
    const defaults = loadConfig({ ...rest })
    expect(defaults.APP_SLUG).toBe('rocketflare')
    expect(defaults.APP_NAME).toBe('Rocketflare')
    expect(defaults.EMAIL_FROM).toBe('Rocketflare <noreply@example.com>')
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
