// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/** scripts/** apps/web/tests/kit-only/fixtures/** .claude/skills/rf-replant/**
/**
 * The replant's state: `status` rebuilds a lost state file from the commit trailers and corrects
 * a stale one (the history wins); `refresh` lists the copy's main's later commits as items with
 * stable ids, records them with `--apply`, and never commits, merges or rewrites the branch.
 */
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { statePathOf } from '../../../../scripts/replant/state.mjs'
import { git, replant, replantWorld, snapshot } from './fixtures/replant-kit'

let world: ReturnType<typeof replantWorld>
beforeAll(() => {
  world = replantWorld()
})
afterAll(() => world?.cleanup())

const phasesOf = (s: { phases: { id: string; state: string; commit?: string }[] }) =>
  s.phases.map(p => `${p.id}:${p.state}:${p.commit ?? ''}`)

describe('replant status', () => {
  it('rebuilds a lost state file from the commit trailers', () => {
    const { copy, wt } = world.freshCopy()
    expect(world.planted(copy, wt).code).toBe(0)
    const file = statePathOf(wt, '1.0.0')
    const kept = JSON.parse(readFileSync(file, 'utf8'))
    rmSync(file)
    const r = replant(['status', wt])
    expect(r.code, r.out).toBe(0)
    expect(r.out).toContain('rebuilt from the commit trailers')
    expect(r.out).toMatch(/plant done \([0-9a-f]{12}\) · install todo · examples todo/)
    const rebuilt = JSON.parse(readFileSync(file, 'utf8'))
    expect(rebuilt.release.commit).toBe(kept.release.commit)
    expect(rebuilt.release.version).toBe('1.0.0')
    for (const key of ['branch', 'head', 'at', 'worktree'])
      expect(rebuilt[key], key).toBe(kept[key])
    expect(rebuilt.copy).toEqual({ ...kept.copy })
    expect(phasesOf(rebuilt)).toEqual(phasesOf(kept))
    // plant reads the rebuilt state and carries on as before.
    const resumed = world.planted(copy, wt)
    expect(resumed.code, resumed.out).toBe(0)
    expect(resumed.out).toContain('already done')
  })

  it('corrects a stale state: an item a commit finished is done', () => {
    const { copy, wt } = world.freshCopy()
    expect(world.planted(copy, wt).code).toBe(0)
    writeFileSync(path.join(wt, 'apps/web/src/own.ts'), 'export const own = 1\n')
    git(wt, 'add', '-A')
    git(wt, 'commit', '-q', '-m', 'carry own.ts\n\nReplant-Item: own:apps/web/src/own.ts')
    const r = replant(['status', wt])
    expect(r.code, r.out).toBe(0)
    expect(r.out).toContain('the state file was stale')
    expect(r.out).toMatch(/done\s+own:apps\/web\/src\/own\.ts/)
    const state = JSON.parse(readFileSync(statePathOf(wt, '1.0.0'), 'utf8'))
    expect(state.head).toBe(git(wt, 'rev-parse', 'HEAD'))
    expect(replant(['status', wt]).out).not.toContain('stale')
  })
})

describe('replant refresh', () => {
  it('lists main’s later commits as items, records them, and never rewrites the branch', () => {
    const { copy, wt } = world.freshCopy()
    expect(world.planted(copy, wt).code).toBe(0)
    expect(replant(['refresh', wt]).out).toContain('has not moved since the plant')
    copy.write('apps/web/src/home.ts', "export const title = 'Acme Desk, again'\n")
    copy.write('apps/web/src/billing.ts', 'export const billing = 1\n')
    copy.commit('billing')
    const before = snapshot(copy.root)
    const sha = git(copy.root, 'rev-parse', 'HEAD').slice(0, 12)
    const head = git(wt, 'rev-parse', 'HEAD')
    const plan = replant(['refresh', wt])
    expect(plan.code, plan.out).toBe(0)
    expect(plan.out).toContain(`main:${sha}:apps/web/src/billing.ts`)
    expect(plan.out).toContain(`main:${sha}:apps/web/src/home.ts`)
    expect(plan.out).toContain('Nothing was written.')
    expect(plan.out).toContain('merge -s ours --no-edit main')
    const applied = replant(['refresh', wt, '--apply'])
    expect(applied.out).toContain('2 todo')
    const state = JSON.parse(readFileSync(statePathOf(wt, '1.0.0'), 'utf8'))
    expect(state.items.map((i: { id: string }) => i.id).sort()).toEqual([
      `main:${sha}:apps/web/src/billing.ts`,
      `main:${sha}:apps/web/src/home.ts`,
    ])
    expect(state.refresh.main).toBe(git(copy.root, 'rev-parse', 'main'))
    expect(git(wt, 'rev-parse', 'HEAD')).toBe(head)
    expect(snapshot(copy.root)).toBe(before)
    // A lost state lists them again, from main.
    rmSync(statePathOf(wt, '1.0.0'))
    expect(replant(['status', wt]).out).toContain(`main:${sha}:apps/web/src/billing.ts`)
    // The hand-over's merge takes main's history in: nothing is left to list.
    git(wt, 'merge', '-q', '-s', 'ours', '--no-edit', 'main')
    expect(replant(['refresh', wt]).out).not.toContain(`main:${sha}`)
  })
})
