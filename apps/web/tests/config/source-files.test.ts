/**
 * `sourceFiles()` (`packages/kit-testkit/src/fixtures/source-files.ts`) — the list every source scanner reads, the
 * tenant-query scanner among them. A new file nobody has `git add`ed yet must be in it (it was
 * silently skipped), an ignored one must not, and a file deleted on disk but still in the index
 * must not either; and a file that moved into a workspace package (`packages/kit-*`,
 * `packages/plugin-*`) is still in it. Real git, a fixture repository in the OS temp directory.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { sourceFiles } from '@rocketflare/kit-testkit/fixtures/source-files'
import { afterAll, describe, expect, it } from 'vitest'

const root = mkdtempSync(path.join(tmpdir(), 'source-files-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const git = (...args: string[]) =>
  execFileSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args],
    { cwd: root }
  )
const write = (rel: string, text = 'export {}\n') => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  writeFileSync(path.join(root, rel), text)
}

describe('sourceFiles', () => {
  const web = path.join(root, 'apps/web')

  it('lists tracked and new unstaged sources, never ignored or deleted ones', () => {
    git('init', '-q')
    write('.gitignore', 'apps/web/src/generated.ts\n')
    write('apps/web/src/tracked.ts')
    write('apps/web/src/gone.ts')
    git('add', '-A')
    git('commit', '-q', '-m', 'start')
    write('apps/web/src/api/new-route.ts')
    write('apps/web/src/ui/New.tsx')
    write('apps/web/src/generated.ts')
    rmSync(path.join(root, 'apps/web/src/gone.ts'))
    expect(sourceFiles(web)).toEqual(['src/api/new-route.ts', 'src/tracked.ts', 'src/ui/New.tsx'])
  })

  it('lists every workspace package’s src/ too, and nothing else of packages/', () => {
    write('packages/kit-core/src/db/client.ts')
    write('packages/kit-core/tests/client.test.ts')
    write('packages/plugin-orders/src/index.ts')
    write('packages/shared/src/index.ts')
    expect(sourceFiles(web)).toEqual([
      '../../packages/kit-core/src/db/client.ts',
      '../../packages/plugin-orders/src/index.ts',
      'src/api/new-route.ts',
      'src/tracked.ts',
      'src/ui/New.tsx',
    ])
  })
})
