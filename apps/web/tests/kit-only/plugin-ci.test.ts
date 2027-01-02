/**
 * `.github/workflows/plugin-ci.yml`'s resolve script — which kits a plugin is proved against, and
 * which of its sibling plugins are installed before it (D31, D34).
 *
 * The script lives INSIDE the workflow on purpose: plugin repositories call that file as `@main`
 * while cloning a RELEASED kit, so it cannot import anything from the kit's `scripts/` — an older
 * tag would not carry it. So this test runs the real thing: it lifts the heredoc out of the YAML,
 * writes it beside a fixture checkout exactly as the runner does, and executes it with node. A
 * restated copy of the logic here would prove the copy. The one stand-in is the `semver` CLI the
 * script runs through npx: the test hands it a script answering `-r <range> <versions…>` with the
 * kit's own range reader (`kitRangeAdmits`), so it runs offline. The `config` project: no database.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const WORKFLOW = readFileSync(path.join(REPO_ROOT, '.github/workflows/plugin-ci.yml'), 'utf8')

/** A heredoc of the workflow, de-indented the way the YAML block scalar de-indents it. */
function heredoc(opener: string, tag: string): string {
  const lines = WORKFLOW.split('\n')
  const start = lines.findIndex(l => l.trim() === `${opener} <<'${tag}'`)
  const end = lines.findIndex((l, i) => i > start && l.trim() === tag)
  expect(start, `the ${tag} heredoc opener`).toBeGreaterThan(-1)
  expect(end, `the ${tag} heredoc terminator`).toBeGreaterThan(start)
  const indent = (lines[start] ?? '').match(/^ */)?.[0].length ?? 0
  return lines
    .slice(start + 1, end)
    .map(l => l.slice(indent))
    .join('\n')
}
const resolveScript = () => heredoc('cat > resolve.mjs', 'RESOLVE')

interface Fixture {
  subdir: string
  manifest: Record<string, unknown>
  /** A tree plugin (`rocketflare-plugin.json`), which 1.0 refuses; a package otherwise. */
  tree?: boolean
}

/** `semver -r <range> <versions…>`: the versions inside, exit 1 for none — over the kit's reader. */
const SEMVER_STAND_IN = `import { kitRangeAdmits } from ${JSON.stringify(
  pathToFileURL(path.join(REPO_ROOT, 'packages/kit-tools/src/plugins/internal/plugin-lib.mjs')).href
)}
const [flag, range, ...versions] = process.argv.slice(2)
if (flag !== '-r') process.exit(2)
const inside = versions.filter(v => kitRangeAdmits(range, v))
if (inside.length === 0) process.exit(1)
console.log(inside.join('\\n'))
`

interface Pair {
  kit: string
  plugin: string
  deps: string
  label: string
  docker: boolean
}

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function run(
  plugins: Fixture[],
  env: { subdirs: string[]; tags?: string[]; kitRef?: string }
): { status: number | null; stderr: string; pairs: Pair[] } {
  const work = mkdtempSync(path.join(tmpdir(), 'plugin-ci-'))
  dirs.push(work)
  for (const p of plugins) {
    mkdirSync(path.join(work, 'plugin', p.subdir), { recursive: true })
    const dir = path.join(work, 'plugin', p.subdir)
    writeFileSync(
      path.join(dir, p.tree ? 'rocketflare-plugin.json' : 'plugin.json'),
      JSON.stringify(p.manifest)
    )
    if (!p.tree) writeFileSync(path.join(dir, 'package.json'), '{}')
  }
  const tags = env.tags ?? ['1.0.0', '1.1.0', '1.2.0']
  writeFileSync(path.join(work, 'semver.mjs'), SEMVER_STAND_IN)
  writeFileSync(path.join(work, 'kit-tags.txt'), `${tags.join('\n')}\n`)
  writeFileSync(path.join(work, 'resolve.mjs'), resolveScript())
  const output = path.join(work, 'github-output')
  writeFileSync(output, '')
  const result = spawnSync(process.execPath, ['resolve.mjs'], {
    cwd: work,
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      RUNNER_TEMP: work,
      GITHUB_OUTPUT: output,
      KIT_CEILING: tags.at(-1) ?? '',
      KIT_REF: env.kitRef ?? '',
      PLUGIN_SUBDIRS: JSON.stringify(env.subdirs),
      SEMVER_CMD: JSON.stringify([process.execPath, path.join(work, 'semver.mjs')]),
      // A deliberately bare environment: the runner's, not this process's (whose type is widened
      // by the Worker's env declaration).
    } as unknown as NodeJS.ProcessEnv,
  })
  const line = readFileSync(output, 'utf8')
    .split('\n')
    .find(l => l.startsWith('pairs='))
  return {
    status: result.status,
    stderr: result.stderr,
    pairs: line ? (JSON.parse(line.slice('pairs='.length)) as Pair[]) : [],
  }
}

const plugin = (id: string, kit: string, requires?: unknown[]): Fixture => ({
  subdir: `plugins/${id}`,
  manifest: {
    id,
    version: '1.0.0',
    kit,
    ...(requires ? { requires: { plugins: requires } } : {}),
  },
})

describe('plugin-ci resolve', () => {
  it('proves a plugin at the oldest and the newest release its range admits, installing nothing first', () => {
    const { status, pairs } = run([plugin('analytics', '>=1.0.0 <2')], {
      subdirs: ['plugins/analytics'],
    })
    expect(status).toBe(0)
    expect(pairs).toEqual([
      { kit: '1.0.0', plugin: 'plugins/analytics', deps: '', label: 'analytics', docker: true },
      { kit: '1.2.0', plugin: 'plugins/analytics', deps: '', label: 'analytics', docker: true },
    ])
  })

  it('sends only the kits that need Docker to a GitHub machine', () => {
    const { pairs } = run([plugin('analytics', '>=1.9.0 <2')], {
      subdirs: ['plugins/analytics'],
      tags: ['1.9.0', '1.30.0', '1.31.0', '1.32.0'],
    })
    expect(pairs.map(p => [p.kit, p.docker])).toEqual([
      ['1.9.0', true],
      ['1.32.0', false],
    ])
    expect(WORKFLOW).toContain(
      "(github.event.pull_request.head.repo.fork || matrix.docker) && 'ubuntu-latest' ||"
    )
  })

  it('installs required plugins first, dependencies before dependants, each once', () => {
    const { status, pairs } = run(
      [
        plugin('base', '>=1.0.0 <2'),
        plugin('connectors', '>=1.0.0 <2', ['base']),
        // Both a string and the object spelling, and a diamond onto `base`.
        plugin('m365', '>=1.0.0 <2', [{ id: 'connectors', minVersion: '1.0.0' }, 'base']),
      ],
      { subdirs: ['plugins/m365'] }
    )
    expect(status).toBe(0)
    expect(pairs.map(p => p.deps)).toEqual([
      'plugins/base plugins/connectors',
      'plugins/base plugins/connectors',
    ])
  })

  it('proves only the releases inside every range, the plugin’s and what it requires', () => {
    const { status, pairs } = run(
      [plugin('connectors', '>=1.1.0 <2'), plugin('m365', '>=1.0.0 <1.2.0', ['connectors'])],
      { subdirs: ['plugins/m365'] }
    )
    expect(status).toBe(0)
    expect(pairs.map(p => p.kit)).toEqual(['1.1.0'])
  })

  it('collapses to one kit when the range admits one release', () => {
    const { pairs } = run(
      [plugin('connectors', '>=1.2.0 <2'), plugin('m365', '^1.0.0', ['connectors'])],
      {
        subdirs: ['plugins/m365'],
      }
    )
    expect(pairs.map(p => p.kit)).toEqual(['1.2.0'])
  })

  it('resolves requirements under kit_ref too, without consulting any range', () => {
    const { status, pairs } = run(
      [plugin('connectors', '>=9.0.0'), plugin('m365', '>=9.0.0', ['connectors'])],
      { subdirs: ['plugins/m365'], kitRef: 'feat/x' }
    )
    expect(status).toBe(0)
    expect(pairs).toEqual([
      {
        kit: 'feat/x',
        plugin: 'plugins/m365',
        deps: 'plugins/connectors',
        label: 'm365',
        docker: false,
      },
    ])
  })

  it('fails naming the id when a required plugin is not in the checkout', () => {
    const { status, stderr } = run([plugin('m365', '^1.0.0', ['connectors'])], {
      subdirs: ['plugins/m365'],
    })
    expect(status).not.toBe(0)
    expect(stderr).toContain("requires plugin 'connectors'")
  })

  it('refuses a requirement cycle', () => {
    const { status, stderr } = run([plugin('a', '^1.0.0', ['b']), plugin('b', '^1.0.0', ['a'])], {
      subdirs: ['plugins/a'],
    })
    expect(status).not.toBe(0)
    expect(stderr).toContain('cycle')
  })

  it("fails on a required plugin's range that admits no release, naming that plugin", () => {
    const { status, stderr } = run(
      [plugin('connectors', '>=1.3.0 <2'), plugin('m365', '^1.0.0', ['connectors'])],
      { subdirs: ['plugins/m365'] }
    )
    expect(status).not.toBe(0)
    expect(stderr).toContain("connectors: kit range '>=1.3.0 <2' admits no released kit version")
  })

  it('fails on ranges that share no release', () => {
    const { status, stderr } = run(
      [plugin('connectors', '>=1.2.0 <2'), plugin('m365', '>=1.0.0 <1.1.0', ['connectors'])],
      { subdirs: ['plugins/m365'] }
    )
    expect(status).not.toBe(0)
    expect(stderr).toContain('m365: no released kit is inside the range')
  })

  it('names the fix for a manifest that still declares minKit, or no range at all', () => {
    const old = plugin('m365', '')
    old.manifest = { id: 'm365', version: '1.0.0', minKit: '0.52.0' }
    let r = run([old], { subdirs: ['plugins/m365'] })
    expect(r.status).not.toBe(0)
    expect(r.stderr).toContain(
      `m365: declares minKit '0.52.0' — kit 1.0 reads a top-level "kit" range`
    )
    old.manifest = { id: 'm365', version: '1.0.0' }
    r = run([old], { subdirs: ['plugins/m365'] })
    expect(r.stderr).toContain('m365: declares no kit range')
  })

  it('refuses a tree plugin, pointing at `pnpm plugin convert`', () => {
    const { status, stderr } = run([{ ...plugin('m365', '^1.0.0'), tree: true }], {
      subdirs: ['plugins/m365'],
    })
    expect(status).not.toBe(0)
    expect(stderr).toContain('is a tree plugin')
    expect(stderr).toContain('pnpm plugin convert')
  })

  it('refuses two directories declaring one id', () => {
    const twin = { ...plugin('connectors', '^1.0.0'), subdir: 'other/connectors' }
    const { status, stderr } = run([plugin('connectors', '^1.0.0'), twin], {
      subdirs: ['plugins/connectors'],
    })
    expect(status).not.toBe(0)
    expect(stderr).toContain("plugin id 'connectors' is declared twice")
  })

  it('passes the requirement list to the install step', () => {
    expect(WORKFLOW).toContain(`PLUGIN_DEPS: \${{ matrix.deps }}`)
    expect(WORKFLOW).toMatch(/for dep in \$PLUGIN_DEPS; do/)
  })
})

describe('the gate step (the oldest kit in range may predate `pnpm gate`)', () => {
  const gateStep = (): string => {
    const start = WORKFLOW.indexOf("- name: The kit's gate")
    expect(start, "the kit's gate step").toBeGreaterThan(-1)
    return WORKFLOW.slice(start, WORKFLOW.indexOf('- name:', start + 1))
  }

  it('probes for the gate script and falls back to the four commands the gate used to be', () => {
    const step = gateStep()
    expect(step).toMatch(/scripts\?\.gate/)
    expect(step).toContain('pnpm gate')
    for (const command of ['pnpm lint', 'pnpm typecheck', 'pnpm test', 'pnpm build']) {
      expect(step).toContain(command)
    }
  })

  it('runs the gate as a copy would, without the kit-only tests', () => {
    expect(gateStep()).toContain('git rm -r -q --ignore-unmatch apps/web/tests/kit-only')
  })

  it("takes a running database or the cloned kit's compose file, and audits the plugin either way", () => {
    expect(WORKFLOW).not.toMatch(/^\s+services:/m)
    expect(WORKFLOW).toContain('pnpm test:db:up')
    expect(WORKFLOW).toContain('docker compose -f apps/web/docker-compose.test.yml')
    expect(WORKFLOW).toContain('node "$KIT_PLUGIN" check')
  })

  it('finds the plugin tool where the cloned kit keeps it: kit-tools from 1.0, scripts/ before', () => {
    expect(WORKFLOW).toContain('KIT_PLUGIN=packages/kit-tools/bin/plugin.mjs')
    expect(WORKFLOW).toContain('KIT_PLUGIN=scripts/plugin.mjs')
  })
})

describe('registering the roles a plugin offers', () => {
  const units = readFileSync(path.join(REPO_ROOT, 'packages/shared/src/units.ts'), 'utf8')

  /** Runs the step's script over a clone with these plugins in its shared barrel. */
  const register = (plugins: Record<string, string[] | undefined>, source = units) => {
    const work = mkdtempSync(path.join(tmpdir(), 'plugin-ci-roles-'))
    dirs.push(work)
    mkdirSync(path.join(work, 'packages/shared/src/plugins'), { recursive: true })
    const file = path.join(work, 'packages/shared/src/units.ts')
    writeFileSync(file, source)
    writeFileSync(
      path.join(work, 'packages/shared/src/plugins/index.ts'),
      Object.keys(plugins)
        .map(id => `import { ${id}Shared } from '@rocketflare/plugin-${id}/contracts'\n`)
        .join('')
    )
    for (const [id, roles] of Object.entries(plugins)) {
      mkdirSync(path.join(work, id))
      writeFileSync(path.join(work, id, 'plugin.json'), JSON.stringify({ id, roles }))
      const name = `@rocketflare/plugin-${id}`
      writeFileSync(path.join(work, id, 'package.json'), JSON.stringify({ name }))
    }
    writeFileSync(
      path.join(work, 'register.mjs'),
      heredoc('cat > "$RUNNER_TEMP/register-roles.mjs"', 'ROLES')
    )
    const args = ['register.mjs', ...Object.keys(plugins)]
    const { status, stderr } = spawnSync(process.execPath, args, { cwd: work, encoding: 'utf8' })
    return { status, stderr, text: readFileSync(file, 'utf8') }
  }

  it('fills the empty APP_ROLES of the kit with every offering plugin, and no other', () => {
    const { status, text } = register({ portal: ['portal_member'], sites: undefined, club: ['c'] })
    expect(status).toBe(0)
    expect(text).toContain('defineRoles({ ...portalShared.roles, ...clubShared.roles })')
    expect(text).toContain("import { portalShared } from '@rocketflare/plugin-portal/contracts'\n")
    expect(text).not.toContain('sitesShared')
  })

  it('leaves the file alone when no plugin offers a role', () => {
    expect(register({ sites: [] })).toMatchObject({ status: 0, text: units })
  })

  it('stops when there is nothing to fill', () => {
    const { status, stderr } = register({ portal: ['portal_member'] }, 'export {}\n')
    expect(status).not.toBe(0)
    expect(stderr).toContain('has no empty APP_ROLES')
  })
})
