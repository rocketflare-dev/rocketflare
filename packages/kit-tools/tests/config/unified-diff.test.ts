/**
 * `packages/kit-tools/src/upgrade/unified-diff.mjs`: reading what `git diff` writes for a recorded
 * patch (`patches/<package>.patch`) and applying one file's part forwards and in reverse, exactly,
 * with no fuzz. The diffs are git's own, made in a scratch repository. The `config` project.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  applyFilePatch,
  applyFilePatchAcross,
  createFilePatch,
  formatPatch,
  isBinary,
  parsePatch,
  splitLines,
} from '../../src/upgrade/unified-diff.mjs'

/** `git diff` from `before` to `after` (file → text, null for absent), as a recorded patch is. */
function gitDiff(before: Record<string, string>, after: Record<string, string | null>): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rf-diff-'))
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'core.autocrlf=false', ...args], {
      cwd: dir,
      encoding: 'latin1',
      env: {
        ...process.env,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_AUTHOR_NAME: 't',
        GIT_AUTHOR_EMAIL: 't@example.com',
        GIT_COMMITTER_NAME: 't',
        GIT_COMMITTER_EMAIL: 't@example.com',
      },
    })
  const put = (rel: string, text: string) => {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    writeFileSync(path.join(dir, rel), Buffer.from(text, 'latin1'))
  }
  git('init', '-q')
  for (const [rel, text] of Object.entries(before)) put(rel, text)
  git('add', '-A')
  git('commit', '-q', '-m', 'before')
  for (const [rel, text] of Object.entries(after)) {
    if (text === null) rmSync(path.join(dir, rel))
    else put(rel, text)
  }
  git('add', '-A')
  const diff = git('diff', '--cached', '--no-color', '--no-renames')
  rmSync(dir, { recursive: true, force: true })
  return diff
}

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}\n`).join('')

function parts(diff: string) {
  const parsed = parsePatch(diff)
  if ('error' in parsed) throw new Error(parsed.error)
  return parsed.files
}

/** The value, or a failure naming what was missing. */
function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`no ${what}`)
  return value
}

describe('parsePatch and applyFilePatch over git diff output', () => {
  const P = 'packages/kit-alpha/src/x.ts'

  it('round-trips a change with several hunks, forwards and in reverse', () => {
    const before = lines(40)
    const after = before
      .replace('line 3\n', 'line three\n')
      .replace('line 30\n', 'line 30\nan added line\n')
    const part = must(parts(gitDiff({ [P]: before }, { [P]: after }))[0], 'file part')
    expect(part.oldPath).toBe(P)
    expect(part.newPath).toBe(P)
    expect(part.hunks).toHaveLength(2)
    expect(applyFilePatch(before, part)).toEqual({ text: after })
    expect(applyFilePatch(after, part, { reverse: true })).toEqual({ text: before })
  })

  it('handles a file with no final newline, CRLF lines and non-ASCII bytes exactly', () => {
    // Each string holds one character per byte (latin1), as the verifier reads files and patches.
    const asLatin1 = (s: string) => Buffer.from(s, 'utf8').toString('latin1')
    const before = asLatin1('a\r\nb\r\nc')
    const after = asLatin1('a\r\nB é\r\nc')
    const part = must(parts(gitDiff({ [P]: before }, { [P]: after }))[0], 'file part')
    expect(applyFilePatch(before, part)).toEqual({ text: after })
    expect(applyFilePatch(after, part, { reverse: true })).toEqual({ text: before })
  })

  it('reads a new file from /dev/null and a deleted one to it', () => {
    const diff = gitDiff({ [P]: 'old\n' }, { [P]: null, 'packages/kit-alpha/src/y.ts': 'new\n' })
    const files = parts(diff)
    const added = must(
      files.find(f => f.oldPath === null),
      'added file'
    )
    const deleted = must(
      files.find(f => f.newPath === null),
      'deleted file'
    )
    expect(added.newPath).toBe('packages/kit-alpha/src/y.ts')
    expect(deleted.oldPath).toBe(P)
    expect(applyFilePatch('', added)).toEqual({ text: 'new\n' })
    expect(applyFilePatch('new\n', added, { reverse: true })).toEqual({ text: '' })
    expect(applyFilePatch('', deleted, { reverse: true })).toEqual({ text: 'old\n' })
  })

  it('keeps a removed line that reads like a file header inside its hunk', () => {
    const before = 'keep\n-- a comment\n++ more\nkeep\n'
    const after = 'keep\nkeep\n'
    const part = must(parts(gitDiff({ [P]: before }, { [P]: after }))[0], 'file part')
    expect(parts(gitDiff({ [P]: before }, { [P]: after }))).toHaveLength(1)
    expect(applyFilePatch(after, part, { reverse: true })).toEqual({ text: before })
  })

  it('names the hunk that does not match, and never applies it elsewhere', () => {
    const before = lines(20)
    const after = before.replace('line 10\n', 'line ten\n')
    const part = must(parts(gitDiff({ [P]: before }, { [P]: after }))[0], 'file part')
    // The same change, but the file has since gained a line at the top: no fuzz, so it fails.
    expect(applyFilePatch(`first\n${before}`, part)).toMatchObject({
      error: expect.stringMatching(/^hunk 1 does not match at line/),
    })
  })

  it('refuses a binary patch and a hunk whose counts do not add up', () => {
    expect(parsePatch('--- a/x\n+++ b/x\nGIT binary patch\nliteral 3\n')).toMatchObject({
      error: expect.stringContaining('binary'),
    })
    expect(parsePatch('--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n-a\n+b\n')).toMatchObject({
      error: expect.stringContaining('ends early'),
    })
  })

  it('splits lines keeping each newline', () => {
    expect(splitLines('a\nb')).toEqual(['a\n', 'b'])
    expect(splitLines('a\n\n')).toEqual(['a\n', '\n'])
    expect(splitLines('')).toEqual([])
  })
})

describe('writing a patch (kit:own <package> patch --save)', () => {
  /** Write `before` into a scratch git repository, apply `patch` with `git apply`, read `rel` back. */
  function gitApply(before: Record<string, string>, patch: string): Record<string, string | null> {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'rf-apply-'))
    for (const [rel, text] of Object.entries(before)) {
      mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
      writeFileSync(path.join(dir, rel), Buffer.from(text, 'latin1'))
    }
    writeFileSync(path.join(dir, 'x.patch'), Buffer.from(patch, 'latin1'))
    execFileSync('git', ['init', '-q'], { cwd: dir })
    execFileSync('git', ['apply', 'x.patch'], { cwd: dir })
    const read = (rel: string) =>
      existsSync(path.join(dir, rel)) ? readFileSync(path.join(dir, rel), 'latin1') : null
    return Object.fromEntries(
      ['packages/kit-x/a.ts', 'packages/kit-x/b.ts', 'packages/kit-x/c.ts'].map(r => [r, read(r)])
    )
  }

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
    ['CRLF lines and non-ASCII bytes', 'a\r\n\u00e9\r\n', 'a\r\n\u00e8\r\nz\r\n'],
    ['an empty file added', null, ''],
    ['everything replaced', 'one\ntwo\n', 'three\n'],
  ]

  for (const [name, before, after] of cases) {
    it(`round-trips ${name}: applies forwards and in reverse, here and with git apply`, () => {
      const rel = 'packages/kit-x/a.ts'
      const patch = createFilePatch(rel, before, after)
      const parsed = parsePatch(patch)
      if ('error' in parsed) throw new Error(parsed.error)
      expect(parsed.files).toHaveLength(1)
      const part = parsed.files[0]
      if (!part) throw new Error('no part')
      expect(applyFilePatch(before ?? '', part)).toEqual({ text: after ?? '' })
      expect(applyFilePatch(after ?? '', part, { reverse: true })).toEqual({ text: before ?? '' })
      if (after !== '') {
        expect(gitApply(before === null ? {} : { [rel]: before }, patch)[rel]).toBe(after)
      }
    })
  }

  it('is empty for equal texts, and joins file parts in order', () => {
    expect(createFilePatch('packages/kit-x/a.ts', 'a\n', 'a\n')).toBe('')
    const both = formatPatch([
      createFilePatch('packages/kit-x/a.ts', 'a\n', 'b\n'),
      '',
      createFilePatch('packages/kit-x/b.ts', null, 'c\n'),
    ])
    const parsed = parsePatch(both)
    if ('error' in parsed) throw new Error(parsed.error)
    expect(parsed.files.map(f => f.newPath)).toEqual(['packages/kit-x/a.ts', 'packages/kit-x/b.ts'])
    expect(gitApply({ 'packages/kit-x/a.ts': 'a\n' }, both)).toMatchObject({
      'packages/kit-x/a.ts': 'b\n',
      'packages/kit-x/b.ts': 'c\n',
    })
  })

  it('round-trips 500 random edits exactly', () => {
    let seed = 7
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31
      return seed % n
    }
    const text = (n: number) => Array.from({ length: n }, () => `${'abcdef'[rand(6)]}\n`).join('')
    for (let i = 0; i < 500; i += 1) {
      let a: string | null = text(rand(25))
      let b: string | null = text(rand(25))
      if (rand(4) === 0) a = a.slice(0, -1)
      if (rand(4) === 0) b = b.slice(0, -1)
      const absent = rand(10)
      if (absent === 0) a = null
      else if (absent === 1) b = null
      if (a === b || (a === null && b === null)) continue
      const parsed = parsePatch(createFilePatch('packages/kit-x/f.ts', a, b))
      if ('error' in parsed) throw new Error(parsed.error)
      const part = parsed.files[0]
      if (!part) throw new Error('no part')
      expect(applyFilePatch(a ?? '', part)).toEqual({ text: b ?? '' })
      expect(applyFilePatch(b ?? '', part, { reverse: true })).toEqual({ text: a ?? '' })
    }
  })

  it('calls a file binary by git’s rule: a NUL byte in its first 8,000 bytes', () => {
    expect(isBinary(Buffer.from('text\n'))).toBe(false)
    expect(isBinary(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]))).toBe(true)
    expect(isBinary(Buffer.concat([Buffer.alloc(9000, 0x61), Buffer.from([0])]))).toBe(false)
  })
})

describe('carrying a part across a release (what an upgrade re-applies a patch with)', () => {
  const lines = (n: number, tag = 'l') => Array.from({ length: n }, (_, i) => `${tag}${i + 1}\n`)
  const base = lines(20).join('')
  const edited = base.replace('l10\n', 'ten\n')
  const partOf = (from: string, to: string) => {
    const parsed = parsePatch(createFilePatch('packages/kit-x/f.ts', from, to))
    if ('error' in parsed) throw new Error(parsed.error)
    return parsed.files[0] as NonNullable<(typeof parsed.files)[0]>
  }
  const part = () => partOf(base, edited)

  it('a file the release did not change: applied where the header says, offset 0', () => {
    expect(applyFilePatchAcross(base, base, part())).toEqual({ text: edited, offsets: [0] })
  })

  it('follows lines the release added or removed above the hunk, and reports how far it moved', () => {
    const moved = `${lines(3, 'new').join('')}${base}`
    expect(applyFilePatchAcross(base, moved, part())).toEqual({
      text: `${lines(3, 'new').join('')}${edited}`,
      offsets: [3],
    })
    expect(applyFilePatchAcross(base, base.replace('l1\nl2\n', ''), part())).toMatchObject({
      offsets: [-2],
    })
  })

  it('fails when the release changed a line the hunk reads, never fuzzing', () => {
    const r = applyFilePatchAcross(base, base.replace('l9\n', 'l9 changed\n'), part())
    expect(r).toMatchObject({ failed: [{ hunk: 1, header: '@@ -7,7 +7,7 @@', at: 7 }] })
    expect('error' in r && r.error).toMatch(/the release changed or removed the lines it needs/)
  })

  it('a block that appears twice: the hunk stays on its own copy, wherever the other one lands', () => {
    // The patch edits the SECOND of two identical blocks. The release adds lines at the top, so
    // the FIRST block now sits nearer the hunk's old line: a search would have picked it.
    const block = lines(9, 'step').join('')
    const file = `// one\n${block}// two\n${block}// three\n`
    const at = file.lastIndexOf('step5\n')
    const mine = `${file.slice(0, at)}step50\n${file.slice(at + 'step5\n'.length)}`
    const top = lines(12, 'new').join('')
    const r = applyFilePatchAcross(file, `${top}${file}`, partOf(file, mine))
    expect(r).toEqual({ text: `${top}${mine}`, offsets: [12] })
  })

  it('a hunk whose lines the release removed fails, even if the same lines remain elsewhere', () => {
    const block = lines(9, 'step').join('')
    const file = `// one\n${block}// two\n${block}// three\n`
    const at = file.lastIndexOf('step5\n')
    const mine = `${file.slice(0, at)}step50\n${file.slice(at + 'step5\n'.length)}`
    const r = applyFilePatchAcross(file, `// one\n${block}// three\n`, partOf(file, mine))
    expect(r).toMatchObject({ failed: [{ hunk: 1 }] })
  })
})
