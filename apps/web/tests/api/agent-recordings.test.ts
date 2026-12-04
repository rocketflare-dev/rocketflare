/**
 * The gate's version check: every recording in `tests/agent-recordings/` — a settled
 * run written by `pnpm web agent:replay <agent> --tenant <slug> --record tests/agent-recordings` —
 * is replayed STRICTLY against today's code. When the run's `meta.version` is still the agent's
 * and today's code asks its `once` / `decide` / `interrupt` keys in another order, asks a new one,
 * or stops asking one, the gate fails with "bump `meta.version`": a run in flight would otherwise
 * resume under code that reads its record differently, and no `onVersionChange` would see it.
 * A recording of an OLDER version is expected to drift and is skipped. Output and model-turn
 * changes are not checked here: a prompt edit changes answers and needs no bump — and a recorded
 * turn reports `drift` here anyway, because the system prompt names the tenant and this replay
 * runs in a test tenant (strict replay still answers it from the recording). The rule itself,
 * `versionBumpNeeded`, is kit-agents' test (`packages/kit-agents/tests/config/version-bump.test.ts`).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { recordingVersionProblem } from '@rocketflare/kit-testkit/fixtures/agent-runs'
import { createTestEnv } from '@rocketflare/kit-testkit/fixtures/bindings'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { describe, expect, it, vi } from 'vitest'
import { agentDirectory } from '@/api/services/agents/registry'

const db = setupTestDatabase()
const DIR = join(__dirname, '..', 'agent-recordings')
// A copy that removed the example agents may have no recordings left, or no folder at all.
const files = existsSync(DIR) ? readdirSync(DIR).filter(f => f.endsWith('.json')) : []
const logger = (() => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger
})()

describe('recorded runs still replay under their meta.version', () => {
  it.skipIf(files.length > 0)(
    'has no recordings yet (record one with agent:replay --record)',
    () => {}
  )

  for (const file of files) {
    it(file, async () => {
      const problem = await recordingVersionProblem(
        createTestEnv(),
        db,
        readFileSync(join(DIR, file), 'utf8'),
        { agents: agentDirectory, logger }
      )
      expect(problem, problem ?? '').toBeNull()
    })
  }
})
