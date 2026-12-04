/**
 * `packages/kit-tools/src/upgrade/unified-diff.mjs`: reading what `git diff` writes for a recorded
 * patch (`patches/<package>.patch`) and applying one file's part forwards and in reverse, exactly,
 * with no fuzz. The diffs are git's own, made in a scratch repository. The `config` project.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { applyFilePatch, parsePatch, splitLines } from '../../src/upgrade/unified-diff.mjs'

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
