/**
 * `pnpm kit:regen [--check]` (scripts/kit-regen.mjs): every generated file of the kit repository in
 * one pass. kit.yml runs `--check` over the real tree; this pins what that check means — it lists a
 * stale file, writes nothing, and passes on a fresh tree — on a scratch tree, with fixture steps and
 * the real reference-plugin step (the one cheap generator that takes its tree as data).
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { type RegenStep, regen, STEPS } from '../../../../scripts/kit-regen.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const EXAMPLE = 'packages/plugin-example-feature'

const roots: string[] = []
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true })
})

function scratch(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'kit-regen-'))
  roots.push(root)
  for (const [file, text] of Object.entries(files)) writeFileSync(path.join(root, file), text)
  return root
}

/** A step owning `file`, whose fresh content is `text`. */
const step = (id: string, file: string, text: string, after?: 'packages'): RegenStep => ({
  id,
  command: `write ${file}`,
  after,
  outputs: async () => [[file, text]],
})

describe('kit:regen', () => {
  it('runs the steps in the one order that works: the manifest last, after every package file', () => {
    expect(STEPS.map(s => s.id)).toEqual([
      'layout',
      'ledger',
      'plugin-api',
      'sdk-reference',
      'example-plugin',
      'manifest',
    ])
    expect(STEPS.at(-1)?.after).toBe('packages')
  })

  it('--check passes on a fresh tree and lists a stale file, writing nothing; a write fixes it', async () => {
    const steps = [step('doc', 'doc.md', 'fresh\n'), step('manifest', 'release.json', '{}\n')]
    const fresh = scratch({ 'doc.md': 'fresh\n', 'release.json': '{}\n' })
    expect((await regen({ root: fresh, check: true, steps })).stale).toEqual([])

    const stale = scratch({ 'doc.md': 'old\n', 'release.json': '{}\n' })
    expect((await regen({ root: stale, check: true, steps })).stale).toEqual([
      { step: 'doc', file: 'doc.md' },
    ])
    expect(readFileSync(path.join(stale, 'doc.md'), 'utf8')).toBe('old\n')

    expect((await regen({ root: stale, steps })).stale).toEqual([{ step: 'doc', file: 'doc.md' }])
    expect(readFileSync(path.join(stale, 'doc.md'), 'utf8')).toBe('fresh\n')
    expect((await regen({ root: stale, check: true, steps })).stale).toEqual([])
  })

  it('--check lists the manifest whenever an earlier step would change a package file', async () => {
    const root = scratch({ 'release.json': '{}\n' })
    const steps = [
      step('layout', 'packages/x/package.json', '{"exports":{}}\n'),
      step('manifest', 'release.json', '{}\n', 'packages'),
    ]
    expect((await regen({ root, check: true, steps })).stale).toEqual([
      { step: 'layout', file: 'packages/x/package.json' },
      { step: 'manifest', file: 'release.json' },
    ])
  })

  it('--check finds the reference plugin’s `uses` stale, and current once regenerated', async () => {
    const real = STEPS.filter(s => s.id === 'example-plugin')
    const root = mkdtempSync(path.join(tmpdir(), 'kit-regen-'))
    roots.push(root)
    cpSync(path.join(REPO_ROOT, EXAMPLE), path.join(root, EXAMPLE), {
      recursive: true,
      filter: src => !src.includes(`${path.sep}node_modules`),
    })
    expect((await regen({ root, check: true, steps: real })).stale).toEqual([])

    const manifest = path.join(root, EXAMPLE, 'plugin.json')
    const json = JSON.parse(readFileSync(manifest, 'utf8'))
    json.uses = {}
    writeFileSync(manifest, `${JSON.stringify(json, null, 2)}\n`)
    const before = readFileSync(manifest, 'utf8')
    expect((await regen({ root, check: true, steps: real })).stale).toEqual([
      { step: 'example-plugin', file: `${EXAMPLE}/plugin.json` },
    ])
    expect(readFileSync(manifest, 'utf8')).toBe(before)

    await regen({ root, steps: real })
    expect(readFileSync(manifest, 'utf8')).toBe(
      readFileSync(path.join(REPO_ROOT, EXAMPLE, 'plugin.json'), 'utf8')
    )
  })
})
