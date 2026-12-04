/**
 * The `.ts`/`.tsx` sources every source scanner reads, relative to `apps/web`: `src/**`, and the
 * `src/**` of every workspace package the kit and its plugins are built as (the `kit-` and
 * `plugin-` folders under `packages/`, listed by `packages/kit-tools/src/repository/source-roots.mjs`), which read as
 * `../../packages/<name>/src/…`. A checkout with no such package scans `src/` alone, as before.
 * Tracked files PLUS untracked ones git does not ignore
 * (`git ls-files --cached --others --exclude-standard`), so the .gitignore semantics are git's and
 * a generated or ignored file is never scanned.
 *
 * `--others` matters: with `--cached` alone this read the INDEX, so a new file nobody had
 * `git add`ed yet was invisible. The tenant-query scanner then silently skipped it — a local gate
 * on fresh, unstaged work never checked its queries — and the allow-list test reported a listed
 * file that plainly existed as "not a source file". The case that surfaced it is `kit:upgrade
 * --apply` (which now stages what it writes, too), but any new file before its first `git add` hit
 * it.
 *
 * Filtered by `existsSync`, and that is not belt-and-braces: the index still lists a file deleted
 * on disk and not yet staged. `pnpm plugin remove --apply` deletes three directories, and the gate
 * you are told to run next is `pnpm gate` — before any `git add`. Without this filter every scanner
 * here died with ENOENT on a file the tool had just, correctly, removed.
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { APP_SOURCE, sourceRoots } from '@rocketflare/kit-tools/repository/source-roots'

export const WEB_ROOT = path.resolve(__dirname, '../../../../apps/web')

/** `root` is `apps/web`; a test passes a fixture repository's. */
export function sourceFiles(root: string = WEB_ROOT): string[] {
  const repoRoot = path.resolve(root, '../..')
  const dirs = sourceRoots(repoRoot).map(dir =>
    dir === APP_SOURCE
      ? 'src'
      : path.relative(root, path.join(repoRoot, dir)).split(path.sep).join('/')
  )
  const out = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '--', ...dirs],
    { cwd: root, encoding: 'utf8' }
  )
  return [...new Set(out.split('\n'))]
    .filter(f => f.endsWith('.ts') || f.endsWith('.tsx'))
    .filter(f => existsSync(path.join(root, f)))
    .sort()
}

/**
 * A scanner's floor: the source roots present under `root`'s repository (the app's `src/` and
 * each workspace package's `src/`, `sourceRoots`) that hold a file but of which `scanned` (paths
 * as `sourceFiles` lists them) has none. A scan that silently lost the app or a package after a
 * move reads fewer files and still passes; a guard over every source holds this list empty.
 */
export function unscannedRoots(scanned: Iterable<string>, root: string = WEB_ROOT): string[] {
  const repoRoot = path.resolve(root, '../..')
  const seen = [...scanned]
  const all = sourceFiles(root)
  return sourceRoots(repoRoot)
    .map(dir => (dir === APP_SOURCE ? 'src' : posixRelative(root, path.join(repoRoot, dir))))
    .filter(dir => all.some(f => f.startsWith(`${dir}/`)))
    .filter(dir => !seen.some(f => f.startsWith(`${dir}/`)))
}

const posixRelative = (from: string, to: string) =>
  path.relative(from, to).split(path.sep).join('/')
