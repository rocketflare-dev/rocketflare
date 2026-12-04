/**
 * The hosted-models conformance suite (`@testkit/conformance/platform/ai`) over the kit's two
 * implementations: the Cloudflare one — `platform.ai` as the app builds it, which IS the `AI`
 * binding, here the binding fake that stands in for Workers AI, scripted with
 * `scriptPlatformChat` as tests script it — and the in-memory model runtime the test kit hands
 * tests (`RecordingModelRuntime`, scripted with its own `script`).
 */

import type { ModelRuntime } from '@rocketflare/kit-core/platform/types'
import { RecordingModelRuntime } from '@rocketflare/kit-core/testing/internal/models'
import { cloudflarePlatform } from '@rocketflare/kit-platform-cloudflare/platform'
import {
  RecordingAi,
  scriptPlatformChat,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createTestEnv, stubs } from '@rocketflare/kit-testkit/fixtures/bindings'
import { type AiImplementation, describeAi } from '@testkit/conformance/platform/ai'
import { loadConfig } from '@/config'

const cloudflare: AiImplementation = {
  name: 'Cloudflare Workers AI binding',
  create() {
    const env = createTestEnv({ AI: new RecordingAi() as unknown as Ai })
    const binding = stubs(env).ai as RecordingAi
    return {
      runtime: cloudflarePlatform(env, loadConfig(env)).ai as ModelRuntime,
      script: turns => {
        scriptPlatformChat(env, turns)
      },
      calls: () => binding.runs,
      fail: error => {
        binding.respond = () => {
          throw error
        }
      },
    }
  },
}

const memory: AiImplementation = {
  name: 'in-memory model runtime',
  create() {
    const runtime = new RecordingModelRuntime()
    return {
      runtime,
      script: turns => {
        runtime.script(turns)
      },
      calls: () => runtime.runs,
      fail: error => {
        runtime.respond = () => {
          throw error
        }
      },
    }
  },
}

describeAi(cloudflare)
describeAi(memory)
