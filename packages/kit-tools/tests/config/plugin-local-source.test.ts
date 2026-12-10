/**
 * `plugin add <local path>@<ref>` (#365): what it records as the plugin's repository, and that the
 * next `plugin upgrade`'s mirror of that record is not refused by the one the add cloned.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { checkoutRemote, ensureMirror, mirrorDirFor } from '../../src/repository/git-lib.mjs'

const tmp = realpathSync(mkdtempSync(path.join(tmpdir(), 'rf-plugin-local-')))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    'git',
    [
      ...['-c', 'user.name=t', '-c', 'user.email=t@example.com'],
      ...['-c', 'commit.gpgSign=false', '-c', 'tag.gpgSign=false'],
      ...args,
    ],
    {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  ).trim()

/** A plugin checkout at `<tmp>/<name>` with one commit tagged `1.0.0`. */
function checkout(name: string): string {
  const dir = path.join(tmp, name)
  mkdirSync(dir, { recursive: true })
  git(dir, 'init', '-q', '-b', 'main')
  writeFileSync(path.join(dir, 'plugin.json'), '{"id":"plug"}\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '-q', '-m', 'first')
  git(dir, 'tag', '1.0.0')
  return dir
}

describe('checkoutRemote', () => {
  it('is the absolute path of a checkout with no origin, never the path as typed', () => {
    const dir = checkout('no-origin/plug')
    const typed = path.relative(process.cwd(), dir)
    expect(path.isAbsolute(typed)).toBe(false)
    expect(checkoutRemote(typed)).toBe(dir)
  })

  it("is the checkout's origin URL when it has one", () => {
    const dir = checkout('with-origin/plug')
    git(dir, 'remote', 'add', 'origin', 'https://example.com/acme/plug.git')
    expect(checkoutRemote(path.relative(process.cwd(), dir))).toBe(
      'https://example.com/acme/plug.git'
    )
  })
})

describe('mirrorDirFor', () => {
  it('keeps a local path apart from a remote, and two local paths apart from each other', () => {
    const root = path.join(tmp, 'mirrors')
    expect(mirrorDirFor('https://example.com/acme/plug.git', root)).toBe(
      path.join(root, 'plug.git')
    )
    const a = mirrorDirFor('/work/a/plug', root)
    const b = mirrorDirFor('/work/b/plug', root)
    expect(path.dirname(a)).toBe(path.join(root, '.local'))
    expect(path.basename(a)).toMatch(/^plug-[0-9a-f]{8}\.git$/)
    expect(a).not.toBe(b)
    expect(mirrorDirFor('/work/a/plug', root)).toBe(a)
  })
})

describe('add <path>@<ref>, then upgrade', () => {
  it("mirrors the recorded repository without refusing the add's mirror", () => {
    // The plugin's remote is itself a local bare repository, so the test needs no network.
    const remote = path.join(tmp, 'remote', 'plug.git')
    const dir = checkout('round-trip/plug')
    git(tmp, 'clone', '-q', '--bare', dir, remote)
    git(dir, 'remote', 'add', 'origin', remote)
    const root = path.join(tmp, 'round-trip-mirrors')

    // The add: the checkout mirrored by its absolute path, the repository recorded.
    const typed = path.relative(process.cwd(), dir)
    const added = path.resolve(typed)
    ensureMirror(added, mirrorDirFor(added, root), { quiet: true })
    const recorded = checkoutRemote(typed)
    expect(recorded).toBe(remote)

    // The upgrade: the recorded repository mirrored, the release read.
    const m = ensureMirror(recorded, mirrorDirFor(recorded, root), { quiet: true })
    expect(m.resolves('1.0.0')).toBe(true)
    // And the add again, from the checkout, still finds its own mirror.
    expect(() => ensureMirror(added, mirrorDirFor(added, root), { quiet: true })).not.toThrow()
  })
})
