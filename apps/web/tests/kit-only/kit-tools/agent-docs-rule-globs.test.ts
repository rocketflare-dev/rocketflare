/**
 * `/rf-agent-docs`' check and a rule glob that matches nothing. A kit rule names both plugin
 * layouts (a tree under `apps/web/src/plugins/<id>/`, a package `packages/plugin-<id>/`), and an
 * app whose plugins are all packages, or that has none, has no file under the tree form. The app
 * cannot edit kit rules, so in a copy such a glob is a warning; in the kit repository, and in the
 * app's own rules, it is still a failure.
 *
 * Proven on a fixture tree with no plugin trees: a temp git repository holding the check, a
 * `.rocketflare.json` and two rules. No network, no database.
 *
 * Kit-only: moved whole from kit-tools' package test
 * (`packages/kit-tools/tests/config/agent-docs-rule-globs.test.ts`): the check it runs is the
 * checkout's `.claude/skills/rf-agent-docs/check.mjs`, not a file of the package.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

// A developer's global gitignore (core.excludesFile, or ~/.config/git/ignore) must not reach the fixtures.
vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null')
vi.stubEnv('XDG_CONFIG_HOME', '/dev/null')

const REPO_ROOT = path.resolve(__dirname, '../../../../..')
const CHECK = '.claude/skills/rf-agent-docs/check.mjs'
const GUIDANCE = {
  kit: ['.claude/rules/kit/**', '.claude/skills/rf-*/**'],
  app: ['.claude/rules/app/**'],
}

let tmp = ''
afterEach(() => {
  if (tmp) rmSync(tmp, { recursive: true, force: true })
  tmp = ''
})

/** A fixture checkout with one package plugin and no plugin tree; `app` null is the kit. */
function fixture(app: { slug: string } | null): string {
  tmp = mkdtempSync(path.join(tmpdir(), 'agent-docs-globs-'))
  const write = (rel: string, text: string) => {
    mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true })
    writeFileSync(path.join(tmp, rel), text)
  }
  cpSync(path.join(REPO_ROOT, CHECK), path.join(tmp, CHECK))
  write('.rocketflare.json', JSON.stringify({ app, guidance: GUIDANCE }))
  write('packages/plugin-crm/src/ui/index.ts', 'export {}\n')
  write(
    '.claude/rules/kit/plugin-ui.md',
    '---\npaths:\n  - apps/web/src/plugins/*/ui/**\n  - packages/plugin-*/src/ui/**\n---\n\n# Plugin UI\n'
  )
  write(
    '.claude/rules/app/reports.md',
    '---\npaths:\n  - apps/web/src/reports/**\n---\n\n# Reports\n'
  )
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: tmp })
  return tmp
}

function check(cwd: string) {
  const r = spawnSync(process.execPath, [CHECK], { cwd, encoding: 'utf8' })
  const lines = r.stdout.split('\n')
  const about = (prefix: string, glob: string) =>
    lines.filter(l => l.startsWith(prefix) && l.includes(`\`${glob}\` matches no file`))
  return { status: r.status, output: r.stdout + r.stderr, about }
}

describe('a rule glob that matches nothing', () => {
  it("in a copy: a kit rule's is a warning, the app's own rule's a failure", () => {
    const r = check(fixture({ slug: 'acme' }))
    expect(r.about('! ', 'apps/web/src/plugins/*/ui/**'), r.output).toHaveLength(1)
    expect(r.about('✖ ', 'apps/web/src/plugins/*/ui/**'), r.output).toHaveLength(0)
    expect(r.about('✖ ', 'apps/web/src/reports/**'), r.output).toHaveLength(1)
    // The package form matches the package plugin, so it is neither.
    expect(r.output).not.toContain('`packages/plugin-*/src/ui/**` matches no file')
  })

  it('in the kit repository: a failure', () => {
    const r = check(fixture(null))
    expect(r.about('✖ ', 'apps/web/src/plugins/*/ui/**'), r.output).toHaveLength(1)
    expect(r.status).toBe(1)
  })
})
