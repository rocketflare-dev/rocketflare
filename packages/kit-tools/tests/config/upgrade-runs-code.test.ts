// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/**
/**
 * The upgrade report's "Files that run code": every scaffold file the upgrade replaces, adds,
 * removes or leaves alone with a diff that runs without the app importing it. The rules first
 * (one case per class of file, no git), then over a renamed copy (`fixtures/upgrade-kit.ts`): one
 * release touching a file of each class, a `package.json` whose scripts changed (old and new
 * shown), and a release that touches none (no section at all). Local git only.
 */
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  buildTables,
  RUNS_CODE_RULES,
  runsCodeEntry,
  runsCodeRule,
  scriptChanges,
} from '../../src/upgrade/runs-code.mjs'
import { type Copy, type Kit, kitRepo, renamedCopy } from './fixtures/upgrade-kit'
import { gitStatus, upgrade } from './fixtures/upgrade-run'

// A developer's global gitignore (core.excludesFile, or ~/.config/git/ignore) must not reach the fixtures.
vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null')
vi.stubEnv('XDG_CONFIG_HOME', '/dev/null')

/** The text of a run's report, `report.md` or `report.json`. */
function read(r: { report?: { md: string; json: string } }, which: 'md' | 'json'): string {
  if (!r.report) throw new Error('the run wrote no report')
  return readFileSync(r.report[which], 'utf8')
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`
const HOME_MOVED = "export const title = 'Rocketflare'\nexport const home = '/home'\n"

/**
 * One kit and one copy for the cases over git: release 1.0.1 changes an app module only; 1.0.2
 * changes a file of each class besides. The copy changed its CI workflow, so the release's change
 * to it is left alone. Planning writes nothing in the copy, so the cases share it.
 */
let kit: Kit
let copy: Copy
beforeAll(() => {
  kit = kitRepo({
    '.claude/settings.json': '{ "hooks": {} }\n',
    '.github/workflows/ci.yml': 'on: push\njobs: {}\n',
    '.github/workflows/old.yml': 'on: push\n',
    'apps/web/docker-compose.test.yml': 'services: {}\n',
    'apps/web/wrangler.toml': 'name = "rocketflare"\n',
    'apps/web/package.json': json({ name: 'web', scripts: { dev: 'vite', test: 'vitest' } }),
  })
  copy = renamedCopy(kit)
  copy.write('.github/workflows/ci.yml', 'on: [push, pull_request]\njobs: {}\n')
  copy.commit('the app runs CI on pull requests too')
  kit.release('1.0.1', { 'apps/web/src/home.ts': HOME_MOVED })
  kit.release('1.0.2', {
    '.claude/settings.json': '{ "hooks": { "SessionStart": [] } }\n',
    '.claude/skills/rf-x/tool.mjs': 'console.log(1)\n',
    '.github/workflows/ci.yml': 'on: push\njobs: { test: {} }\n',
    '.github/workflows/old.yml': null,
    '.husky/pre-commit': 'pnpm lint\n',
    '.npmrc': 'engine-strict=true\n',
    'apps/web/vite.config.ts': 'export default {}\n',
    'scripts/setup.mjs': "console.log('setup')\n",
    'apps/web/docker/start.sh': 'exec postgres\n',
    'apps/web/docker-compose.test.yml': 'services: { db: {} }\n',
    'apps/web/wrangler.toml': 'name = "rocketflare"\n[build]\ncommand = "make"\n',
    'apps/web/package.json': json({
      name: 'web',
      scripts: { dev: 'vite --strictPort', test: 'vitest' },
    }),
    'package.json': json({
      name: 'rocketflare',
      version: '1.0.2',
      private: true,
      scripts: { gate: 'node gate.mjs', 'kit:release': 'node scripts/release.mjs' },
    }),
  })
})
afterAll(() => {
  copy?.cleanup()
  kit?.cleanup()
})

describe('the rules', () => {
  it.each([
    ['.claude/settings.json', 'claude-settings'],
    ['.mcp.json', 'mcp-servers'],
    ['.claude/skills/rf-security/tools/guard-hook.mjs', 'claude-code'],
    ['.claude/hooks/check.sh', 'claude-code'],
    ['.github/workflows/ci.yml', 'github-workflows'],
    ['.github/actions/setup/action.yml', 'github-workflows'],
    ['.husky/pre-commit', 'git-hooks'],
    ['lefthook.yml', 'git-hooks'],
    ['package.json', 'package-scripts'],
    ['apps/web/package.json', 'package-scripts'],
    ['.npmrc', 'pnpm-settings'],
    ['pnpm-workspace.yaml', 'pnpm-settings'],
    ['apps/web/vite.config.ts', 'tool-configs'],
    ['apps/evals/vitest.unit.config.ts', 'tool-configs'],
    ['apps/web/postcss.config.js', 'tool-configs'],
    ['packages/plugin-orders/src/build.ts', 'plugin-build'],
    ['scripts/install.sh', 'scripts'],
    ['apps/web/scripts/seed.ts', 'scripts'],
    ['apps/web/docker/neon-proxy-start.sh', 'shell'],
    ['.envrc', 'shell'],
    ['apps/web/docker/Dockerfile.neon-proxy', 'containers'],
    ['apps/web/docker-compose.test.yml', 'containers'],
    ['.devcontainer/devcontainer.json', 'containers'],
    ['apps/web/wrangler.staging.toml', 'wrangler-build'],
  ])('%s runs code: %s', (rel, id) => {
    expect(runsCodeRule(rel)?.id).toBe(id)
  })

  it.each([
    'apps/web/src/home.ts',
    'packages/plugin-orders/src/server.ts',
    '.claude/skills/rf-upgrade/SKILL.md',
    '.claude/rules/kit/api.md',
    '.github/ci-plugins.json',
    'README.md',
    'apps/web/.dev.vars.example',
  ])('%s does not run on its own', rel => {
    expect(runsCodeRule(rel)).toBeNull()
  })

  it('every rule says what triggers it and why it is listed', () => {
    for (const rule of RUNS_CODE_RULES) {
      expect(rule.trigger.length, rule.id).toBeGreaterThan(10)
      expect(rule.why.length, rule.id).toBeGreaterThan(10)
      expect(rule.paths.length, rule.id).toBeGreaterThan(0)
    }
  })

  it('a package.json is listed only when a script changed, with old and new', () => {
    const before = JSON.stringify({ name: 'x', version: '1.0.0', scripts: { a: 'one', b: 'two' } })
    const sameScripts = JSON.stringify({
      name: 'x',
      version: '2.0.0',
      scripts: { a: 'one', b: 'two' },
    })
    const after = JSON.stringify({ scripts: { a: 'one', b: 'TWO', c: 'three' } })
    expect(runsCodeEntry('package.json', before, sameScripts)).toBeNull()
    expect(scriptChanges(before, after)).toEqual([
      { script: 'b', from: 'two', to: 'TWO' },
      { script: 'c', from: null, to: 'three' },
    ])
    expect(runsCodeEntry('package.json', before, null)?.scripts).toEqual([
      { script: 'a', from: 'one', to: null },
      { script: 'b', from: 'two', to: null },
    ])
  })

  it('a wrangler toml is listed only when its [build] changed', () => {
    const toml = (build: string) =>
      `name = "x"\nmain = "src/worker.ts"\n${build}\n[vars]\nAPP_ENV = "production"\n`
    const plain = toml('')
    const withBuild = toml('[build]\ncommand = "pnpm build:api"\n')
    expect(buildTables(withBuild)).toBe('[build]\ncommand = "pnpm build:api"')
    expect(
      runsCodeEntry('apps/web/wrangler.toml', plain, plain.replace('production', 'staging'))
    ).toBeNull()
    expect(runsCodeEntry('apps/web/wrangler.toml', plain, withBuild)).toMatchObject({
      rule: 'wrangler-build',
      build: { from: null, to: '[build]\ncommand = "pnpm build:api"' },
    })
    const env = '[env.staging.build]\ncommand = "make"\n'
    expect(buildTables(toml(env))).toBe('[env.staging.build]\ncommand = "make"')
  })
})

describe('in the plan and the report', () => {
  it('a release touching a file of each class: each listed, with what happened to it', () => {
    const r = upgrade(copy, ['--to', '1.0.2'])
    expect(r.exitCode, r.out).toBe(0)
    expect(gitStatus(copy.root)).toBe('')
    const listed = Object.fromEntries(r.plan.runsCode.map((e: any) => [e.path, [e.rule, e.change]]))
    expect(listed).toEqual({
      '.claude/settings.json': ['claude-settings', 'replaced'],
      '.claude/skills/rf-x/tool.mjs': ['claude-code', 'added'],
      '.github/workflows/ci.yml': ['github-workflows', 'leftAlone'],
      '.github/workflows/old.yml': ['github-workflows', 'removed'],
      '.husky/pre-commit': ['git-hooks', 'added'],
      '.npmrc': ['pnpm-settings', 'added'],
      'apps/web/docker-compose.test.yml': ['containers', 'replaced'],
      'apps/web/docker/start.sh': ['shell', 'added'],
      'apps/web/package.json': ['package-scripts', 'replaced'],
      'apps/web/vite.config.ts': ['tool-configs', 'added'],
      'apps/web/wrangler.toml': ['wrangler-build', 'replaced'],
      'package.json': ['package-scripts', 'merged'],
      'scripts/setup.mjs': ['scripts', 'added'],
    })
    const ci = r.plan.runsCode.find((e: any) => e.path === '.github/workflows/ci.yml')
    // The app and the release changed neighbouring lines: no clean merge, so a suggestion.
    expect(ci).toMatchObject({
      scaffold: 'suggestions',
      diff: 'suggestions/.github/workflows/ci.yml.diff',
    })
    // Printed with the plan, after the summary and before the line that offers `--apply`.
    const at = r.out.indexOf('Files that run code (13):')
    expect(at, r.out).toBeGreaterThan(r.out.indexOf('porting notes:'))
    expect(at).toBeLessThan(r.out.indexOf('`--apply` writes it'))
    expect(r.out).toContain(
      "- `.github/workflows/ci.yml`: left alone (the app changed it, and the kit's change did not merge cleanly); the kit's change is .upgrade/1.0.2/suggestions/.github/workflows/ci.yml.diff. Runs: GitHub Actions"
    )
    // The report: the section first of the classes, and the same list in the JSON.
    const md = read(r, 'md')
    expect(md.indexOf('## Files that run code')).toBeGreaterThan(-1)
    expect(md.indexOf('## Files that run code')).toBeLessThan(
      md.indexOf('## Scaffold files replaced')
    )
    expect(md).toContain(
      '- `.claude/settings.json`: replaced (the app had not changed it). Runs: Claude Code'
    )
    expect(md).toContain('  - `[build]`: (none) → `[build] ⏎ command = "make"`')
    const report = JSON.parse(read(r, 'json'))
    expect(Object.keys(report).indexOf('runsCode')).toBe(
      Object.keys(report).indexOf('refusals') + 1
    )
    expect(report.runsCode).toHaveLength(13)
  })

  it('a package.json whose scripts changed shows each old and new command', () => {
    const r = upgrade(copy, ['--to', '1.0.2'])
    expect(r.exitCode, r.out).toBe(0)
    const web = r.plan.runsCode.find((e: any) => e.path === 'apps/web/package.json')
    expect(web).toMatchObject({
      change: 'replaced',
      scripts: [{ script: 'dev', from: 'vite', to: 'vite --strictPort' }],
    })
    // The root package.json is not the base release rendered (this copy kept the kit-only script
    // the render drops, on the line after the one the release changes): the lines conflict, the
    // file is merged by key, and the kit's script change is still shown.
    const root = r.plan.runsCode.find((e: any) => e.path === 'package.json')
    expect(root).toMatchObject({
      change: 'merged',
      scaffold: 'merged',
      scripts: [{ script: 'gate', from: 'echo gate', to: 'node gate.mjs' }],
    })
    const md = read(r, 'md')
    expect(md).toContain('  - script `dev`: `vite` → `vite --strictPort`')
    expect(r.out).toContain('  - script `gate`: `echo gate` → `node gate.mjs`')
  })

  it('a release touching no such file: no section, and an empty list in the JSON', () => {
    const r = upgrade(copy, ['--to', '1.0.1'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.plan.scaffold.replaced).toEqual([{ path: 'apps/web/src/home.ts' }])
    expect(r.plan.runsCode).toEqual([])
    expect(r.out).not.toContain('Files that run code')
    expect(read(r, 'md')).not.toContain('Files that run code')
    expect(JSON.parse(read(r, 'json')).runsCode).toEqual([])
  })
})
