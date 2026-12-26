// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/** scripts/** apps/web/tests/kit-only/fixtures/** .claude/skills/rf-replant/**
/**
 * A `replant plant` killed (SIGKILL) after each of its steps: the copy's checkout and refs are
 * byte for byte as they were, and `plant` run again finishes on the same tree as a plant that was
 * never stopped (the steps before the plant commit are deterministic and start over from an empty
 * worktree). Or the undo the tool prints removes the worktree and the branch, and a plant starts
 * from nothing.
 */

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ENV, git, replant, replantWorld, snapshot } from './fixtures/replant-kit'

let world: ReturnType<typeof replantWorld>
let tree = ''
beforeAll(() => {
  world = replantWorld()
  const { copy, wt } = world.freshCopy()
  expect(world.planted(copy, wt).code).toBe(0)
  tree = git(wt, 'rev-parse', 'HEAD^{tree}')
})
afterAll(() => world?.cleanup())

const killedPlant = (copyRoot: string, wt: string, step: string) =>
  replant(['plant', copyRoot, '--kit', world.kit.dir, '--worktree', wt, '--apply'], {
    REPLANT_KILL_AFTER: step,
  })

describe('replant plant, killed part way', () => {
  for (const step of [
    'branch',
    'state',
    'tree',
    'rename',
    'format',
    'provenance',
    'verify',
    'commit',
  ]) {
    it(`after the ${step} step: plant resumes to the same tree`, () => {
      const { copy, wt } = world.freshCopy()
      const before = snapshot(copy.root)
      const killed = killedPlant(copy.root, wt, step)
      expect(killed.signal, killed.out).toBe('SIGKILL')
      expect(snapshot(copy.root)).toBe(before)
      const resumed = world.planted(copy, wt)
      expect(resumed.code, resumed.out).toBe(0)
      expect(git(wt, 'rev-parse', 'HEAD^{tree}')).toBe(tree)
      expect(git(wt, 'rev-list', '--count', 'main..HEAD')).toBe('1')
      expect(snapshot(copy.root)).toBe(before)
    })
  }

  it('or the undo it prints removes it, and a plant starts from nothing', () => {
    const { copy, wt } = world.freshCopy()
    const killed = killedPlant(copy.root, wt, 'rename')
    const undo = /Undo, at any point: (.*)/.exec(killed.out)?.[1]
    expect(undo).toBeTruthy()
    expect(spawnSync('sh', ['-c', undo as string], { env: ENV }).status).toBe(0)
    expect(existsSync(wt)).toBe(false)
    expect(git(copy.root, 'branch', '--list', 'replant/*')).toBe('')
    expect(world.planted(copy, wt).code).toBe(0)
    expect(git(wt, 'rev-parse', 'HEAD^{tree}')).toBe(tree)
  })
})
