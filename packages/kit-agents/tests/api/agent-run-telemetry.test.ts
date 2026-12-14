// @vitest-fixture-agents
/**
 * An agent run under an app's own telemetry (`platform.telemetry`), with no package patched: the
 * run engine serves the run body over a step the app wraps, so each step's work runs inside a
 * vendor span of its own (as an app's Workflow subclass does), and the run's platform carries the
 * vendor's span sink.
 *
 * - a step's spans are made inside the step and told their top span's parent lives in another
 *   invocation (`agent-step`, `remoteParentSpanId`), so the vendor hangs `execute#0` under its
 *   step span rather than under a run root it will never see;
 * - the run's own spans (`run started`, the root) are `agent-run`: an app that declines them gets
 *   none, one that takes them gets both — the choice is the app's sink's, not the kit's;
 * - either way the kit's own `ai_spans` store records the whole run, as with no telemetry.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { agentDirectory } from '@kit-app/api/services/agents/registry'
import { loadConfig } from '@kit-app/config'
import { kit } from '@kit-app/kit'
import { overrideResolveChatForTests } from '@rocketflare/kit-ai/models/internal/resolve'
import type { Telemetry, TraceOrigin } from '@rocketflare/kit-core/observability/telemetry'
import type { Platform, Step, StepOptions } from '@rocketflare/kit-core/platform/types'
import { aiSpans } from '@rocketflare/kit-core/schema'
import {
  createTestEnv,
  type TestEnv,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { FakeChatClient } from '@rocketflare/kit-testkit/fixtures/ai'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { RecordingRunEngine } from '@rocketflare/kit-testkit/unit'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { type AgentRunParams, enqueueRun, getRun } from '../../src/runs/internal/runs'
import { runAgentRun } from '../../src/runtime/internal/agent-run-body'

const db = setupTestDatabase()

overrideResolveChatForTests(async () => ({
  client: new FakeChatClient([], 'anthropic_compatible'),
  provider: 'anthropic_compatible',
  model: 'fake-model',
  source: 'tenant',
  billedToPlatform: false,
  maxOutputTokens: 2048,
}))

interface VendorSpan {
  id: string
  parent: string | undefined
  name: string
  kind: 'step' | 'ai'
}

/** A vendor with its own active span; `takeRunSpans` is the app's choice for `agent-run`. */
function fakeVendor(takeRunSpans: boolean) {
  const active = new AsyncLocalStorage<string>()
  const spans: VendorSpan[] = []
  const origins: TraceOrigin['kind'][] = []
  let next = 0
  const telemetry: Telemetry = {
    spanSink: origin => {
      origins.push(origin.kind)
      if (origin.kind === 'agent-run' && !takeRunSpans) return null
      const under = active.getStore()
      return async batch => {
        for (const span of batch) {
          const detached = !span.parentSpanId || span.parentSpanId === origin.remoteParentSpanId
          spans.push({
            id: span.spanId,
            parent: detached ? under : span.parentSpanId,
            name: span.name,
            kind: 'ai',
          })
        }
      }
    },
  }
  /** Each `do` callback as a vendor span of its own, as the app's Workflow subclass makes it. */
  const step = (inner: Step): Step => {
    const traced =
      <T>(name: string, fn: () => Promise<T>) =>
      () => {
        const id = `vendor-${++next}`
        spans.push({ id, parent: undefined, name: `step ${name}`, kind: 'step' })
        return active.run(id, fn)
      }
    return {
      do: (<T>(name: string, ...rest: [() => Promise<T>] | [StepOptions, () => Promise<T>]) =>
        rest.length === 1
          ? inner.do(name, traced(name, rest[0]))
          : inner.do(name, rest[0], traced(name, rest[1]))) as Step['do'],
      waitForEvent: (name, options) => inner.waitForEvent(name, options),
    }
  }
  return { telemetry, step, spans, origins }
}

/** Starts one run of the fixture agent on an engine that serves it under the vendor. */
async function runUnder(vendor: ReturnType<typeof fakeVendor>) {
  const env: TestEnv = createTestEnv({ AGENT_RUN_WORKFLOW: undefined })
  const config = loadConfig(env)
  const engine = new RecordingRunEngine()
  const platform: Platform = { ...testPlatform(env), runs: engine, telemetry: vendor.telemetry }
  engine.serve<AgentRunParams>((params, step) =>
    runAgentRun(params, vendor.step(step), {
      env,
      openDatabase: () => kit.database(env, config),
      config,
      platform,
      units: kit.units,
      contracts: kit.contracts,
    })
  )
  const { user, tenant } = await createTestTenantWithUser(db, 'member')
  const { run } = await enqueueRun(db, config, engine, {
    units: testHost.units,
    agents: agentDirectory,
    tenantId: tenant.id,
    agentKey: FIXTURE_AGENT,
    input: { text: 'Volcanoes erupt.' },
    userId: user.id,
  })
  await engine.settled(run.id)
  expect((await getRun(db, tenant.id, run.id))?.status).toBe('succeeded')
  const stored = await db
    .select({ name: aiSpans.name })
    .from(aiSpans)
    .where(eq(aiSpans.runId, run.id))
  return { stored: stored.map(s => s.name).sort() }
}

describe('an agent run under the app’s own telemetry', () => {
  it('hangs each step’s spans under the vendor’s step span; the run’s own spans are the app’s to decline', async () => {
    const vendor = fakeVendor(false)
    const { stored } = await runUnder(vendor)

    const execute = vendor.spans.find(s => s.kind === 'ai' && s.name === 'execute#0')
    const stepSpan = vendor.spans.find(s => s.id === execute?.parent)
    expect(stepSpan).toMatchObject({ kind: 'step', name: 'step execute#0' })
    expect(vendor.spans.filter(s => s.kind === 'ai').map(s => s.name)).toEqual(['execute#0'])
    expect(vendor.origins).toEqual(expect.arrayContaining(['agent-run', 'agent-step']))

    // The kit's own record of the run is whole: the start, the step and the root.
    expect(stored).toEqual(expect.arrayContaining(['run started', 'execute#0']))
    expect(stored.length).toBeGreaterThan(2)
  })

  it('an app that takes the run’s own spans gets the start and the root too', async () => {
    const vendor = fakeVendor(true)
    const { stored } = await runUnder(vendor)
    const names = vendor.spans.filter(s => s.kind === 'ai').map(s => s.name)
    expect(names.sort()).toEqual(stored)
  })
})
