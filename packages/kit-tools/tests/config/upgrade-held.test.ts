/**
 * A held package file's record (`.rocketflare.lock.json` `held`) is written by a command, never by
 * hand: `pnpm kit:upgrade --held <path> --reason "…"` writes why the app keeps its file, and with
 * `--resolved [X.Y.Z]` records the release the person resolved it against, so the next upgrade
 * merges from that release instead of re-offering every change the app already took. A merge that
 * declares a name more often than either side is never written as clean. Local git only
 * (`fixtures/upgrade-kit.ts`).
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { GUARD_RULES } from '../../src/guard/internal/kit-guard-rules.mjs'
import { classifyGuardPath, generatedReason } from '../../src/guard/kit-guard-lib.mjs'
import { parseHeldArgs, recordHeld } from '../../src/upgrade/held-record.mjs'
import { decidePackageFiles } from '../../src/upgrade/package-merge.mjs'
import { type Copy, type Kit, kitRepo, renamedCopy } from './fixtures/upgrade-kit'
import { upgrade } from './fixtures/upgrade-run'

const ALPHA = 'packages/kit-alpha/src/alpha.ts'
const HELPER = 'export function helper() {\n  return 1\n}\n'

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

const lock = (copy: Copy) => JSON.parse(copy.read('.rocketflare.lock.json'))
const held = (copy: Copy, args: string[]) => {
  const parsed = parseHeldArgs(args)
  if ('error' in parsed) return { exitCode: 2, out: parsed.error }
  const r = recordHeld(copy.root, parsed)
  return { exitCode: r.exitCode, out: r.lines.join('\n') }
}

/** The app edits alpha5; 1.0.1 changes alpha5 too and adds a helper after alpha10: held at 1.0.0. */
function heldAt101(): { kit: Kit; copy: Copy } {
  const { kit, copy } = scene()
  copy.write(ALPHA, copy.read(ALPHA).replace('alpha5 = 5', 'alpha5 = 50'))
  copy.commit('edit alpha5')
  kit.release('1.0.1', {
    [ALPHA]: kit
      .read(ALPHA)
      .replace('alpha5 = 5', 'alpha5 = 500')
      .replace('alpha10 = 10\n', `alpha10 = 10\n${HELPER}`),
  })
  const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
  expect(r.exitCode, r.out).toBe(0)
  expect(lock(copy).held[ALPHA].base).toBe('1.0.0')
  copy.commit('upgrade to 1.0.1')
  return { kit, copy }
}

/** The person resolves by hand: 1.0.1's file whole, with the app's alpha5 kept. */
function resolveBy101(kit: Kit, copy: Copy) {
  copy.write(ALPHA, kit.read(ALPHA).replace('alpha5 = 500', 'alpha5 = 50'))
}

describe('a held file resolved by hand against a later release', () => {
  it('--resolved moves its base, so the next upgrade merges from there: clean, nothing offered twice', () => {
    const { kit, copy } = heldAt101()
    resolveBy101(kit, copy)
    const r = held(copy, [
      '--held',
      ALPHA,
      '--resolved',
      '--reason',
      "took 1.0.1 whole; alpha5 stays 50 for this app's rates",
    ])
    expect(r.exitCode, r.out).toBe(0)
    expect(lock(copy).held[ALPHA]).toEqual({
      base: '1.0.1',
      reason: "took 1.0.1 whole; alpha5 stays 50 for this app's rates",
      reasonAt: '1.0.1',
    })
    copy.commit('resolved against 1.0.1')

    kit.release('1.0.2', { [ALPHA]: kit.read(ALPHA).replace('alpha18 = 18', 'alpha18 = 180') })
    const next = upgrade(copy, ['--to', '1.0.2', '--apply'])
    expect(next.exitCode, next.out).toBe(0)
    expect(next.plan.packages.held).toEqual([])
    const text = copy.read(ALPHA)
    expect(text).toContain('alpha5 = 50\n')
    expect(text).toContain('alpha18 = 180\n')
    expect(text.split('export function helper(').length - 1).toBe(1)
  })

  it('without it, the stale base re-offers 1.0.1 and the report says the conflicts may be spurious', () => {
    const { kit, copy } = heldAt101()
    resolveBy101(kit, copy)
    expect(held(copy, ['--held', ALPHA, '--reason', 'alpha5 stays 50']).exitCode).toBe(0)
    expect(lock(copy).held[ALPHA].base).toBe('1.0.0')
    copy.commit('reason only')
    kit.release('1.0.2', { [ALPHA]: kit.read(ALPHA).replace('alpha18 = 18', 'alpha18 = 180') })
    const next = upgrade(copy, ['--to', '1.0.2', '--apply'])
    expect(next.exitCode, next.out).toBe(0)
    expect(next.plan.packages.held[0]).toMatchObject({ path: ALPHA, base: '1.0.0' })
    const md = readFileSync(next.report?.md ?? '', 'utf8')
    expect(md).toContain('older than 1.0.1, the release this app was on')
    expect(md).toContain(`pnpm kit:upgrade --held ${ALPHA} --resolved`)
    // The reason it carries was written for 1.0.1: the record and the report say so.
    expect(lock(copy).held[ALPHA]).toMatchObject({ reason: 'alpha5 stays 50', reasonAt: '1.0.1' })
    expect(md).toContain('Its reason was written at 1.0.1')
  })

  it('a reason in a record with no reasonAt (an older upgrader wrote it) is said to predate the upgrade, not dated', () => {
    const { kit, copy } = heldAt101()
    resolveBy101(kit, copy)
    // The record 1.2.0's upgrader carried: a reason and no reasonAt.
    const written = lock(copy)
    written.held[ALPHA] = { base: '1.0.0', reason: 'alpha5 stays 50' }
    copy.write('.rocketflare.lock.json', `${JSON.stringify(written, null, 2)}\n`)
    copy.commit('a record from before reasonAt')
    kit.release('1.0.2', { [ALPHA]: kit.read(ALPHA).replace('alpha18 = 18', 'alpha18 = 180') })
    const next = upgrade(copy, ['--to', '1.0.2', '--apply'])
    expect(next.exitCode, next.out).toBe(0)
    const md = readFileSync(next.report?.md ?? '', 'utf8')
    expect(md).toContain('Its reason was written before 1.0.2 (the record has no reasonAt)')
    expect(md).not.toContain('Its reason was written at')
    // Nothing invents the release it was written at.
    expect(lock(copy).held[ALPHA]).toEqual({ base: '1.0.0', reason: 'alpha5 stays 50' })
  })

  it('--resolved on a file that is now the release exactly drops the record', () => {
    const { kit, copy } = heldAt101()
    copy.write(ALPHA, kit.read(ALPHA))
    const r = held(copy, ['--held', ALPHA, '--resolved', '--reason', 'took the release'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.out).toMatch(/its record goes/)
    expect(lock(copy).held).toBeUndefined()
  })

  const refusals: [string, (kit: Kit, copy: Copy) => string[], RegExp][] = [
    [
      'a path that is not held',
      () => ['--held', 'packages/kit-alpha/src/beta.ts', '--reason', 'x'],
      /is not held/,
    ],
    ['an empty reason', () => ['--held', ALPHA, '--reason', '  '], /--reason/],
    ['no reason', () => ['--held', ALPHA, '--resolved'], /--reason/],
    [
      'a file with conflict markers left',
      (_kit, copy) => {
        copy.write(ALPHA, `<<<<<<< this app\n${copy.read(ALPHA)}=======\n>>>>>>> release 1.0.1\n`)
        return ['--held', ALPHA, '--resolved', '--reason', 'x']
      },
      /conflict markers/,
    ],
    [
      'a release before the recorded base',
      () => ['--held', ALPHA, '--resolved', '0.9.0', '--reason', 'x'],
      /older than its recorded base 1\.0\.0/,
    ],
    [
      'a release after the one the app is on',
      () => ['--held', ALPHA, '--resolved', '1.0.2', '--reason', 'x'],
      /newer than 1\.0\.1/,
    ],
  ]
  for (const [name, args, expected] of refusals) {
    it(`refuses ${name}, writing nothing`, () => {
      const { kit, copy } = heldAt101()
      const argv = args(kit, copy)
      const before = copy.read('.rocketflare.lock.json')
      const r = held(copy, argv)
      expect(r.exitCode, r.out).not.toBe(0)
      expect(r.out).toMatch(expected)
      expect(copy.read('.rocketflare.lock.json')).toBe(before)
    })
  }
})

describe('the guard and the command agree', () => {
  it("the guard's refusal of a hand edit to the lock names the command that writes a held record", () => {
    const { tier, rule } = classifyGuardPath('.rocketflare.lock.json', null, GUARD_RULES)
    expect(tier).toBe('generated')
    if (!rule) throw new Error('the lock has no guard rule')
    const said = generatedReason(rule, '.rocketflare.lock.json')
    expect(said).toContain('pnpm kit:upgrade --held <path> --reason')
    expect(said).toContain('--resolved')
  })
})

describe('a merge that declares a name twice', () => {
  const decide = (mine: string, target: string, base: string) => {
    const scratch = mkdtempSync(path.join(os.tmpdir(), 'rf-merge-'))
    made.push({ cleanup: () => rmSync(scratch, { recursive: true, force: true }) })
    return decidePackageFiles({
      prefix: 'packages/kit-alpha/',
      files: ['src/a.ts'],
      base: {
        version: '1.0.0',
        hash: () => 'b',
        read: () => ({ kind: 'file', bytes: Buffer.from(base) }),
      },
      target: {
        version: '1.0.1',
        hash: () => 't',
        read: () => ({ kind: 'file', bytes: Buffer.from(target) }),
      },
      app: () => ({ kind: 'file', bytes: Buffer.from(mine) }),
      held: {},
      scratch,
    })
  }
  const body = Array.from({ length: 20 }, (_, i) => `export const a${i + 1} = ${i + 1}\n`)

  it('a clean merge that would hold two declarations of one name is held, never written', () => {
    const base = body.join('')
    const mine = [
      ...body.slice(0, 3),
      'export function f() {\n  return 1\n}\n',
      ...body.slice(3),
    ].join('')
    const target = [
      ...body.slice(0, 17),
      'export function f() {\n  return 2\n}\n',
      ...body.slice(17),
    ].join('')
    const out = decide(mine, target, base)
    expect(out.writes).toEqual([])
    expect(out.conflicts).toHaveLength(1)
    expect(out.conflicts[0].why).toMatch(/declares f 2 times/)
    expect(out.held['packages/kit-alpha/src/a.ts'].base).toBe('1.0.0')
  })

  it('a clean merge with each name once is written', () => {
    const base = body.join('')
    const mine = body.join('').replace('a3 = 3', 'a3 = 30')
    const target = body.join('').replace('a17 = 17', 'a17 = 170')
    const out = decide(mine, target, base)
    expect(out.conflicts).toEqual([])
    expect(out.writes).toHaveLength(1)
  })
})
