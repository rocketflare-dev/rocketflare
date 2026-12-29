/**
 * The names an app runs under, as kit-core derives them, pinned: the jobs queue it consumes, the
 * prefix of the API keys it issues, its cookie names, the trace scope and attribute names it
 * exports, the RLS role its policies name, the signed-state label and the reserved plugin-id word.
 * Each is something a deployment holds data or external state under (a queue in the Cloudflare
 * account, keys in people's scripts, sessions in browsers, spans in a trace backend, a role in
 * Postgres, state tokens in flight), so a change to any of them is a change to what a running app
 * can still read. Derived from the app's slug where the name is, so it holds over any app. The
 * app's own half (its tomls' queues, its brand's defaults) is the app's
 * (`packages/kit-testkit/checks/config/runtime-names.test.ts`). No database.
 */

import { loadConfig } from '@kit-app/config'
import { isPluginId } from '@rocketflare/kit-contracts/plugins/types'
import { KIT_NAME } from '@rocketflare/kit-contracts/registry/internal/name'
import { signState, verifyState } from '@rocketflare/kit-sdk/secrets'
import { createTestEnv } from '@rocketflare/kit-testkit/fixtures/bindings'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiKeyPrefix, generateApiKey, hashToken } from '../../src/crypto/internal/hash'
import { APP_ROLE } from '../../src/db/internal/rls'
import {
  cookieNameFor,
  OAUTH_STATE_COOKIE_NAME,
  SESSION_COOKIE_NAME,
} from '../../src/identity/sessions/cookies'
import { isJobsQueue, jobsQueuePrefix } from '../../src/jobs/internal/producer'
import { ATTR, rootAttributes } from '../../src/observability/internal/genai-attributes'
import { SCOPE_NAME } from '../../src/observability/otlp-fetch'

/** The app's config as the test env loads it, and the slug every derived name starts from. */
const cfg = loadConfig(createTestEnv())
const slug = cfg.APP_SLUG

describe('the jobs queue', () => {
  it('is matched by its prefix in every environment, the dead-letter queue included', () => {
    expect(isJobsQueue(`${slug}-jobs`, cfg)).toBe(true)
    expect(isJobsQueue(`${slug}-jobs-staging`, cfg)).toBe(true)
    expect(isJobsQueue(`${slug}-jobs-dlq`, cfg)).toBe(true)
    expect(isJobsQueue(`${slug}-jobs-dlq-staging`, cfg)).toBe(true)
    expect(isJobsQueue(`${slug}-agent-run`, cfg)).toBe(false)
    expect(isJobsQueue('other-jobs', cfg)).toBe(false)
    expect(isJobsQueue('', cfg)).toBe(false)
  })
})

describe('API keys', () => {
  it('are `<prefix><43 base64url>`, stored by hash with the prefix and 8 more as the handle', async () => {
    const prefix = `${slug.replaceAll('-', '_')}_`
    expect(apiKeyPrefix(cfg)).toBe(prefix)
    const { key, keyHash, keyPrefix } = await generateApiKey(apiKeyPrefix(cfg))
    expect(key.startsWith(prefix)).toBe(true)
    expect(key.slice(prefix.length)).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(keyPrefix).toBe(key.slice(0, prefix.length + 8))
    expect(keyHash).toBe(await hashToken(key))
  })
})

describe('another app’s slug', () => {
  const acme = loadConfig(createTestEnv({ APP_SLUG: 'acme-ops' } as never))

  it('is another queue: `<slug>-jobs` in every environment', () => {
    expect(jobsQueuePrefix(acme)).toBe('acme-ops-jobs')
    expect(isJobsQueue('acme-ops-jobs-staging', acme)).toBe(true)
    expect(isJobsQueue(`${slug}-jobs`, acme)).toBe(slug === 'acme-ops')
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
      integrationActingAs: 'rocketflare.integration.acting_as',
      integrationConnectionId: 'rocketflare.integration.connection_id',
      integrationConnectionOwner: 'rocketflare.integration.connection_owner',
      integrationDeliveryId: 'rocketflare.integration.delivery_id',
      integrationEventIds: 'rocketflare.integration.event_ids',
      integrationOutboundKey: 'rocketflare.integration.outbound_key',
      integrationId: 'rocketflare.integration.id',
      integrationInboxId: 'rocketflare.integration.inbox_id',
      integrationMcpServerId: 'rocketflare.integration.mcp_server_id',
      integrationProduct: 'rocketflare.integration.product',
      provider: 'rocketflare.provider',
      toolsHeld: 'rocketflare.tools.held',
      toolsSent: 'rocketflare.tools.sent',
      toolDefinitionTokens: 'rocketflare.tools.definition_tokens',
      toolCardTokens: 'rocketflare.tools.card_tokens',
      rfConversationId: 'rocketflare.conversation_id',
      rlsEnabled: 'rocketflare.rls.enabled',
      rlsScoped: 'rocketflare.rls.scoped',
      runId: 'rocketflare.run_id',
      runPending: 'rocketflare.run.pending',
      tags: 'rocketflare.tags',
      tenantId: 'rocketflare.tenant_id',
      toolHeld: 'rocketflare.tool.held',
      toolsLoaded: 'rocketflare.tools.loaded',
      toolsNotFound: 'rocketflare.tools.not_found',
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
