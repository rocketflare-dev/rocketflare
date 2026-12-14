/**
 * The files 1.0.0 freezes, as committed examples (`fixtures/golden/`), held against the code that
 * writes each today. After 1.0.0 an app's tools read files a newer or older kit-tools wrote, so a
 * format may only grow: these examples are 1.0.0's bytes, and each case builds the same file with
 * today's writer and compares their SHAPES (every key, and each value's type, recursively). A
 * writer that renames, drops or retypes a field fails here; one that adds a field fails too, so
 * the addition is a decision: add it to the example in the same commit, and say so in the note.
 * Each example is also read back by today's reader (a later reader must still read 1.0.0's).
 *
 * The files: a plugin package's `release.json` (`buildPluginRelease`) and the upgrade's
 * `report.json` (`runUpgrade`). An app's `.rocketflare.json` (the kit's own file for the kit's
 * keys, the rename's `app`) is read from the checkout, so its case is kit-only:
 * `apps/web/tests/kit-only/kit-tools/golden-formats.test.ts`. The lock 1.0–1.5 wrote has no writer
 * now: its example is kept for the reader of the upgrade that retires it (`readLegacyLock`).
 *
 * `GOLDEN_WRITE=1` rewrites the examples from today's writers: only when a format change is
 * deliberate, and never after 1.0.0 for a field that changed meaning (that raises `format`).
 */
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { readLegacyLock } from '../../src/upgrade/legacy-lock.mjs'
import { pluginManifestProblem } from '../../src/upgrade/release-manifest.mjs'
import { GOLDEN, golden, shapeOf } from './fixtures/golden'
import { installPlugin, PLUGIN_PACKAGE } from './fixtures/plugin-package'
import { sealedTree } from './fixtures/sealed-tree'
import { kitRepo, renamedCopy } from './fixtures/upgrade-kit'
import { upgrade } from './fixtures/upgrade-run'

const cleanups: (() => void)[] = []
afterAll(() => {
  for (const c of cleanups) c()
})

describe('1.0.0 formats: the committed example matches what today writes', () => {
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

  it('the lock example (1.0–1.5) is read by the upgrade that retires it', () => {
    const t = sealedTree()
    cleanups.push(() => rmSync(t.root, { recursive: true, force: true }))
    writeFileSync(
      path.join(t.root, '.rocketflare.lock.json'),
      readFileSync(path.join(GOLDEN, 'rocketflare.lock.json'))
    )
    expect(readLegacyLock(t.root)).toEqual({ held: {}, plugins: {} })
  })
})
