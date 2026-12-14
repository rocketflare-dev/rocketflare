/**
 * The run-engine members of the platform seam (`platform.runs`, `platform.versionId`), without a
 * database — what is Cloudflare's alone; what every engine promises
 * (start, replay, waits, status, terminate) is the conformance suite's
 * (`platform-runs-conformance.test.ts`):
 *
 * - the Cloudflare builder (and the app's `kit.platform`) yields `runs` from the
 *   `AGENT_RUN_WORKFLOW` binding — `runs` IS the binding, so the binding fake records every call —
 *   and `versionId` from `CF_VERSION_METADATA`; neither without its binding;
 * - the generated binding type stays the typed Workflow (the class `worker.ts` declares from the
 *   factory), never `any`; the run body's platform is required;
 *
 * The guard that the neutral run-engine files name no Workflow type reads across the kit's tree:
 * `apps/web/tests/kit-only/platform/platform-runs-neutral.test.ts`.
 */

import { loadConfig } from '@kit-app/config'
import { kit } from '@kit-app/kit'
import type { AgentRunParams } from '@rocketflare/kit-agents/runs/internal/runs'
import type { AgentRunDeps } from '@rocketflare/kit-agents/runtime/internal/agent-run-body'
import { EMPTY_PLATFORM, type RunEngine } from '@rocketflare/kit-core/platform/types'
import type { RecordingRunEngine } from '@rocketflare/kit-core/testing/internal/runs'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { cloudflarePlatform } from '../../src/platform'
import { cloudflareRuns, cloudflareVersionId } from '../../src/runs'
import { createTestEnv, stubs } from '../../src/testing/internal/bindings'

describe('Cloudflare: the platform builder, runs and versionId', () => {
  it('yields runs from the Workflow binding, and runs is the binding itself', async () => {
    const env = createTestEnv({ CF_VERSION_METADATA: { id: 'v-123', tag: '', timestamp: '' } })
    for (const platform of [
      cloudflarePlatform(env, loadConfig(env)),
      kit.platform(env, loadConfig(env)),
    ]) {
      expect(platform.runs).toBe(env.AGENT_RUN_WORKFLOW)
      expect(platform.versionId).toBe('v-123')
    }
    const runs = cloudflarePlatform(env, loadConfig(env)).runs
    await runs?.create({ id: 'r1', params: { runId: 'r1', tenantId: 't1' } })
    expect(stubs(env).workflow?.created).toEqual([
      { id: 'r1', params: { runId: 'r1', tenantId: 't1' } },
    ])
  })

  it('yields neither without its binding', () => {
    const env = createTestEnv({ AGENT_RUN_WORKFLOW: undefined, CF_VERSION_METADATA: undefined })
    for (const platform of [
      cloudflarePlatform(env, loadConfig(env)),
      kit.platform(env, loadConfig(env)),
    ]) {
      expect(platform.runs).toBeNull()
      expect(platform.versionId).toBeNull()
    }
    expect(cloudflareRuns({})).toBeNull()
    expect(cloudflareVersionId({})).toBeNull()
    expect(EMPTY_PLATFORM.runs).toBeNull()
    expect(EMPTY_PLATFORM.versionId).toBeNull()
  })

  it('every other member is built as before, beside them', () => {
    const env = createTestEnv()
    const platform = cloudflarePlatform(env, loadConfig(env))
    expect(platform.jobs).toBe(env.JOBS_QUEUE)
    expect(platform.ai).toBe(env.AI)
    expect(platform.realtime).not.toBeNull()
    expect(platform.storage).not.toBeNull()
    expect(platform.rateLimiter).not.toBeNull()
    expect(platform.locks).not.toBeNull()
  })

  it('the neutral recording engine is a RunEngine', () => {
    expectTypeOf<RecordingRunEngine>().toMatchTypeOf<RunEngine<AgentRunParams>>()
  })
})

describe('the types', () => {
  it('the generated AGENT_RUN_WORKFLOW binding is the typed Workflow, not any', () => {
    // `wrangler types` writes `Workflow<Parameters<AgentRunWorkflow['run']>[0]['payload']>` from
    // the class `worker.ts` declares; a `const` export (or a circular host) would make it `any`.
    expectTypeOf<Cloudflare.Env['AGENT_RUN_WORKFLOW']>().not.toBeAny()
    expectTypeOf<Cloudflare.Env['AGENT_RUN_WORKFLOW']>().toEqualTypeOf<
      Workflow<Readonly<AgentRunParams>>
    >()
  })

  it('the run body takes its platform as a required dependency', () => {
    expectTypeOf<AgentRunDeps['platform']>().not.toBeNullable()
    // @ts-expect-error — `platform` is required: a caller without one passes nulls explicitly.
    const deps: AgentRunDeps = { env: {} as never, config: {} as never }
    expect(deps).toBeDefined()
  })
})
