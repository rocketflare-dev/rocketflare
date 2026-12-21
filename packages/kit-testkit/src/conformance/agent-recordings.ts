/**
 * The agents' version check over the app's recorded runs (a kit check:
 * `checks/api/agent-recordings.test.ts`): every recording (a settled run written by
 * `pnpm web agent:replay <agent> --tenant <slug> --record <folder>`) is replayed
 * STRICTLY against today's code. When the run's `meta.version` is still the agent's and today's
 * code asks its `once` / `decide` / `interrupt` keys in another order, asks a new one, or stops
 * asking one, the check fails with "bump `meta.version`": a run in flight would otherwise resume
 * under code that reads its record differently, and no `onVersionChange` would see it. A
 * recording of an OLDER version is expected to drift and is skipped. Output and model-turn
 * changes are not checked here: a prompt edit changes answers and needs no bump (and a recorded
 * turn reports drift anyway, because the system prompt names the tenant and this replay runs in a
 * test tenant; strict replay still answers it from the recording). The rule itself,
 * `versionBumpNeeded`, is kit-agents' test.
 *
 * The agents are the composed units' (`agentDirectoryOf`, through the test kit), never the app's
 * registry. The folders are the app's `kit-checks.ts` `agentRecordings` (folder → why), else
 * `DEFAULT_RECORDINGS_DIR`, from the app's root (none there: no recording yet).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { describe, expect, it, vi } from 'vitest'
import { recordingVersionProblem } from '../fixtures/agent-runs'
import { createTestEnv } from '../fixtures/bindings'
import { setupTestDatabase } from '../fixtures/db'

/** Where recordings live when the app names no folder. */
export const DEFAULT_RECORDINGS_DIR = 'tests/agent-recordings'

/** The recordings under `dirs` (from `root`), each by its path from the root. */
export function recordingFiles(dirs: readonly string[], root: string = process.cwd()): string[] {
  return dirs.flatMap(dir => {
    const abs = path.resolve(root, dir)
    if (!existsSync(abs)) return []
    return readdirSync(abs)
      .filter(f => f.endsWith('.json'))
      .sort()
      .map(f => path.posix.join(dir, f))
  })
}

/**
 * The folders the app named that do not exist: an `agentRecordings` entry excusing nothing, which
 * fails the check naming the key.
 */
export function missingRecordingDirs(
  dirs: readonly string[],
  root: string = process.cwd()
): string[] {
  return dirs.filter(dir => !existsSync(path.resolve(root, dir)))
}

const quiet = (): Logger => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger
}

/**
 * Registers the check over `named` (the app's `agentRecordings` entries; none: the default
 * folder). Call at a test file's top level.
 */
export function describeAgentRecordings(named: Readonly<Record<string, string>>): void {
  const dirs = Object.keys(named).length ? Object.keys(named) : [DEFAULT_RECORDINGS_DIR]
  const files = recordingFiles(dirs)
  const db = setupTestDatabase()

  describe('recorded runs still replay under their meta.version', () => {
    it('every folder apps/web/src/kit-checks.ts `agentRecordings` names exists', () => {
      expect(
        missingRecordingDirs(Object.keys(named)),
        'kit-checks.ts `agentRecordings` names a folder that does not exist: remove the entry'
      ).toEqual([])
    })

    // A copy that removed the example agents may have no recordings left, or no folder at all.
    it.skipIf(files.length > 0)(
      'has no recordings yet (record one with agent:replay --record)',
      () => {}
    )

    for (const file of files) {
      it(file, async () => {
        const problem = await recordingVersionProblem(
          createTestEnv(),
          db,
          readFileSync(path.resolve(file), 'utf8'),
          { logger: quiet() }
        )
        expect(problem, problem ?? '').toBeNull()
      })
    }
  })
}
