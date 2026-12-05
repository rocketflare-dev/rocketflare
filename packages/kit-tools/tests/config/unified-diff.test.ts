/**
 * `packages/kit-tools/src/upgrade/unified-diff.mjs`: the diffs the upgrade's and the plugin
 * tooling's reports write, held to what `git apply` takes, byte for byte. The `config` project.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  createFilePatch,
  formatPatch,
  isBinary,
  splitLines,
} from '../../src/upgrade/unified-diff.mjs'

const FILES = ['packages/kit-x/a.ts', 'packages/kit-x/b.ts', 'packages/kit-x/f.ts']

/** Write `before` into a scratch git repository, apply `patch` with `git apply`, read the files back. */
function gitApply(before: Record<string, string>, patch: string): Record<string, string | null> {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rf-apply-'))
  try {
    for (const [rel, text] of Object.entries(before)) {
      mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
      writeFileSync(path.join(dir, rel), Buffer.from(text, 'latin1'))
    }
    writeFileSync(path.join(dir, 'x.patch'), Buffer.from(patch, 'latin1'))
    execFileSync('git', ['init', '-q'], { cwd: dir })
    execFileSync('git', ['apply', 'x.patch'], { cwd: dir })
    const read = (rel: string) =>
      existsSync(path.join(dir, rel)) ? readFileSync(path.join(dir, rel), 'latin1') : null
    return Object.fromEntries(FILES.map(r => [r, read(r)]))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('writing a diff', () => {
  const cases: [string, string | null, string | null][] = [
    ['an edit in the middle', 'a\nb\nc\nd\ne\nf\ng\nh\n', 'a\nb\nc\nD\ne\nf\ng\nh\n'],
    [
      'edits far apart (two hunks)',
      `${'x\n'.repeat(5)}a\n${'y\n'.repeat(12)}b\n`,
      `${'x\n'.repeat(5)}A\n${'y\n'.repeat(12)}B\n`,
    ],
    ['an added file', null, 'export const a = 1\nexport const b = 2\n'],
    ['a deleted file', 'export const a = 1\n', null],
    ['a file losing its final newline', 'a\nb\n', 'a\nb'],
    ['a file gaining one', 'a\nb', 'a\nb\n'],
    ['neither side with one', 'a\nb', 'a\nc'],
    ['CRLF lines and non-ASCII bytes', 'a\r\né\r\n', 'a\r\nè\r\nz\r\n'],
    ['everything replaced', 'one\ntwo\n', 'three\n'],
  ]

  for (const [name, before, after] of cases) {
    it(`writes ${name} as git apply takes it`, () => {
      const rel = 'packages/kit-x/a.ts'
      const patch = createFilePatch(rel, before, after)
      expect(gitApply(before === null ? {} : { [rel]: before }, patch)[rel]).toBe(after)
    })
  }

  it('is empty for equal texts, and joins file parts in order', () => {
    expect(createFilePatch('packages/kit-x/a.ts', 'a\n', 'a\n')).toBe('')
    const both = formatPatch([
      createFilePatch('packages/kit-x/a.ts', 'a\n', 'b\n'),
      '',
      createFilePatch('packages/kit-x/b.ts', null, 'c\n'),
    ])
    expect(both.indexOf('packages/kit-x/a.ts')).toBeLessThan(both.indexOf('packages/kit-x/b.ts'))
    expect(gitApply({ 'packages/kit-x/a.ts': 'a\n' }, both)).toMatchObject({
      'packages/kit-x/a.ts': 'b\n',
      'packages/kit-x/b.ts': 'c\n',
    })
  })

  it('writes 40 random edits as git apply takes them', () => {
    let seed = 7
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31
      return seed % n
    }
    const text = (n: number) => Array.from({ length: n }, () => `${'abcdef'[rand(6)]}\n`).join('')
    const rel = 'packages/kit-x/f.ts'
    let checked = 0
    while (checked < 40) {
      let a: string | null = text(1 + rand(25))
      let b: string | null = text(1 + rand(25))
      if (rand(4) === 0) a = a.slice(0, -1)
      if (rand(4) === 0) b = b.slice(0, -1)
      const absent = rand(10)
      if (absent === 0) a = null
      else if (absent === 1) b = null
      if (a === b || a === '' || b === '') continue
      expect(gitApply(a === null ? {} : { [rel]: a }, createFilePatch(rel, a, b))[rel]).toBe(b)
      checked += 1
    }
  })

  it('splits lines keeping each newline', () => {
    expect(splitLines('a\nb')).toEqual(['a\n', 'b'])
    expect(splitLines('a\n\n')).toEqual(['a\n', '\n'])
    expect(splitLines('')).toEqual([])
  })

  it('calls a file binary by git’s rule: a NUL byte in its first 8,000 bytes', () => {
    expect(isBinary(Buffer.from('text\n'))).toBe(false)
    expect(isBinary(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]))).toBe(true)
    expect(isBinary(Buffer.concat([Buffer.alloc(9000, 0x61), Buffer.from([0])]))).toBe(false)
  })
})
