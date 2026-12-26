// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/**
/**
 * A conflict is resolved during the upgrade, as in a git merge, and nothing records it
 * (`package-merge.mjs`): a text conflict is written into the app's file WITH its markers, listed
 * first, named in `state.json` `conflicted`, and `kit:verify` fails until it is resolved (it scans
 * every edited package file and every record's files, whichever upgrade wrote them); a
 * conflict that cannot be written so (not text, a link, a merge that places a name twice) keeps
 * the app's file, the kit's side beside the report, and says the change is not offered again. The
 * held records' flags are refused. Local git only (`fixtures/upgrade-kit.ts`).
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { decidePackageFiles } from '../../src/upgrade/package-merge.mjs'
import { verifyTree } from '../../src/upgrade/verify-lib.mjs'
import { type Copy, type Kit, kitRepo, renamedCopy } from './fixtures/upgrade-kit'
import { upgrade } from './fixtures/upgrade-run'

const ALPHA = 'packages/kit-alpha/src/alpha.ts'
const UPGRADE_BIN = path.resolve(import.meta.dirname, '../../bin/upgrade.mjs')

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

/** Both the app and release 1.0.1 change alpha5: a text conflict. */
function conflicted() {
  const { kit, copy } = scene()
  copy.write(ALPHA, copy.read(ALPHA).replace('alpha5 = 5', 'alpha5 = 50'))
  copy.commit('edit alpha5')
  kit.release('1.0.1', {
    [ALPHA]: kitAlpha(kit, [
      ['alpha5 = 5', 'alpha5 = 500'],
      ['alpha15 = 15', 'alpha15 = 150'],
    ]),
    'apps/web/src/home.ts': "export const title = 'Rocketflare'\nexport const home = '/h'\n",
  })
  return { kit, copy }
}

describe('a text conflict', () => {
  it('the plan says it first and counts it in its last line', () => {
    const { copy } = conflicted()
    const r = upgrade(copy, ['--to', '1.0.1'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.out).toContain('Conflicts (1), to resolve before the gate:')
    expect(r.out.split('\n').at(-1)).toMatch(/^\d+ items? left \(1 conflict to resolve first\)/)
    expect(r.plan.items[0]).toMatchObject({ kind: 'conflict', files: [ALPHA], base: '1.0.0' })
  })

  it('--apply writes the merge with its markers, names it in state.json, and kit:verify fails', () => {
    const { copy } = conflicted()
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    const text = copy.read(ALPHA)
    expect(text).toContain('<<<<<<< this app\nexport const alpha5 = 50\n')
    expect(text).toContain('export const alpha5 = 500\n>>>>>>> release 1.0.1')
    // The release's change elsewhere in the file is in already.
    expect(text).toContain('alpha15 = 150\n')
    const json = JSON.parse(readFileSync(r.report?.json ?? '', 'utf8'))
    expect(json.items[0]).toMatchObject({
      kind: 'conflict',
      files: [ALPHA],
      base: '1.0.0',
      diff: `conflicts/${ALPHA}.diff`,
    })
    expect(json.items[0].why).toContain('kit:verify')
    expect(existsSync(path.join(copy.root, '.upgrade/1.0.1', json.items[0].diff))).toBe(true)
    const md = readFileSync(r.report?.md ?? '', 'utf8')
    expect(md.split('\n').filter(l => l.startsWith('## '))[1]).toBe(
      '## Conflicts (resolve before the gate)'
    )
    const state = JSON.parse(copy.read('.upgrade/1.0.1/state.json'))
    expect(state.conflicted).toEqual([ALPHA])
    expect(copy.exists('.rocketflare.lock.json')).toBe(false)

    const verified = verifyTree(copy.root)
    expect(verified.exitCode).toBe(1)
    expect(verified.conflictMarkers).toEqual([{ path: ALPHA, line: 5 }])
    expect(
      verified.packages?.find(p => p.id === 'kit-alpha')?.differences.map(d => d.kind)
    ).toContain('conflict-markers')

    // Resolved by hand: the gate's first step passes (an edit is reported, never a failure).
    copy.write(
      ALPHA,
      text.replace(/<<<<<<< this app\n([^\n]*\n)=======\n[^\n]*\n>>>>>>> release 1\.0\.1\n/, '$1')
    )
    const after = verifyTree(copy.root)
    expect(after.exitCode).toBe(0)
    expect(after.conflictMarkers).toEqual([])
  })

  it('--apply runs every command that can run, defers those that parse the sources, exits 0', () => {
    const { copy } = conflicted()
    // Were they run over the markers, the source readers would fail as a real one does.
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'], {
      respond: line =>
        /plugin-api-doc|unit-doors|drizzle-kit/.test(line)
          ? { status: 1, output: 'Encountered diff marker' }
          : undefined,
    })
    expect(r.exitCode, r.out).toBe(0)
    expect(r.commands.some(c => /plugin-api-doc|unit-doors|drizzle-kit/.test(c))).toBe(false)
    expect(r.commands).toContain('pnpm install --no-frozen-lockfile')
    expect(r.commands).toContain('pnpm types')
    expect(r.commands).toContain('node packages/kit-tools/bin/test-tiers.mjs --write')
    const after =
      'node packages/kit-tools/bin/plugin-api-doc.mjs && node packages/kit-tools/bin/unit-doors.mjs && pnpm db:generate --name kit-1-0-1'
    expect(r.out).toContain(
      `Once every conflict below is resolved (no marker left), run:\n  ${after}`
    )
    expect(r.plan.status).toBe('applied')
    expect(
      r.plan.items.find((i: { kind: string }) => i.kind === 'commands-deferred')
    ).toMatchObject({
      files: [ALPHA],
      commands: ['plugin-api-doc', 'unit-doors', 'db-generate'],
      command: after,
    })
    const state = JSON.parse(copy.read('.upgrade/1.0.1/state.json'))
    expect(state.phase).toBe('done')
    expect(state.commands.find((c: { id: string }) => c.id === 'unit-doors').status).toBe(
      'deferred: conflict markers outstanding'
    )
    expect(readFileSync(r.report?.md ?? '', 'utf8')).toContain(
      'Once every conflict marker is resolved, run:'
    )

    // No conflict: every command runs, nothing deferred.
    const clean = scene()
    clean.kit.release('1.0.1', { [ALPHA]: kitAlpha(clean.kit, [['alpha5 = 5', 'alpha5 = 6']]) })
    const ok = upgrade(clean.copy, ['--to', '1.0.1', '--apply'])
    expect(ok.exitCode, ok.out).toBe(0)
    expect(ok.commands.filter(c => /plugin-api-doc|unit-doors|drizzle-kit/.test(c))).toHaveLength(3)
    expect(ok.plan.items.some((i: { kind: string }) => i.kind === 'commands-deferred')).toBe(false)
  })

  it('drizzle-kit waits only for a marker in a file the schema reaches', () => {
    const BARREL = 'apps/web/src/db/schema/index.ts'
    const run = (barrel: string) => {
      const { copy } = conflicted()
      copy.write(BARREL, barrel)
      copy.commit('a schema barrel')
      return upgrade(copy, ['--to', '1.0.1', '--apply'])
    }
    // The barrel reaches brand.ts only: the marker in alpha.ts does not stop the migration.
    const apart = run("export * from '../../brand'\nimport type { X } from 'drizzle-orm'\n")
    expect(apart.exitCode, apart.out).toBe(0)
    expect(apart.commands.some(c => /drizzle-kit generate/.test(c))).toBe(true)
    expect(
      apart.plan.items.find((i: { kind: string }) => i.kind === 'commands-deferred')
    ).toMatchObject({ commands: ['plugin-api-doc', 'unit-doors'] })
    // The barrel reaches alpha.ts (a re-export): deferred, and the command
    // to finish is `pnpm db:generate`, which reorders the foreign keys as the upgrade does.
    const through = run(
      "export { brand } from '../../brand'\nexport * from '../../../../../packages/kit-alpha/src/alpha'\n"
    )
    expect(through.commands.some(c => /drizzle-kit generate/.test(c))).toBe(false)
    expect(
      through.plan.items.find((i: { kind: string }) => i.kind === 'commands-deferred')?.command
    ).toMatch(/&& pnpm db:generate --name kit-1-0-1$/)
  })

  it('a marker in a test file does not stop drizzle-kit, nor an import named in a JSDoc', () => {
    const TEST = 'packages/kit-alpha/tests/alpha.test.ts'
    const kit = kitRepo({ [TEST]: 'export const t = 1\n' })
    const copy = renamedCopy(kit)
    made.push(copy, kit)
    copy.write(TEST, 'export const t = 2\n')
    // The plugin barrel's JSDoc shape: an example path that names no file.
    copy.write(
      'apps/web/src/db/schema/index.ts',
      "/**\n * One line per plugin:\n *\n *     export * from './approvals/db/schema'\n */\nexport * from '../../brand' // see https://example.com/x\n"
    )
    copy.commit('the app edits a kit test; a schema barrel')
    kit.release('1.0.1', { [TEST]: 'export const t = 3\n' })
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(readFileSync(path.join(copy.root, TEST), 'utf8')).toContain('<<<<<<<')
    expect(r.commands.some(c => /drizzle-kit generate/.test(c))).toBe(true)
  })

  it('the next upgrade merges from the release the app is on: nothing was recorded', () => {
    const { kit, copy } = conflicted()
    expect(upgrade(copy, ['--to', '1.0.1', '--apply']).exitCode).toBe(0)
    copy.write(
      ALPHA,
      copy
        .read(ALPHA)
        .replace(/<<<<<<< [\s\S]*?>>>>>>> release 1\.0\.1\n/, 'export const alpha5 = 50\n')
    )
    copy.commit('upgrade to 1.0.1, alpha5 kept')
    kit.release('1.0.2', { [ALPHA]: kitAlpha(kit, [['alpha18 = 18', 'alpha18 = 180']]) })
    const r = upgrade(copy, ['--to', '1.0.2', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.plan.packages.conflicts).toEqual([])
    expect(r.plan.packages.merged).toEqual([{ id: 'kit-alpha', path: ALPHA, base: '1.0.1' }])
    const text = copy.read(ALPHA)
    expect(text).toContain('alpha5 = 50\n')
    expect(text).toContain('alpha18 = 180\n')
  })
})

describe('kit:verify finds every marker an upgrade could have left', () => {
  it("in an edited package file the last upgrade's record does not name, and in an older record's file", () => {
    const { kit, copy } = scene()
    kit.release('1.0.1', {
      'apps/web/src/home.ts': "export const title = 'Rocketflare'\nexport const home = '/h'\n",
    })
    expect(upgrade(copy, ['--to', '1.0.1', '--apply']).exitCode).toBe(0)
    // This upgrade conflicted nowhere: its record names no file.
    expect(JSON.parse(copy.read('.upgrade/1.0.1/state.json')).conflicted).toEqual([])
    expect(verifyTree(copy.root).exitCode).toBe(0)
    // A later merge that keeps no record (a plugin upgrade's) left markers in a package file.
    const marked = (keep: string) =>
      `<<<<<<< this app\n${keep}\n=======\nexport const other = 1\n>>>>>>> release 2.0.0\n`
    copy.write(ALPHA, `${marked('export const mine = 1')}${copy.read(ALPHA)}`)
    // And an older upgrade's record names a file that still holds its markers.
    const older = 'apps/web/src/older.ts'
    copy.write(older, marked('export const older = 1'))
    copy.write('.upgrade/1.0.0/state.json', JSON.stringify({ format: 1, conflicted: [older] }))
    const verified = verifyTree(copy.root)
    expect(verified.exitCode).toBe(1)
    expect(verified.conflictMarkers).toEqual([
      { path: older, line: 1 },
      { path: ALPHA, line: 1 },
    ])
  })
})

describe('a conflict that cannot be written with markers', () => {
  const decide = (input: {
    base: Buffer
    mine: Buffer
    target: Buffer
    rel?: string
    parse?: null
  }) => {
    const scratch = mkdtempSync(path.join(os.tmpdir(), 'rf-merge-'))
    made.push({ cleanup: () => rmSync(scratch, { recursive: true, force: true }) })
    return decidePackageFiles({
      prefix: 'packages/kit-alpha/',
      files: [input.rel ?? 'src/a.ts'],
      base: {
        version: '1.0.0',
        hash: () => 'b',
        read: () => ({ kind: 'file', bytes: input.base }),
      },
      target: {
        version: '1.0.1',
        hash: () => 't',
        read: () => ({ kind: 'file', bytes: input.target }),
      },
      app: () => ({ kind: 'file', bytes: input.mine }),
      scratch,
      ...(input.parse === null ? { parse: null, missing: 'no parser in this test' } : {}),
    })
  }

  it('not text: the app file kept, the release file beside the report, not offered again', () => {
    const out = decide({
      rel: 'assets/logo.bin',
      base: Buffer.from([0, 1, 2]),
      mine: Buffer.from([0, 1, 3]),
      target: Buffer.from([0, 1, 4]),
    })
    expect(out.writes).toEqual([])
    expect(out.conflicts).toEqual([
      {
        path: 'packages/kit-alpha/assets/logo.bin',
        kind: 'conflict-kept',
        base: '1.0.0',
        why: 'not text: not merged',
        diff: 'conflicts/packages/kit-alpha/assets/logo.bin.diff',
        kit: 'conflicts/packages/kit-alpha/assets/logo.bin.new',
      },
    ])
    expect(out.diffs.map(d => d.path).sort()).toEqual([
      'conflicts/packages/kit-alpha/assets/logo.bin.diff',
      'conflicts/packages/kit-alpha/assets/logo.bin.new',
    ])
  })

  it('a clean merge that places a name twice: the app file kept, the merge beside the report', () => {
    const base = Buffer.from('export const a = 1\n\nexport const z = 26\n')
    // The app's own `c` too: its change is not wholly the release's.
    const mine = Buffer.from(
      'export const a = 1\nexport const b = 2\nexport const c = 3\n\nexport const z = 26\n'
    )
    const target = Buffer.from('export const a = 1\n\nexport const z = 26\nexport const b = 2\n')
    const out = decide({ base, mine, target, parse: null })
    expect(out.writes).toEqual([])
    expect(out.conflicts).toHaveLength(1)
    expect(out.conflicts[0]).toMatchObject({
      kind: 'conflict-kept',
      conflict: 'conflicts/packages/kit-alpha/src/a.ts.conflict',
      kit: 'conflicts/packages/kit-alpha/src/a.ts.new',
    })
    expect(out.conflicts[0].why).toMatch(/declares b 2 times/)
  })

  it("an app that backported the release's change: the release's file taken, said so", () => {
    // The app added `b` (as the release does, elsewhere); the release also changes `a` and `z`.
    const base = Buffer.from('export const a = 1\n\nexport const z = 26\n')
    const mine = Buffer.from('export const a = 1\n  export const b = 2\n\nexport const z = 26\n')
    const target = Buffer.from(
      'export const a = 10\n\nexport const z = 260\nexport const b = 2\nexport const y = 25\n'
    )
    const out = decide({ base, mine, target, parse: null })
    expect(out.conflicts).toEqual([])
    expect(out.writes).toEqual([
      { path: 'packages/kit-alpha/src/a.ts', entry: { kind: 'file', bytes: target } },
    ])
    expect(out.notes).toEqual([
      {
        path: 'packages/kit-alpha/src/a.ts',
        note: expect.stringContaining("the app's change is already in the release"),
      },
    ])
    // Both placed it at one spot: a clean merge with one `b`, as before.
    const sameSpot = Buffer.from('export const a = 1\nexport const b = 2\n\nexport const z = 260\n')
    const clean = decide({ base, mine: sameSpot, target: sameSpot, parse: null })
    expect(clean.writes).toEqual([])
    // A line the app removed that the release keeps: not the release's change, so not taken.
    const k = 'export const k = 0\n'
    const removed = decide({
      base: Buffer.from(`${k}${base}`),
      mine: Buffer.from(`export const b = 2\n${base}`),
      target: Buffer.from(`${k}${target}`),
      parse: null,
    })
    expect(removed.notes).toEqual([])
    expect(removed.conflicts).toHaveLength(1)
  })

  it("a backport with the app's own JSDoc elsewhere: the comments are not compared, the code is", () => {
    const base = Buffer.from(
      'export const config = {\n  /** The first. */\n  a: csvList,\n\n  z: flag,\n}\n'
    )
    // The app adds `admins` at the end, with its own short JSDoc.
    const mine = Buffer.from(
      'export const config = {\n  /** The first. */\n  a: csvList,\n\n  z: flag,\n  // Admins.\n  admins: csvList,\n}\n'
    )
    // The release adds it after `a`, with a longer JSDoc, and changes `z` and adds `y`.
    const target = Buffer.from(
      'export const config = {\n  /** The first. */\n  a: csvList,\n  /**\n   * The admins: a comma-separated list,\n   * read at sign-in.\n   */\n  admins: csvList,\n\n  z: strictFlag,\n  y: flag,\n}\n'
    )
    const out = decide({ base, mine, target, parse: null })
    expect(out.conflicts).toEqual([])
    expect(out.writes).toEqual([
      { path: 'packages/kit-alpha/src/a.ts', entry: { kind: 'file', bytes: target } },
    ])
    expect(out.notes[0].note).toContain("the app's change is already in the release")
    // A code line the app added that the release lacks still keeps the app's file.
    const more = decide({
      base,
      mine: Buffer.from(
        mine.toString().replace('  admins: csvList,\n', '  admins: csvList,\n  owners: csvList,\n')
      ),
      target,
      parse: null,
    })
    expect(more.notes).toEqual([])
    expect(more.conflicts).toHaveLength(1)
  })

  it("the report says plainly that the kit's change is not offered again", () => {
    const LOGO = 'packages/kit-alpha/src/logo.bin'
    const kit = kitRepo({ [LOGO]: Buffer.from([0, 1, 1]) })
    const copy = renamedCopy(kit)
    made.push(copy, kit)
    copy.write(LOGO, Buffer.from([0, 9, 9]))
    copy.commit('the app draws its own')
    kit.release('1.0.1', { [LOGO]: Buffer.from([0, 2, 2]) })
    const r = upgrade(copy, ['--to', '1.0.1'])
    expect(r.exitCode, r.out).toBe(0)
    const item = r.plan.items.find((i: { kind: string }) => i.kind === 'conflict-kept')
    expect(item).toMatchObject({ files: [LOGO], base: '1.0.0', kit: `conflicts/${LOGO}.new` })
    expect(item.why).toContain('does not offer the change again')
    const md = readFileSync(r.report?.md ?? '', 'utf8')
    expect(md).toContain("the kit's change is not offered again after this upgrade")
    expect(r.out).toContain('Not offered again after this upgrade')
  })
})

describe('the held records of 1.0–1.5', () => {
  for (const flag of ['--held', '--reason', '--resolved']) {
    it(`${flag} is refused: there is nothing to record`, () => {
      const r = spawnSync(process.execPath, [UPGRADE_BIN, flag, ALPHA], { encoding: 'utf8' })
      expect(r.status).toBe(2)
      expect(r.stderr).toContain(
        'this release has no held records: resolve the conflict in the file; the upgrade is done when `pnpm gate` passes'
      )
    })
  }
})
