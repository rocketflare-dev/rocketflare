/**
 * The replant tests' git fixtures (`replant-inventory.test.ts`, `replant-rewrite.test.ts`): a git
 * runner with a fixed identity and no signing, a tree committed whole, the small rename library a
 * fixture kit ships at its pin (so a test proves the tool loads the PIN's library from git, not
 * today's), and a snapshot of a checkout that a read-only or worktree-only run must leave as it
 * was.
 *
 * Kit-only: the replant is kit tooling.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/** `git -C <dir> …` with a fixed author, no signing, and no optional locks. */
export const git = (dir: string, ...args: string[]) =>
  execFileSync(
    'git',
    ['-c', 'commit.gpgSign=false', '-c', 'tag.gpgSign=false', '-C', dir, ...args],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        // The test's own `git status` must not refresh the index it checks the tool leaves alone.
        GIT_OPTIONAL_LOCKS: '0',
        GIT_AUTHOR_NAME: 't',
        GIT_AUTHOR_EMAIL: 't@example.test',
        GIT_COMMITTER_NAME: 't',
        GIT_COMMITTER_EMAIL: 't@example.test',
      },
    }
  ).trim()

export type Tree = Record<string, string | Buffer>

/** Replace the working tree of `dir` with `files`, commit, and tag when asked. */
export function commitTree(dir: string, files: Tree, message: string, tag?: string) {
  for (const entry of readdirSync(dir)) {
    if (entry !== '.git') rmSync(path.join(dir, entry), { recursive: true, force: true })
  }
  writeTree(dir, files)
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '--allow-empty', '-m', message)
  if (tag) git(dir, 'tag', '-a', '-m', tag, tag)
  return git(dir, 'rev-parse', 'HEAD')
}

/** Write `files` under `dir`, making folders as needed. */
export function writeTree(dir: string, files: Tree) {
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    writeFileSync(path.join(dir, rel), body)
  }
}

/** The fixture kit's own rename library, as its pin ships it at `scripts/lib/rename-lib.mjs`. */
export const RENAME_LIB = `
export function deriveNames(slug, display) {
  return { slug, display: display || slug, domain: slug + '.example.com', snake: slug, prefix: slug + '_' }
}
export function applyReplacements(text, names) {
  const out = text
    .replaceAll('@rocketflare/', '@' + names.slug + '/')
    .replaceAll('Rocketflare', names.display)
    .replaceAll('rocketflare', names.slug)
  return { text: out, total: out === text ? 0 : 1 }
}
export function isExcluded(rel) {
  return rel === 'CHANGELOG.md' || rel === 'LICENSE'
}
export function isBinary(buffer) {
  for (let i = 0; i < Math.min(buffer.length, 8192); i++) if (buffer[i] === 0) return true
  return false
}
`

/** The fixture kit's `scripts/lib/upgrade-lib.mjs` at its pin: kit-only globs and a matcher. */
export const UPGRADE_LIB = `
export function kitOnlyGlobs(manifest) {
  return manifest?.kitOnly ?? []
}
export function matchesAny(rel, globs) {
  return globs.some(g => (g.endsWith('/**') ? rel.startsWith(g.slice(0, -2)) : rel === g))
}
`

/**
 * What a run must not change in a checkout: HEAD, the status, the index's modification time, and
 * every file with its modification time (`.git` itself left out). `skip` names top-level entries
 * to leave out (a replant worktree's own state folder).
 */
export function checkoutState(dir: string, { skip = [] as string[] } = {}) {
  const index = path.join(git(dir, 'rev-parse', '--absolute-git-dir'), 'index')
  const files: string[] = []
  const walk = (rel: string) => {
    for (const e of readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      if (e.name === '.git' || (rel === '' && skip.includes(e.name))) continue
      const r = path.join(rel, e.name)
      if (e.isDirectory()) walk(r)
      else files.push(`${r}:${statSync(path.join(dir, r)).mtimeMs}`)
    }
  }
  walk('')
  return {
    head: git(dir, 'rev-parse', 'HEAD'),
    status: git(dir, 'status', '--porcelain'),
    index: statSync(index).mtimeMs,
    files: files.sort(),
  }
}
