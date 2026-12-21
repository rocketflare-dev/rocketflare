/**
 * The example agents' recorded runs (`recordings/`, written by `pnpm web agent:replay <agent>
 * --record`) still replay under their `meta.version`: an agent changed so that it asks its once,
 * decide or interrupt keys differently, without a version bump, would break a run in flight. The
 * kit's agent-recordings check does the same over an app's `tests/agent-recordings`; these travel
 * with the example instead. A new recording is one more import and entry below.
 */
import type { Logger } from '@rocketflare/kit-sdk/types'
import { recordingVersionProblem } from '@rocketflare/kit-testkit/fixtures/agent-runs'
import { createTestEnv } from '@rocketflare/kit-testkit/fixtures/bindings'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { describe, expect, it, vi } from 'vitest'
import researchTopicOnboarding from './recordings/research-topic-onboarding.json'

const RECORDINGS: Readonly<Record<string, { agentKey: string }>> = {
  'research-topic-onboarding.json': researchTopicOnboarding,
}

const db = setupTestDatabase()

const quiet = () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger
}

describe("the example agents' recorded runs", () => {
  it('records only agents the app has (a recording of an unknown key replays nothing)', () => {
    const keys = new Set(
      testHost.units.flatMap(unit => Object.keys((unit as { agents?: object }).agents ?? {}))
    )
    for (const [file, recording] of Object.entries(RECORDINGS))
      expect(keys.has(recording.agentKey), `${file} records ${recording.agentKey}`).toBe(true)
  })

  for (const [file, recording] of Object.entries(RECORDINGS)) {
    it(`${file} replays under its meta.version`, async () => {
      const problem = await recordingVersionProblem(
        createTestEnv(),
        db,
        JSON.stringify(recording),
        {
          logger: quiet(),
        }
      )
      expect(problem, problem ?? '').toBeNull()
    })
  }
})
