/**
 * Every script in the repository that is also imported guards its `main` with kit-tools' one
 * `isEntry` (`packages/kit-tools/src/repository/repo-paths.mjs`), which compares real paths. A guard
 * comparing `process.argv[1]` with `import.meta.url` as text ran nothing and exited 0 when the
 * script was started through a symlinked path (macOS's `/tmp` is `/private/tmp`): a check that
 * silently passed, and for the security audit's hook, a guard that silently allowed.
 *
 * Two halves: no source compares the two by hand any more, and each kit repository script (the
 * kit-tools commands are `packages/kit-tools/tests/config/entry-guards.test.ts`) started through
 * a symlink to the checkout does its work, read-only.
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

const REPO = path.resolve(__dirname, '../../../..')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'entry-guard-kit-'))
const LINK = path.join(dir, 'checkout')
fs.symlinkSync(REPO, LINK, 'dir')
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

/** Every tracked script source: what node, tsx or a hook could start. */
function sources(): string[] {
  const r = spawnSync('git', ['ls-files', '-z', '--', '*.mjs', '*.js', '*.ts', '*.mts', '*.cjs'], {
    cwd: REPO,
    encoding: 'utf8',
  })
  return r.stdout.split('\0').filter(f => f && !f.includes('node_modules/'))
}

/** Run `rel` (a path in the checkout) through the symlink. */
function runLinked(rel: string, args: string[], env: Record<string, string> = {}, input?: string) {
  const r = spawnSync(process.execPath, [path.join(LINK, rel), ...args], {
    cwd: REPO,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    input: input ?? '',
    timeout: 15_000,
  })
  return { status: r.status, output: `${r.stdout}${r.stderr}` }
}

describe('the entry guard', () => {
  it('is isEntry everywhere: no source compares process.argv[1] with its own URL by hand', () => {
    const own = 'packages/kit-tools/src/repository/repo-paths.mjs'
    const byHand = sources().filter(file => {
      if (file === own || file === 'apps/web/tests/kit-only/entry-guards.test.ts') return false
      const text = fs.readFileSync(path.join(REPO, file), 'utf8')
      return /process\.argv\[1\]/.test(text) && /import\.meta\.url/.test(text)
    })
    expect(byHand).toEqual([])
  })
})

describe('each kit script started through a symlinked path does its work', () => {
  it.each([
    ['scripts/default-plugins.mjs', ['--help'], 0, /usage: node scripts\/default-plugins\.mjs/],
    ['scripts/plugin-api-range.mjs', ['--help'], 2, /usage: node scripts\/plugin-api-range\.mjs/],
    ['scripts/plugin-matrix.mjs', ['--help'], 2, /usage: node scripts\/plugin-matrix\.mjs/],
    ['scripts/release.mjs', ['--help'], 0, /usage: node scripts\/release\.mjs/],
    ['scripts/replant.mjs', ['--help'], 0, /usage: node scripts\/replant\.mjs/],
    ['scripts/codemod/layout.mjs', [], 0, /files placed in 12 packages/],
    ['.claude/skills/rf-security/tools/audit.mjs', ['--help'], 2, /usage: .*audit\.mjs/],
  ] as const)('%s', (rel, args, status, said) => {
    const r = runLinked(rel, [...args])
    expect(r.output).toMatch(said)
    expect(r.status).toBe(status)
  })

  it('scripts/kit-manifest.mjs --check, rekey-check.mjs and b1.mjs report (up to date or not)', () => {
    const manifest = runLinked('scripts/kit-manifest.mjs', ['--check'])
    expect(manifest.output).toMatch(/release\.json/)
    expect([0, 1]).toContain(manifest.status)
    expect(runLinked('scripts/codemod/rekey-check.mjs', []).output).toMatch(/^rekey-check: /)
    expect(runLinked('scripts/codemod/b1.mjs', []).output).toMatch(/The move, by package/)
  })

  it('the security audit’s guard hook still refuses while an audit is active', () => {
    const runs = fs.mkdtempSync(path.join(dir, 'runs-'))
    fs.writeFileSync(path.join(runs, '.active'), JSON.stringify({ run: path.join(runs, 'run-1') }))
    const r = runLinked(
      '.claude/skills/rf-security/tools/guard-hook.mjs',
      [],
      { RF_SECURITY_RUNS: runs },
      JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'mv a b' }, cwd: REPO })
    )
    expect(r.status).toBe(2)
    expect(r.output).toContain('moving files')
  })
})
