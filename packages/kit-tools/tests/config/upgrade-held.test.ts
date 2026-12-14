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
import { decidePackageFiles, mergeBreaks } from '../../src/upgrade/package-merge.mjs'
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

  // The shape seen in an app's upgrade of kit-sdk's `uploads.ts`: the app had added the release's
  // re-export of two kit-core functions at the end, the release added it after the imports, and the
  // merge kept both lists, every name exported twice, and called itself clean.
  const UPLOADS_HEAD = [
    "import type { RequestCtx } from './http'\n",
    "import type { PluginBindings, StorageService } from './types'\n",
    '\n',
  ]
  const REEXPORT = [
    'export {\n',
    '  type RecordStoredFileInput,\n',
    '  recordStoredFile,\n',
    '  type StoreUploadInput,\n',
    '  storeUploadedFile,\n',
    "} from '@rocketflare/kit-core/files/internal/storage'\n",
    "export type { FileRow } from '@rocketflare/kit-core/files/internal/tables/files'\n",
    '\n',
  ]
  const uploadsBody = Array.from(
    { length: 12 },
    (_, i) => `export interface Upload${i} {\n  id${i}: string\n}\n\n`
  )

  it('the same re-export list added in two places (uploads.ts): held, each name named', () => {
    const base = [...UPLOADS_HEAD, ...uploadsBody].join('')
    const mine = [...UPLOADS_HEAD, ...uploadsBody, ...REEXPORT].join('')
    const target = [...UPLOADS_HEAD, ...REEXPORT, ...uploadsBody].join('')
    const out = decide(mine, target, base)
    expect(out.writes).toEqual([])
    expect(out.conflicts).toHaveLength(1)
    const why = out.conflicts[0].why
    for (const name of [
      'FileRow',
      'RecordStoredFileInput',
      'StoreUploadInput',
      'recordStoredFile',
      'storeUploadedFile',
    ]) {
      expect(why).toContain(`${name} 2 times`)
    }
    expect(why).toMatch(/exports/)
    expect(out.diffs.some(d => d.path.endsWith('.conflict'))).toBe(true)
  })

  it('the same import added in two places: held', () => {
    const base = [...UPLOADS_HEAD, ...uploadsBody].join('')
    const mine = ["import type { AccessScope } from './access'\n", base].join('')
    const target = [
      ...UPLOADS_HEAD,
      ...uploadsBody.slice(0, 6),
      "import type { AccessScope as Scope } from './access'\n",
      ...uploadsBody.slice(6),
    ].join('')
    // `as Scope` binds another name: no duplicate. The same binding twice is one.
    expect(decide(mine, target, base).conflicts).toEqual([])
    const same = target.replace('AccessScope as Scope', 'AccessScope')
    const out = decide(mine, same, base)
    expect(out.conflicts).toHaveLength(1)
    expect(out.conflicts[0].why).toMatch(/AccessScope 2 times/)
  })

  it('a name re-exported once and declared once, on each side as in the merge: written', () => {
    const decl = 'const local = 1\nexport { local }\n'
    const base = [...UPLOADS_HEAD, ...uploadsBody].join('')
    const mine = [...UPLOADS_HEAD, decl, ...uploadsBody].join('')
    const target = [
      ...UPLOADS_HEAD,
      decl,
      ...uploadsBody.slice(0, 11),
      'export const z = 1\n',
    ].join('')
    const out = decide(mine, target, base)
    expect(out.conflicts).toEqual([])
    expect(out.writes).toHaveLength(1)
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

/**
 * A clean merge that a parser sees is broken: the same name twice inside one object literal, type
 * or class, which `git merge-file` cannot tell from two different lines. The shape seen in an app's
 * upgrade: the app and the release each added one var to kit-core's vars object, in different
 * places, and the merge kept both (TS1117 at the typecheck).
 */
describe('a merge that repeats a name inside one object, type or class', () => {
  const decide = (mine: string, target: string, base: string, file = 'src/config.ts') => {
    const scratch = mkdtempSync(path.join(os.tmpdir(), 'rf-merge-'))
    made.push({ cleanup: () => rmSync(scratch, { recursive: true, force: true }) })
    return decidePackageFiles({
      prefix: 'packages/kit-core/',
      files: [file],
      base: { version: '1.5.0', hash: () => 'b', read: () => entry(base) },
      target: { version: '1.6.0', hash: () => 't', read: () => entry(target) },
      app: () => entry(mine),
      held: {},
      scratch,
    })
  }
  const entry = (text: string) => ({ kind: 'file' as const, bytes: Buffer.from(text) })
  const vars = Array.from({ length: 20 }, (_, i) => `  VAR_${i + 1}: z.string().optional(),\n`)
  /** kit-core's `src/config.ts`, as a vars schema: `extra` lines go after the vars named. */
  const config = (extra: Record<number, string> = {}) =>
    [
      "import { z } from 'zod'\n",
      '\n',
      '/** The kit-core vars, each documented beside its schema. */\n',
      'export const coreVars = z.object({\n',
      "  APP_ENV: z.enum(['development', 'staging', 'production']),\n",
      ...vars.flatMap((v, i) => [v, ...(extra[i + 1] ? [extra[i + 1]] : [])]),
      '})\n',
      '\n',
      'export type CoreVars = z.infer<typeof coreVars>\n',
    ].join('')
  const FROM = '  RESEND_FROM: z.string().optional(),\n'

  it('both sides add one var to the vars object, in different places: held, the key and lines named', () => {
    const out = decide(config({ 3: FROM }), config({ 17: FROM }), config())
    expect(out.writes).toEqual([])
    expect(out.merged).toEqual([])
    expect(out.conflicts).toHaveLength(1)
    const why = out.conflicts[0].why
    expect(why).toContain('RESEND_FROM 2 times (lines 9, 24)')
    expect(why).toContain('in the object at `coreVars › z.object()`')
    expect(out.held['packages/kit-core/src/config.ts'].base).toBe('1.5.0')
    expect(out.diffs.some(d => d.path.endsWith('config.ts.conflict'))).toBe(true)
  })

  it('each side adds a different var: written', () => {
    const other = '  RESEND_REPLY_TO: z.string().optional(),\n'
    const out = decide(config({ 3: FROM }), config({ 17: other }), config())
    expect(out.conflicts).toEqual([])
    expect(out.merged).toHaveLength(1)
  })

  it('a duplicate either side already had is not the merge’s', () => {
    const twice = config({ 3: FROM, 5: FROM })
    const out = decide(
      twice,
      config({ 17: '  OTHER: z.string(),\n', 3: FROM, 5: FROM }),
      config({ 3: FROM, 5: FROM })
    )
    expect(out.conflicts).toEqual([])
    expect(out.writes).toHaveLength(1)
  })

  const lines = (n: number, word: string) =>
    Array.from({ length: n }, (_, i) => `  ${word}${i + 1}: number\n`).join('')

  it('a member added twice to one interface, and one to one class: held, each named', () => {
    const base = `export interface Limits {\n${lines(16, 'm')}}\n\nexport class Box {\n${lines(16, 'p')}}\n`
    const mine = base
      .replace('  m2: number\n', '  m2: number\n  extra: number\n')
      .replace('  p2: number\n', '  p2: number\n  size = 1\n')
    const target = base
      .replace('  m15: number\n', '  m15: number\n  extra: number\n')
      .replace('  p15: number\n', '  p15: number\n  size = 2\n')
    const out = decide(mine, target, base, 'src/limits.ts')
    expect(out.conflicts).toHaveLength(1)
    const why = out.conflicts[0].why
    expect(why).toMatch(/repeats extra 2 times \(lines \d+, \d+\) in the type at `Limits`/)
    expect(why).toMatch(/repeats size 2 times \(lines \d+, \d+\) in the class at `Box`/)
  })

  it('an element added to one array of objects on each side: written (two objects, one key each)', () => {
    const items = Array.from({ length: 16 }, (_, i) => `  { id: 'i${i + 1}' },\n`)
    const list = (extra: Record<number, string> = {}) =>
      `export const items = [\n${items.flatMap((x, i) => [x, ...(extra[i + 1] ? [extra[i + 1]] : [])]).join('')}]\n`
    const out = decide(
      list({ 2: "  { id: 'mine' },\n" }),
      list({ 15: "  { id: 'kit' },\n" }),
      list(),
      'src/items.ts'
    )
    expect(out.conflicts).toEqual([])
    expect(out.merged).toHaveLength(1)
  })

  it('a getter and a setter of one name, and an overload, are not duplicates', () => {
    const base = `export const o = {\n${lines(16, 'k').replaceAll(': number', ': 1,')}}\n`
    const mine = base.replace('  k2: 1,\n', '  k2: 1,\n  get v() {\n    return 1\n  },\n')
    const target = base.replace('  k15: 1,\n', '  k15: 1,\n  set v(x: number) {},\n')
    expect(decide(mine, target, base, 'src/o.ts').conflicts).toEqual([])
    const f = 'export function f(a: string): void\nexport function f(a?: string) {}\n'
    expect(mergeBreaks('src/f.ts', Buffer.from(f), Buffer.from(f), Buffer.from(f)).twice).toEqual(
      []
    )
  })

  it('a merge that does not parse, though each side does: held, the error named', () => {
    const good = Buffer.from('export const a = { x: 1 }\n')
    const r = mergeBreaks('src/a.ts', Buffer.from('export const a = { x: 1 \n'), good, good)
    expect(r.unparsable).toMatch(/line 1|line 2/)
  })

  it('without the parser, the top-level count stands in', () => {
    const one = Buffer.from('export const a = 1\n')
    const two = Buffer.from('export const a = 1\nexport const a = 1\n')
    const r = mergeBreaks('src/a.ts', two, one, one, { parse: null, missing: 'not installed' })
    expect(r.twice.map(d => [d.name, d.kind])).toEqual([['a', 'declares']])
    expect(r.lineCountOnly).toBe('not installed')
    expect(mergeBreaks('src/a.ts', one, one, one).lineCountOnly).toBeNull()
    // A key repeated in an object is what only the parser sees.
    const obj = Buffer.from('export const o = {\n  a: 1,\n  a: 1,\n}\n')
    const once = Buffer.from('export const o = {\n  a: 1,\n}\n')
    expect(mergeBreaks('src/o.ts', obj, once, once, { parse: null }).twice).toEqual([])
    expect(mergeBreaks('src/o.ts', obj, once, once).twice.map(d => d.name)).toEqual(['a'])
  })

  it('a clean merge checked without the parser is listed with why', () => {
    const scratch = mkdtempSync(path.join(os.tmpdir(), 'rf-merge-'))
    made.push({ cleanup: () => rmSync(scratch, { recursive: true, force: true }) })
    const entry = (text: string) => ({ kind: 'file' as const, bytes: Buffer.from(text) })
    const out = decidePackageFiles({
      prefix: 'packages/kit-core/',
      files: ['src/config.ts'],
      base: { version: '1.5.0', hash: () => 'b', read: () => entry(config()) },
      target: { version: '1.6.0', hash: () => 't', read: () => entry(config({ 17: FROM })) },
      app: () => entry(config({ 3: FROM })),
      held: {},
      scratch,
      parse: null,
      missing: 'oxc-parser could not be loaded',
    })
    // The duplicated key goes unseen: written, and listed as checked by line count only.
    expect(out.merged).toHaveLength(1)
    expect(out.lineCountOnly).toEqual([
      { path: 'packages/kit-core/src/config.ts', why: 'oxc-parser could not be loaded' },
    ])
  })
})
