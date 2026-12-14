/**
 * When a recorded run says its agent's `meta.version` must be bumped: a moved, new or dropped
 * once, decide or interrupt key at the same version fails; an older recording, or a changed model
 * turn, does not. The app's recordings are replayed through it by the agent-recordings kit check
 * (`packages/kit-testkit/checks/api/agent-recordings.test.ts`). No database.
 */
import { describe, expect, it } from 'vitest'
import { type ReplayResult, versionBumpNeeded } from '../../src/runtime/internal/replay'

describe('versionBumpNeeded', () => {
  const recording = { agentKey: 'a', agentVersion: 2 } as Parameters<typeof versionBumpNeeded>[0]
  const clean = { misses: [], decisions: [] } as unknown as ReplayResult

  it('passes a run whose keys did not move, and any recording of an older version', () => {
    expect(versionBumpNeeded(recording, 2, clean)).toBeNull()
    const moved = {
      ...clean,
      orderDrift: { recorded: ['once:a', 'once:b'], replayed: ['once:b', 'once:a'] },
    }
    expect(versionBumpNeeded(recording, 3, moved)).toBeNull()
  })

  it('fails a moved, new or dropped key at the same version — and says to bump', () => {
    const moved = {
      ...clean,
      orderDrift: { recorded: ['once:a', 'once:b'], replayed: ['once:b', 'once:a'] },
    }
    expect(versionBumpNeeded(recording, 2, moved)).toMatch(/bump `meta\.version`/)
    const added = {
      ...clean,
      misses: [{ kind: 'once', key: 'new-step' }],
    } as unknown as ReplayResult
    expect(versionBumpNeeded(recording, 2, added)).toContain('new once key "new-step"')
    const dropped = {
      ...clean,
      decisions: [{ key: 'route', status: 'unused' }],
    } as unknown as ReplayResult
    expect(versionBumpNeeded(recording, 2, dropped)).toContain('no longer asked: decide:route')
    // A model or tool miss is a prompt / tool-output matter, not a key one.
    const chat = {
      ...clean,
      misses: [{ kind: 'chat', key: 'tool-loop turn 1' }],
    } as unknown as ReplayResult
    expect(versionBumpNeeded(recording, 2, chat)).toBeNull()
  })
})
