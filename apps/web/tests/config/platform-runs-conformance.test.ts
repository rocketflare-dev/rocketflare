/**
 * The runs conformance suite (`@testkit/conformance/platform/runs`) over the kit's two
 * implementations: the Cloudflare one — `platform.runs` as the app builds it (the
 * `AGENT_RUN_WORKFLOW` binding), its body handed the kit's step adapter (`cloudflareStep`) over the
 * `WorkflowStep` the binding fake hands a served body, as `createAgentRunWorkflow` adapts the one
 * Workflows hands `run()` — and the in-memory engine the test kit hands tests (`RecordingRunEngine`
 * with the neutral step). Another runtime runs the same suite with its own implementation.
 */

import type { RunEngine } from '@rocketflare/kit-core/platform/types'
import { RecordingRunEngine } from '@rocketflare/kit-core/testing/internal/runs'
import { cloudflarePlatform } from '@rocketflare/kit-platform-cloudflare/platform'
import { cloudflareStep } from '@rocketflare/kit-platform-cloudflare/step'
import {
  createTestEnv,
  stubs,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { workflowStepOf } from '@rocketflare/kit-platform-cloudflare/testing/internal/cloudflare-workers'
import { describeRuns, type RunsImplementation } from '@testkit/conformance/platform/runs'
import { loadConfig } from '@/config'

const cloudflare: RunsImplementation = {
  name: 'Cloudflare Workflows',
  create(body) {
    const env = createTestEnv()
    const engine = stubs(env).workflow as RecordingRunEngine
    engine.serve(body, invocation => cloudflareStep(workflowStepOf(invocation) as never))
    return {
      runs: cloudflarePlatform(env, loadConfig(env)).runs as RunEngine,
      settled: id => engine.settled(id),
      evict: id => engine.evict(id),
    }
  },
  createBatching(body) {
    return this.create(body)
  },
}

const memory: RunsImplementation = {
  name: 'in-memory engine',
  create(body) {
    const engine = new RecordingRunEngine().serve(body)
    return { runs: engine, settled: id => engine.settled(id), evict: id => engine.evict(id) }
  },
  createBatching(body) {
    return this.create(body)
  },
}

describeRuns(cloudflare)
describeRuns(memory)
