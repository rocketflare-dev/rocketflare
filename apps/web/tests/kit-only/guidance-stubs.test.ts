/**
 * In the kit, each `CLAUDE.md` beside a `KIT.md` is the stub a fresh copy starts with — and, from
 * the rename on, the app's file, which no upgrade changes. Kit text written into one would reach a
 * new copy and then never be updated again, so the kit's stubs hold the import and the ownership
 * comment only (the root adds its `## This app` heading and a pointer for agents that do not follow
 * `@` imports). Kit-only: a copy's `CLAUDE.md` files are its own to fill.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const REPO = path.resolve(__dirname, '../../../..')
const tracked = execFileSync('git', ['ls-files'], { cwd: REPO, encoding: 'utf8' })
  .split('\n')
  .filter(Boolean)
const stubs = tracked.filter(
  f => /(^|\/)CLAUDE\.md$/.test(f) && tracked.includes(f.replace(/CLAUDE\.md$/, 'KIT.md'))
)
const read = (f: string) => readFileSync(path.join(REPO, f), 'utf8')
/** The text an agent receives: block-level HTML comments are stripped before injection. */
const loaded = (text: string) =>
  text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

describe('the kit’s CLAUDE.md stubs', () => {
  it('pairs every KIT.md with one', () => {
    expect(stubs.length).toBe(tracked.filter(f => /(^|\/)KIT\.md$/.test(f)).length)
  })

  it('holds the import and nothing an agent would load beyond it', () => {
    for (const f of stubs.filter(s => s !== 'CLAUDE.md')) expect(loaded(read(f)), f).toBe('@KIT.md')
    const root = loaded(read('CLAUDE.md'))
    expect(root.startsWith('@KIT.md\n\n## This app\n\n')).toBe(true)
    expect(root.split('\n').length).toBeLessThanOrEqual(8)
  })
})

describe('the guidance split, in the kit', () => {
  it('has a KIT.md at the root and imports each one on line 1 of the CLAUDE.md beside it', () => {
    const kits = tracked.filter(f => /(^|\/)KIT\.md$/.test(f))
    expect(kits).toContain('KIT.md')
    for (const kit of kits) {
      const claude = path.posix.join(path.posix.dirname(kit), 'CLAUDE.md')
      expect(tracked, `${kit} has no CLAUDE.md beside it, so it never loads`).toContain(claude)
      expect(read(claude).split('\n')[0]?.trim(), `${claude} line 1`).toBe('@KIT.md')
    }
  })
})
