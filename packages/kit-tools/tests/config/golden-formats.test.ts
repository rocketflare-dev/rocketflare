/**
 * The files 1.0.0 freezes, as committed examples (`fixtures/golden/`), held against the code that
 * writes each today. After 1.0.0 an app's tools read files a newer or older kit-tools wrote, so a
 * format may only grow: these examples are 1.0.0's bytes, and each case builds the same file with
 * today's writer and compares their SHAPES (every key, and each value's type, recursively). A
 * writer that renames, drops or retypes a field fails here; one that adds a field fails too, so
 * the addition is a decision: add it to the example in the same commit, and say so in the note.
 * Each example is also read back by today's reader (a later reader must still read 1.0.0's).
 *
 * The files: the lock (`bornLock`, then `kit:own … patch --save`), a patch and its ownership
 * record (`kit:own`), a plugin package's `release.json` (`buildPluginRelease`), the upgrade's
 * `report.json` (`runUpgrade`), and an app's `.rocketflare.json` (the kit's own file for the kit's
 * keys, the rename's `app`, `kit:own`'s `ownership`).
 *
 * `GOLDEN_WRITE=1` rewrites the examples from today's writers: only when a format change is
 * deliberate, and never after 1.0.0 for a field that changed meaning (that raises `format`).
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { applyPlan, planOwn } from '../../src/upgrade/own-lib.mjs'
import { readOwnership } from '../../src/upgrade/ownership.mjs'
import {
  KIT_MANIFEST_FORMAT,
  kitManifestProblem,
  pluginManifestProblem,
  readLock,
  readReplanted,
} from '../../src/upgrade/release-manifest.mjs'
import { installPlugin, PLUGIN_PACKAGE } from './fixtures/plugin-package'
import { sealedTree } from './fixtures/sealed-tree'
import { kitRepo, renamedCopy } from './fixtures/upgrade-kit'
import { upgrade } from './fixtures/upgrade-run'

const GOLDEN = path.join(import.meta.dirname, 'fixtures/golden')
const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const WRITE = process.env.GOLDEN_WRITE === '1'

/**
 * A value's shape: an object's keys (sorted) with their shapes, an array's element shapes (each
 * distinct one once), a scalar's type. `records` names the paths (`a.b`, `*` for any key) whose
 * keys are data, not fields (a package id, a file path): their values must share one shape.
 */
function shapeOf(value: unknown, records: readonly string[] = [], at = ''): unknown {
  if (value === null) return 'null'
  if (Array.isArray(value)) {
    const shapes = value.map(v => JSON.stringify(shapeOf(v, records, `${at}[]`)))
    return [...new Set(shapes)].sort().map(s => JSON.parse(s))
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
    if (records.some(r => matches(r, at))) {
      const shapes = entries.map(([, v]) => JSON.stringify(shapeOf(v, records, `${at}.*`)))
      return { '<record>': [...new Set(shapes)].sort().map(s => JSON.parse(s)) }
    }
    return Object.fromEntries(
      entries
        .map(([k, v]) => [k, shapeOf(v, records, at ? `${at}.${k}` : k)] as const)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    )
  }
  return typeof value
}

function matches(pattern: string, at: string): boolean {
  const p = pattern.split('.')
  const a = at.split('.')
  return p.length === a.length && p.every((part, i) => part === '*' || part === a[i])
}

const cleanups: (() => void)[] = []
afterAll(() => {
  for (const c of cleanups) c()
})

/**
 * `manifest` with each of the kit's example surfaces (`kind: 'example'`) under a neutral name —
 * its id, and the agent key or domain id its anchor names — wherever it appears: the shape is
 * what is compared, and a kit package's test names no example (`example-surfaces.test.ts`).
 */
function neutralExamples<T>(manifest: T): T {
  const surfaces = (manifest as { surfaces?: { id: string; kind?: string; anchor?: string }[] })
    .surfaces
  const tokens = new Set<string>()
  for (const s of surfaces ?? []) {
    if (s.kind !== 'example') continue
    tokens.add(s.id)
    const key =
      /\/examples\/([a-z0-9-]+)\.ts$/.exec(s.anchor ?? '')?.[1] ??
      /^apps\/web\/src\/([a-z0-9-]+)\/index\.ts$/.exec(s.anchor ?? '')?.[1]
    if (key) tokens.add(key)
  }
  let text = JSON.stringify(manifest)
  ;[...tokens]
    .sort((a, b) => b.length - a.length || a.localeCompare(b))
    .forEach((token, i) => {
      text = text.replace(new RegExp(`(?<![a-z0-9-])${token}(?![a-z0-9-])`, 'g'), `sample-${i + 1}`)
    })
  return JSON.parse(text) as T
}

/** The example `name`, or (under `GOLDEN_WRITE=1`) today's `text` written as it. */
function golden(name: string, text: string): string {
  const file = path.join(GOLDEN, name)
  if (WRITE) {
    mkdirSync(GOLDEN, { recursive: true })
    writeFileSync(file, text)
  }
  return readFileSync(file, 'utf8')
}

/** A copy patched by `kit:own`: open, edit, `--save`. Its lock, patch and manifest. */
function patchedCopy() {
  const t = sealedTree({
    files: {
      'packages/kit-alpha/package.json': `${JSON.stringify({
        name: '@rocketflare/kit-alpha',
        version: '1.0.0',
        exports: { './alpha': './src/alpha.ts' },
      })}\n`,
      'packages/kit-alpha/src/alpha.ts': "export const alpha = 'a'\n",
    },
  })
  cleanups.push(() => rmSync(t.root, { recursive: true, force: true }))
  const reason = 'Changes the alpha constant the billing proxy reads'
  for (const request of [
    { piece: 'kit-alpha', mode: 'patch' as const, reason, kind: 'fix' as const },
    null,
    { piece: 'kit-alpha', mode: 'patch' as const, save: true },
  ]) {
    if (request === null) {
      t.write('packages/kit-alpha/src/alpha.ts', "export const alpha = 'A'\n")
      continue
    }
    const plan = planOwn(t.root, request)
    if (plan.refusal) throw new Error(plan.refusal.reason)
    applyPlan(t.root, plan)
  }
  const read = (rel: string) => readFileSync(path.join(t.root, rel), 'utf8')
  return {
    root: t.root,
    lock: read('.rocketflare.lock.json'),
    patch: read('patches/kit-alpha.patch'),
    manifest: JSON.parse(read('.rocketflare.json')),
  }
}

describe('1.0.0 formats: the committed example matches what today writes', () => {
  const patched = patchedCopy()

  it('.rocketflare.lock.json: born by the rename, then a patch saved', () => {
    const example = golden('rocketflare.lock.json', patched.lock)
    const records = ['packages', 'packages.*.files', 'scaffold', 'plugins']
    expect(shapeOf(JSON.parse(patched.lock), records)).toEqual(
      shapeOf(JSON.parse(example), records)
    )
    expect(JSON.parse(example).format).toBe(1)
  })

  it('patches/<package>.patch: git diff output, byte for byte', () => {
    expect(patched.patch).toBe(golden('kit-alpha.patch', patched.patch))
  })

  it('.rocketflare.json `ownership`: the patch record kit:own writes', () => {
    const record = patched.manifest.ownership['kit-alpha']
    const example = JSON.parse(
      golden('ownership-patch.json', `${JSON.stringify(record, null, 2)}\n`)
    )
    expect(shapeOf(record)).toEqual(shapeOf(example))
    expect(example).toMatchObject({ mode: 'patch', kind: 'fix' })
    expect(readOwnership({ ownership: { 'kit-alpha': example } }).problems).toEqual([])
  })

  it("a plugin package's release.json: buildPluginRelease", () => {
    const t = sealedTree()
    cleanups.push(() => rmSync(t.root, { recursive: true, force: true }))
    const { text } = installPlugin(t.root)
    const example = golden('plugin-release.json', text)
    const records = ['files', 'scaffold', 'dependencies', 'dependencies.*', 'peerDependencies']
    expect(shapeOf(JSON.parse(text), records)).toEqual(shapeOf(JSON.parse(example), records))
    expect(pluginManifestProblem(JSON.parse(example), PLUGIN_PACKAGE)).toBeNull()
  })

  // A copy renamed from the fixture kit (its `.rocketflare.json` is the kit's, stamped as the
  // rename stamps it), planning an upgrade to a later release.
  const kit = kitRepo()
  const copy = renamedCopy(kit)
  cleanups.push(() => {
    copy.cleanup()
    kit.cleanup()
  })

  it("the upgrade's report.json: runUpgrade's plan of a later release", () => {
    kit.release('1.0.1', { 'apps/web/src/home.ts': "export const home = '/home'\n" })
    const ran = upgrade(copy, ['--to', '1.0.1'])
    if (!ran.report) throw new Error(`no report: ${ran.out}`)
    // The run's own facts (paths under a temporary directory, commits) are values, not shape.
    const written = JSON.parse(readFileSync(ran.report.json, 'utf8'))
    // The kit repository it read is a temporary directory: written as a fixed path, so a re-record
    // does not carry this machine's.
    if (written.source) written.source.repo = '/tmp/rf-upkit'
    const text = `${JSON.stringify(written, null, 2)}\n`
    const example = golden('report.json', text)
    const records: string[] = []
    expect(shapeOf(JSON.parse(text), records)).toEqual(shapeOf(JSON.parse(example), records))
    expect(JSON.parse(example).format).toBe(1)
  })

  it(".rocketflare.json: an app's, read by today's readers, every key still in this checkout's file", () => {
    // The kit's committed file, stamped as the rename stamps a copy's (`app`, `kit.commit`, the
    // kit-only key dropped; `upgrade-kit.ts` `renamedCopy` does the same), with kit:own's record.
    const kitFile = JSON.parse(readFileSync(path.join(REPO_ROOT, '.rocketflare.json'), 'utf8'))
    const stamped = {
      ...kitFile,
      app: copy.manifest().app,
      kit: { ...kitFile.kit, commit: copy.manifest().kit.commit },
      ownership: patched.manifest.ownership,
    }
    delete stamped.retiredSurfaces
    delete stamped.$retiredSurfaces
    const shown = neutralExamples(stamped)
    const example = JSON.parse(golden('rocketflare.json', `${JSON.stringify(shown, null, 2)}\n`))
    // Every key the frozen example holds is still in this checkout's file, read by today's readers.
    // A copy's file may hold more (`replanted`, its own keys); that the kit's own file holds
    // exactly the example's keys is the kit's claim, in `tests/kit-only/golden-rocketflare-json`.
    const records = ['ownership', 'overrides']
    const now = shapeOf(shown, records) as Record<string, unknown>
    for (const [key, shape] of Object.entries(shapeOf(example, records) as Record<string, unknown>))
      if (key in now && typeof shape !== 'object') expect(now[key], key).toEqual(shape)
    expect(Object.keys(example).filter(k => !(k in now))).toEqual([])
    expect(example.format ?? 1).toBe(KIT_MANIFEST_FORMAT)
    expect(kitManifestProblem(example)).toBeNull()
    expect(readOwnership(example).problems).toEqual([])
    expect(readReplanted(example).problems).toEqual([])
  })

  it('the lock example is read by today’s reader', () => {
    const t = sealedTree()
    cleanups.push(() => rmSync(t.root, { recursive: true, force: true }))
    writeFileSync(
      path.join(t.root, '.rocketflare.lock.json'),
      readFileSync(path.join(GOLDEN, 'rocketflare.lock.json'))
    )
    const read = readLock(t.root)
    expect('error' in read ? read.message : null).toBeNull()
  })
})
