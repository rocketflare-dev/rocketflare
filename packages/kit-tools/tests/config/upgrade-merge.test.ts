/**
 * `pnpm kit:upgrade` merges kit package files the app edited (`package-merge.mjs`): an edit in one
 * place and the release's change in another both land; both changing the same lines keeps the
 * app's file, records it in the lock's `held` and lists it first; a held file is merged from its
 * recorded base at every later release, so every change it missed is offered again, and its record
 * goes once it takes a release cleanly; a run killed between two writes leaves a tree git undoes,
 * with the lock untouched. Local git only (`fixtures/upgrade-kit.ts`).
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { recordHeld } from '../../src/upgrade/held-record.mjs'
import { decidePackageFiles } from '../../src/upgrade/package-merge.mjs'
import { type Copy, type Kit, kitRepo, renamedCopy } from './fixtures/upgrade-kit'
import { gitStatus, snapshot, upgrade } from './fixtures/upgrade-run'

const ALPHA = 'packages/kit-alpha/src/alpha.ts'

let made: { cleanup(): void }[] = []
afterEach(() => {
  for (const m of made) m.cleanup()
  made = []
})

function scene(): { kit: Kit; copy: Copy } {
  const kit = kitRepo()
  const copy = renamedCopy(kit)
  made.push(copy, kit)
  return { kit, copy }
}

/** The kit's alpha.ts at its last release with `edits` (a line's old text → new) applied. */
function kitAlpha(kit: Kit, edits: [string, string][]) {
  let text = kit.read(ALPHA)
  for (const [from, to] of edits) text = text.replace(from, to)
  return text
}

const lock = (copy: Copy) => JSON.parse(copy.read('.rocketflare.lock.json'))

describe('a kit package file the app edited', () => {
  it("the app's edit in one place and the release's in another: both, after --apply", () => {
    const { kit, copy } = scene()
    copy.write(ALPHA, copy.read(ALPHA).replace('alpha3 = 3', 'alpha3 = 30'))
    copy.commit('edit alpha3')
    kit.release('1.0.1', { [ALPHA]: kitAlpha(kit, [['alpha15 = 15', 'alpha15 = 150']]) })
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    const text = copy.read(ALPHA)
    expect(text).toContain('alpha3 = 30\n')
    expect(text).toContain('alpha15 = 150\n')
    expect(r.plan.packages.merged).toEqual([{ id: 'kit-alpha', path: ALPHA, base: '1.0.0' }])
    expect(r.plan.packages.held).toEqual([])
    expect(lock(copy).held).toBeUndefined()
    expect(r.out.split('\n').at(-1)).toMatch(/the gate has not run\.$/)
  })

  it("both changing the same lines: the app's file kept, held, and listed first", () => {
    const { kit, copy } = scene()
    const mine = copy.read(ALPHA).replace('alpha5 = 5', 'alpha5 = 50')
    copy.write(ALPHA, mine)
    copy.commit('edit alpha5')
    kit.release('1.0.1', {
      [ALPHA]: kitAlpha(kit, [['alpha5 = 5', 'alpha5 = 500']]),
      'apps/web/src/home.ts': "export const title = 'Rocketflare'\nexport const home = '/h'\n",
    })
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(copy.read(ALPHA)).toBe(mine)
    expect(lock(copy).held).toEqual({ [ALPHA]: { base: '1.0.0', reason: '' } })
    // First in the JSON's items and in the report.
    const json = JSON.parse(readFileSync(r.report?.json ?? '', 'utf8'))
    expect(json.items[0]).toMatchObject({
      kind: 'conflict',
      files: [ALPHA],
      base: '1.0.0',
      conflict: `diffs/${ALPHA}.conflict`,
      diff: `diffs/${ALPHA}.diff`,
    })
    const md = readFileSync(r.report?.md ?? '', 'utf8')
    const sections = md.split('\n').filter(l => l.startsWith('## '))
    expect(sections[1]).toBe('## Held package files (conflicts)')
    // The merge, with its markers, beside the report.
    const conflict = readFileSync(
      path.join(copy.root, '.upgrade/1.0.1', json.items[0].conflict),
      'utf8'
    )
    expect(conflict).toContain('<<<<<<< this app')
    expect(conflict).toContain('alpha5 = 50\n')
    expect(conflict).toContain('alpha5 = 500\n')
    expect(conflict).toContain('>>>>>>> release 1.0.1')
  })

  it('a held file is offered every change it missed, and its record goes once it takes a release cleanly', () => {
    const { kit, copy } = scene()
    copy.write(ALPHA, copy.read(ALPHA).replace('alpha5 = 5', 'alpha5 = 50'))
    copy.commit('edit alpha5')
    // 1.0.1 changes alpha5 (a conflict) and alpha10 (a change the held file then misses).
    kit.release('1.0.1', {
      [ALPHA]: kitAlpha(kit, [
        ['alpha5 = 5', 'alpha5 = 500'],
        ['alpha10 = 10', 'alpha10 = 100'],
      ]),
    })
    expect(upgrade(copy, ['--to', '1.0.1', '--apply']).exitCode).toBe(0)
    expect(copy.read(ALPHA)).toContain('alpha10 = 10\n')
    // The agent judges the app's line stands, and says why, with the command (never by hand).
    const said = recordHeld(copy.root, { path: ALPHA, reason: 'alpha5 stays 50 for this app' })
    expect(said.exitCode, said.lines.join('\n')).toBe(0)
    copy.commit('upgrade to 1.0.1')

    // 1.0.2 changes alpha18 only. Merged from 1.0.0 (the recorded base), alpha5 still conflicts,
    // and 1.0.1's alpha10 is offered again in the conflict.
    kit.release('1.0.2', { [ALPHA]: kitAlpha(kit, [['alpha18 = 18', 'alpha18 = 180']]) })
    const second = upgrade(copy, ['--to', '1.0.2', '--apply'])
    expect(second.exitCode, second.out).toBe(0)
    expect(second.plan.packages.held[0]).toMatchObject({
      path: ALPHA,
      base: '1.0.0',
      heldSince: '1.0.0',
    })
    // The reason is carried, marked as written at 1.0.1, before this upgrade.
    expect(lock(copy).held).toEqual({
      [ALPHA]: { base: '1.0.0', reason: 'alpha5 stays 50 for this app', reasonAt: '1.0.1' },
    })
    const conflict = readFileSync(
      path.join(copy.root, '.upgrade/1.0.2', second.plan.packages.held[0].conflict),
      'utf8'
    )
    expect(conflict).toContain('alpha10 = 100\n')
    expect(conflict).toContain('alpha18 = 180\n')
    copy.commit('upgrade to 1.0.2')

    // The app takes the release's alpha5 after all. 1.0.3 changes alpha1: merged from 1.0.0, the
    // file now takes cleanly, every missed change with it, and the record goes.
    copy.write(ALPHA, copy.read(ALPHA).replace('alpha5 = 50', 'alpha5 = 500'))
    copy.commit('take alpha5')
    kit.release('1.0.3', { [ALPHA]: kitAlpha(kit, [['alpha1 = 1\n', 'alpha1 = 10\n']]) })
    const third = upgrade(copy, ['--to', '1.0.3', '--apply'])
    expect(third.exitCode, third.out).toBe(0)
    const text = copy.read(ALPHA)
    for (const line of ['alpha1 = 10\n', 'alpha5 = 500\n', 'alpha10 = 100\n', 'alpha18 = 180\n'])
      expect(text).toContain(line)
    expect(third.plan.packages.held).toEqual([])
    expect(lock(copy).held).toBeUndefined()
    // Untouched now: the next release replaces it whole.
    expect(text).toBe(kit.read(ALPHA))
  })

  it('a run killed between two writes: no half-written file, the lock untouched, git undoes it', () => {
    const { kit, copy } = scene()
    copy.write(ALPHA, copy.read(ALPHA).replace('alpha3 = 3', 'alpha3 = 30'))
    copy.commit('edit alpha3')
    kit.release('1.0.1', {
      [ALPHA]: kitAlpha(kit, [['alpha15 = 15', 'alpha15 = 150']]),
      'packages/kit-beta/src/index.ts': "export const b = 'two'\n",
      'apps/web/src/home.ts': "export const title = 'Rocketflare'\nexport const home = '/h'\n",
    })
    const before = snapshot(copy.root)
    const lockBefore = copy.read('.rocketflare.lock.json')
    expect(() =>
      upgrade(copy, ['--to', '1.0.1', '--apply'], {
        afterWrite: i => {
          if (i === 1) throw new Error('killed')
        },
      })
    ).toThrow('killed')
    expect(copy.read('.rocketflare.lock.json')).toBe(lockBefore)
    const strays = (dir: string): string[] =>
      readdirSync(path.join(copy.root, dir), { withFileTypes: true }).flatMap(e =>
        e.isDirectory()
          ? e.name === '.git' || e.name === '.upgrade' || e.name === 'node_modules'
            ? []
            : strays(path.join(dir, e.name))
          : e.name.includes('.rf-upgrade-')
            ? [path.join(dir, e.name)]
            : []
      )
    expect(strays('.')).toEqual([])
    copy.git('checkout', '--', '.')
    copy.git('clean', '-fd')
    expect(gitStatus(copy.root)).toBe('')
    expect(snapshot(copy.root)).toEqual(before)
    // Run again, it goes through to the same end.
    const again = upgrade(copy, ['--to', '1.0.1', '--apply', '--no-fetch'])
    expect(again.exitCode, again.out).toBe(0)
    expect(copy.read(ALPHA)).toContain('alpha3 = 30\n')
    expect(copy.read(ALPHA)).toContain('alpha15 = 150\n')
    expect(existsSync(path.join(copy.root, '.upgrade/1.0.1/state.json'))).toBe(true)
  })
})

describe('a held file whose recorded base cannot be read', () => {
  const lines = (n: number, edit: Record<number, string> = {}) =>
    Buffer.from(
      Array.from({ length: n }, (_, i) => `${edit[i + 1] ?? `line ${i + 1}`}\n`).join(''),
      'utf8'
    )
  const decide = (mine: Buffer, target: Buffer) => {
    const scratch = mkdtempSync(path.join(os.tmpdir(), 'rf-merge-'))
    made.push({ cleanup: () => rmSync(scratch, { recursive: true, force: true }) })
    const base11 = lines(20, { 5: 'kit five' })
    return decidePackageFiles({
      prefix: 'packages/kit-alpha/',
      files: ['src/a.ts'],
      base: { version: '1.0.1', hash: () => 'b', read: () => ({ kind: 'file', bytes: base11 }) },
      target: { version: '1.0.2', hash: () => 't', read: () => ({ kind: 'file', bytes: target }) },
      app: () => ({ kind: 'file', bytes: mine }),
      held: { 'packages/kit-alpha/src/a.ts': { base: '1.0.0', reason: 'kept on purpose' } },
      heldBase: () => ({ error: 'the mirror has no release 1.0.0' }),
      scratch,
    })
  }

  it('a merge that would be clean: not merged, the record kept at its old base, listed', () => {
    const out = decide(lines(20, { 5: 'mine' }), lines(20, { 5: 'kit five', 18: 'kit 18' }))
    expect(out.writes).toEqual([])
    expect(out.merged).toEqual([])
    expect(out.held).toEqual({
      'packages/kit-alpha/src/a.ts': { base: '1.0.0', reason: 'kept on purpose' },
    })
    expect(out.heldBaseMissing).toEqual([
      {
        path: 'packages/kit-alpha/src/a.ts',
        base: '1.0.0',
        error: 'the mirror has no release 1.0.0',
      },
    ])
  })

  it('a merge that would conflict: the record is not moved forward to the later base', () => {
    const out = decide(lines(20, { 5: 'mine' }), lines(20, { 5: 'kit again' }))
    expect(out.conflicts).toEqual([])
    expect(out.held['packages/kit-alpha/src/a.ts'].base).toBe('1.0.0')
  })

  it('the app already holds the release: nothing missed, the record goes', () => {
    const target = lines(20, { 18: 'kit 18' })
    const out = decide(target, target)
    expect(out.held).toEqual({})
    expect(out.heldBaseMissing).toEqual([])
  })
})
