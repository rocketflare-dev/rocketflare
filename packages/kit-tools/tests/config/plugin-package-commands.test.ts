// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/**
/**
 * `plugin add|upgrade|remove` for a plugin that is a sealed package (`plugin-package.mjs`): the
 * plan, the refusals and the writes, over a git fixture (`fixtures/plugin-repo.ts`) with releases
 * 1.0.0, 1.0.1 and 1.0.2 of `orders`. In-process: no install, no network, the identity formatter
 * and a runner that records commands. A plan writes nothing; a refusal leaves the tree
 * byte-identical; a run killed between two writes is undone by git alone.
 */
import { readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { offeredRoleProblem } from '@rocketflare/kit-contracts/plugins/types'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { pluginIdProblem } from '../../src/plugins/internal/plugin-lib.mjs'
import {
  applyPackagePlan,
  awaitsFinish,
  exitOf,
  exportCommand,
  exportPackage,
  fetchPackageRelease,
  finishCommands,
  installedPackage,
  isPackageSource,
  outsideKitEntries,
  packageFindings,
  planPackageAdd,
  planPackageRemove,
  planPackageUpgrade,
  readPackageRelease,
  renderPackagePlan,
  surfaceVersionEdits,
  undeclaredUsesLine,
  unsupportedManifestProblems,
} from '../../src/plugins/package/plugin-package.mjs'
import { deriveNames } from '../../src/setup/internal/rename-lib.mjs'
import { identityFormatter } from '../../src/upgrade/upgrade-plan.mjs'
import { verifyTree } from '../../src/upgrade/verify-lib.mjs'
import {
  appTree,
  EXTRA,
  ID,
  PKG,
  type PluginRepo,
  pluginRepo,
  release,
  SUBDIR,
  UI,
  V100,
  V101,
  V102,
} from './fixtures/plugin-repo'
import type { SealedTree } from './fixtures/sealed-tree'
import { snapshot } from './fixtures/upgrade-run'

// A developer's global gitignore (core.excludesFile, or ~/.config/git/ignore) must not reach the fixtures.
vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null')
vi.stubEnv('XDG_CONFIG_HOME', '/dev/null')

const names = deriveNames('my-app')
const TODAY = '2026-12-04'
let repo: PluginRepo
const made: string[] = []

beforeAll(() => {
  repo = pluginRepo()
  repo.publish('1.0.0', V100)
  repo.publish('1.0.1', V101)
  repo.publish('1.0.2', V102)
  made.push(repo.root)
})
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

function app(): SealedTree {
  const t = appTree()
  made.push(t.root)
  return t
}
const read = (t: SealedTree, rel: string) => readFileSync(path.join(t.root, rel), 'utf8')
const status = (t: SealedTree) => t.git('status', '--porcelain', '--untracked-files=all')
const commit = (t: SealedTree, m: string) => {
  t.git('add', '-A')
  t.git('commit', '-q', '-m', m)
}

function fetch(t: SealedTree, version: string, from: PluginRepo = repo) {
  const got = fetchPackageRelease({
    root: t.root,
    gitDir: from.root,
    ref: `orders-v${version}`,
    subdir: SUBDIR,
    id: ID,
  })
  if ('problems' in got) return { id: ID, problems: got.problems }
  return readPackageRelease(got, { id: ID, version })
}

function planAdd(
  t: SealedTree,
  version = '1.0.0',
  extra: Record<string, unknown> = {},
  from: PluginRepo = repo
) {
  const r = fetch(t, version, from)
  return planPackageAdd({
    root: t.root,
    release: r,
    names,
    format: identityFormatter,
    source: { repo: from.root, subdir: SUBDIR, version, commit: 'commit' in r ? null : null },
    today: TODAY,
    ...extra,
  })
}

/** The plan `plugin upgrade` makes: the installed release fetched again as the merge's base. */
function planUp(t: SealedTree, version: string, from: PluginRepo = repo) {
  const installed = installedPackage(t.root, ID)
  if ('error' in installed) throw new Error(installed.error)
  const kitManifest = JSON.parse(read(t, '.rocketflare.json'))
  return planPackageUpgrade({
    root: t.root,
    id: ID,
    installed,
    target: fetch(t, version, from),
    base: fetch(t, installed.manifest.plugin.version, from),
    names,
    format: identityFormatter,
    kitManifest,
    today: TODAY,
    source: { repo: from.root, commit: from.git('rev-parse', `orders-v${version}`).trim() },
  })
}

function planRemove(t: SealedTree, force = false) {
  const raw = JSON.parse(read(t, '.rocketflare.json'))
  return planPackageRemove({
    root: t.root,
    id: ID,
    surface: raw.surfaces.find((s: { id: string }) => s.id === ID),
    names,
    format: identityFormatter,
    force,
    kitManifest: raw,
  })
}

function apply(t: SealedTree, plan: any, options: { afterWrite?: (i: number) => void } = {}) {
  const commands: string[] = []
  const r = applyPackagePlan({
    root: t.root,
    plan,
    run: (cmd: string, args: string[]) => {
      commands.push([path.basename(cmd), ...args].join(' '))
      return { status: 0 }
    },
    afterWrite: options.afterWrite,
  })
  return { ...r, commands }
}

/** A plan must leave the tree byte for byte; so must a refusal. */
function unchanged(t: SealedTree, run: () => any) {
  const before = snapshot(t.root)
  const result = run()
  expect(snapshot(t.root)).toEqual(before)
  expect(status(t)).toBe('')
  return result
}

describe('plugin add --no-checks, then plugin finish', () => {
  /** `orders`, then `stock`, which requires it and declares toml material and a binding. */
  let stock: PluginRepo
  const STOCK_UI = 'apps/web/src/plugins/stock/ui.ts'
  beforeAll(() => {
    stock = pluginRepo()
    made.push(stock.root)
    const text = (rel: string) => (V100[rel] as string).replaceAll('orders', 'stock')
    const files = Object.fromEntries(
      Object.keys(V100)
        .filter(rel => V100[rel] != null && !rel.startsWith('scaffold/'))
        .map(rel => [rel, text(rel)])
    )
    const manifest = JSON.parse(files['plugin.json'] as string)
    stock.publish('1.0.0', {
      ...files,
      'plugin.json': `${JSON.stringify({
        ...manifest,
        scaffold: { assembly: { ui: STOCK_UI } },
        requires: { plugins: ['orders'] },
        bindings: [{ type: 'kv_namespace', binding: 'STOCK_CACHE' }],
        crons: ['0 3 * * *'],
      })}\n`,
      [`scaffold/${STOCK_UI}`]: "export const stockUi = { id: 'stock' }\n",
    })
  })
  const planStock = (t: SealedTree) => {
    const got = fetchPackageRelease({
      root: t.root,
      gitDir: stock.root,
      ref: 'orders-v1.0.0',
      subdir: SUBDIR,
      id: 'stock',
    })
    if ('problems' in got) throw new Error(got.problems.join('\n'))
    return planPackageAdd({
      root: t.root,
      release: readPackageRelease(got, { id: 'stock', version: '1.0.0' }),
      names,
      format: identityFormatter,
      source: { repo: stock.root, subdir: SUBDIR, version: '1.0.0', commit: null },
      today: TODAY,
      installedIds: [ID],
    })
  }

  /** The commands that exist in this kit, standing in for what they write: one file each, from the whole tree. */
  const tools = ['test-tiers.mjs', 'provision.ts', 'unit-doors.mjs', 'plugin-api-doc.mjs']
  function kitApp() {
    const t = app()
    for (const tool of tools) t.write(`packages/kit-tools/bin/${tool}`, '// a command\n')
    t.write('package.json', `${JSON.stringify({ name: 'my-app', scripts: { types: 'x' } })}\n`)
    t.write('pnpm-lock.yaml', "lockfileVersion: '9.0'\n\nimporters:\n")
    commit(t, 'commands')
    return t
  }
  const runner = (t: SealedTree, ran: string[]) => (cmd: string, args: string[]) => {
    const line = [path.basename(cmd), ...args].join(' ')
    ran.push(line)
    const installed = JSON.parse(read(t, '.rocketflare.json')).surfaces.map((s: any) => s.id)
    if (args[0] === 'install')
      t.write(
        'pnpm-lock.yaml',
        `lockfileVersion: '9.0'\n\nimporters:\n${installed.map((id: string) => `\n  packages/plugin-${id}:\n`).join('')}`
      )
    else t.write(`generated/${args.at(-1)?.replaceAll('/', '-')}.txt`, `${installed.join()}\n`)
    return { status: 0 }
  }

  it('writes the tree the ordinary adds write, each command once', () => {
    const one = kitApp()
    const ranOne: string[] = []
    for (const plan of [() => planAdd(one), () => planStock(one)]) {
      const r = applyPackagePlan({
        root: one.root,
        plan: plan(),
        run: runner(one, ranOne),
        allowDirty: true,
      })
      expect(r.exitCode).toBe(0)
    }

    const all = kitApp()
    const ranAll: string[] = []
    const run = runner(all, ranAll)
    for (const plan of [() => planAdd(all), () => planStock(all)]) {
      const p = plan()
      expect(p.status).toBe('plan')
      applyPackagePlan({ root: all.root, plan: { ...p, commands: [] }, run, allowDirty: true })
    }
    expect(ranAll).toEqual([])
    expect([ID, 'stock'].map(id => awaitsFinish(all.root, id))).toEqual([true, true])
    for (const c of finishCommands(all.root, [ID, 'stock'])) run(c.cmd, c.args)
    expect([ID, 'stock'].map(id => awaitsFinish(all.root, id))).toEqual([false, false])

    expect(snapshot(all.root)).toEqual(snapshot(one.root))
    // Every command any plan names, once, in the order of the plan that names them all.
    expect(new Set(ranAll)).toEqual(new Set(ranOne))
    expect(ranAll).toEqual(ranOne.slice(-ranAll.length))
  })

  it('leaves out what no plugin declares', () => {
    const t = kitApp()
    applyPackagePlan({ root: t.root, plan: planAdd(t), run: runner(t, []) })
    expect(finishCommands(t.root, [ID]).map(c => c.id)).toEqual([
      'install',
      'tiers',
      'unit-doors',
      'plugin-api-doc',
    ])
  })
})

describe('plugin add (a package)', () => {
  it('plans every write, then writes exactly those: package, scaffold, barrels, dependency, records', () => {
    const t = app()
    const plan = unchanged(t, () => planAdd(t))
    expect(plan.status).toBe('plan')
    expect(plan.refusals).toEqual([])
    // The package byte for byte, never translated; the scaffold in the app's names.
    const pkgFiles = plan.writes.filter((w: any) => w.section === 'package').map((w: any) => w.path)
    expect(pkgFiles).toContain(`${PKG}/release.json`)
    expect(pkgFiles).toContain(`${PKG}/scaffold/${UI}`)
    expect(pkgFiles.some((p: string) => p.includes('docs/upgrades'))).toBe(false)
    expect(plan.scaffold.added).toEqual([{ path: UI }])
    expect(plan.barrels.flatMap((b: any) => b.lines)).toEqual([
      "import { ordersShared } from '@rocketflare/plugin-orders/contracts'",
      'SHARED_PLUGINS entry: ordersShared',
      "import { ordersServer } from '@rocketflare/plugin-orders/server'",
      'SERVER_PLUGINS entry: ordersServer',
      "import { ordersUi } from './orders/ui'",
      'UI_PLUGINS entry: ordersUi',
      "export * from '@rocketflare/plugin-orders/schema'",
    ])
    expect(plan.dependencies.map((d: any) => d.path)).toEqual([
      'apps/web/package.json',
      'packages/shared/package.json',
    ])
    expect(plan.tables).toEqual(['orders_items'])
    const text = renderPackagePlan(plan).join('\n')
    expect(text).toContain('git checkout -- . && git clean -fd')
    expect(text).toContain('git does not undo node_modules')
    expect(text).toContain('not signed')
    expect(text).toContain('pnpm db:generate --name plugin-orders-1.0.0`')

    const r = apply(t, plan)
    expect(r.exitCode).toBe(0)
    expect(r.commands[0]).toBe('pnpm install --no-frozen-lockfile')
    expect(read(t, `${PKG}/README.md`)).toBe(V100['README.md'])
    expect(read(t, UI)).toBe(
      "// The My App orders pages.\nexport const ordersUi = { id: 'orders' }\n"
    )
    expect(read(t, 'apps/web/src/plugins/schema.ts')).toBe(
      "/** The schema barrel. */\nexport * from '@rocketflare/plugin-orders/schema'\n"
    )
    expect(JSON.parse(read(t, 'apps/web/package.json')).dependencies).toEqual({
      '@rocketflare/plugin-orders': 'workspace:*',
      hono: '^4.13.0',
    })
    expect(JSON.parse(read(t, 'apps/cli/package.json')).dependencies).toEqual({})
    const surface = JSON.parse(read(t, '.rocketflare.json')).surfaces[0]
    expect(surface).toMatchObject({
      id: ID,
      kind: 'plugin',
      anchor: `${PKG}/plugin.json`,
      package: '@rocketflare/plugin-orders',
      paths: [`${PKG}/**`, 'apps/web/src/plugins/orders/**'],
      source: { repo: repo.root, subdir: SUBDIR, version: '1.0.0' },
    })
    // The surface and the package's own release.json are the record; no lock is written.
    expect(() => read(t, '.rocketflare.lock.json')).toThrow()
    expect(plan.records.map((r: { path: string }) => r.path)).toEqual(['.rocketflare.json'])
    expect(verifyTree(t.root).status).toBe('clean')
    expect(packageFindings(t.root, ID)).toEqual([])
    commit(t, 'add orders')
  })

  it('fails the check on a browser plugin its "./build" does not export', () => {
    const release = pluginRepo()
    made.push(release.root)
    const json = (text: unknown, more: object) =>
      `${JSON.stringify({ ...JSON.parse(text as string), ...more }, null, 2)}\n`
    const { exports } = JSON.parse(V100['package.json'] as string)
    release.publish('1.0.0', {
      ...V100,
      'plugin.json': json(V100['plugin.json'], { dev: { browserPlugins: ['noServer', 'gone'] } }),
      'package.json': json(V100['package.json'], {
        exports: { ...exports, './build': './src/build.ts' },
      }),
      'src/build.ts': "export const noServer = () => ({ name: 'x' })\n",
    })
    const t = app()
    const plan = planPackageAdd({
      root: t.root,
      release: fetch(t, '1.0.0', release),
      names,
      format: identityFormatter,
      source: { repo: release.root, subdir: SUBDIR, version: '1.0.0', commit: null },
      today: TODAY,
    })
    apply(t, plan)
    const found = packageFindings(t.root, ID)
    expect(found.map(f => f.key)).toEqual([`${ID}:package-browser-plugins`])
    expect(found[0]?.problem).toContain('exports no gone')
  })

  it('prints the lines that register the roles it offers, and writes none of them', () => {
    const UNITS = 'packages/shared/src/units.ts'
    const offering = pluginRepo()
    made.push(offering.root)
    const manifest = JSON.parse(V100['plugin.json'] as string)
    manifest.roles = ['orders_buyer', 'orders_agent']
    const files = {
      ...V100,
      'plugin.json': `${JSON.stringify(manifest, null, 2)}\n`,
      'src/contracts.ts':
        "export const ordersShared = { id: 'orders', roles: { orders_buyer: {}, orders_agent: {} } }\n",
    }
    offering.publish('1.0.0', files)
    const plan = (t: SealedTree) =>
      planPackageAdd({
        root: t.root,
        release: fetch(t, '1.0.0', offering),
        names,
        format: identityFormatter,
        source: { repo: offering.root, subdir: SUBDIR, version: '1.0.0', commit: null },
        today: TODAY,
      })
    const t = app()
    const units = 'export const APP_ROLES = defineRoles({}) // not ordersShared.roles yet\n'
    writeFileSync(path.join(t.root, UNITS), units)
    commit(t, 'units')
    const first = unchanged(t, () => plan(t))
    expect(first.roles).toEqual({
      offered: ['orders_buyer', 'orders_agent'],
      file: UNITS,
      lines: [
        "import { ordersShared } from '@rocketflare/plugin-orders/contracts'",
        'export const APP_ROLES = defineRoles({ ...ordersShared.roles })',
      ],
    })
    const text = renderPackagePlan(first).join('\n')
    for (const line of first.roles?.lines ?? []) expect(text).toContain(line)

    expect(apply(t, first).exitCode).toBe(0)
    expect(read(t, UNITS)).toBe(units)
    const roleFindings = () =>
      packageFindings(t.root, ID).filter(f => f.key.includes(':package-role'))
    expect(roleFindings()).toMatchObject([
      { severity: 'warn', key: `${ID}:package-role-unregistered` },
    ])

    // One of the two by hand, then both by the printed line.
    writeFileSync(path.join(t.root, UNITS), 'defineRoles({ orders_buyer: {} })\n')
    expect(roleFindings()[0]?.problem).toContain('the roles orders_agent,')
    writeFileSync(path.join(t.root, UNITS), 'defineRoles({ ...ordersShared.roles })\n')
    expect(roleFindings()).toEqual([])

    // Removing the plugin while they are registered says whose memberships to end first.
    commit(t, 'register')
    expect(planRemove(t, true).warnings.join('\n')).toContain('orders_buyer, orders_agent')

    // A manifest that has drifted from its contracts fails.
    writeFileSync(path.join(t.root, PKG, 'src/contracts.ts'), '// orders_buyer\nexport {}\n')
    expect(roleFindings()).toMatchObject([
      { severity: 'fail', key: `${ID}:package-role-undeclared` },
    ])
  })

  it('refuses a plugin offering a role outside its own name, by the rule the contracts hold', () => {
    const problems = (roles: unknown) => unsupportedManifestProblems({ id: ID, roles })
    const long = `orders_${'x'.repeat(40)}`
    for (const good of ['orders_buyer', 'orders_orgAdmin']) {
      expect(problems([good]), good).toEqual([])
      expect(offeredRoleProblem(ID, good), good).toBeNull()
    }
    for (const bad of [
      'admin',
      'administrator',
      'invoices_buyer',
      'orders_',
      'orders buyer',
      long,
    ]) {
      expect(problems([bad]), bad).toHaveLength(1)
      expect(offeredRoleProblem(ID, bad), bad).toEqual(expect.any(String))
    }
    expect(problems([7])).toHaveLength(1)
    expect(problems({ orders_buyer: {} })).toHaveLength(1)
  })

  it("adds the libraries its scaffold imports to the app's package, leaving one held in range", () => {
    // `plugin.json` `dependencies`: the scaffold compiles in the app, so resolves from its packages.
    const withDeps = pluginRepo()
    made.push(withDeps.root)
    const manifest = JSON.parse(V100['plugin.json'] as string)
    manifest.dependencies = { 'apps/web': { hono: '^4.0.0', 'left-pad': '^1.3.0' } }
    withDeps.publish('1.0.0', {
      ...V100,
      'plugin.json': `${JSON.stringify(manifest, null, 2)}\n`,
    })
    const t = app()
    const plan = unchanged(t, () =>
      planPackageAdd({
        root: t.root,
        release: fetch(t, '1.0.0', withDeps),
        names,
        format: identityFormatter,
        source: { repo: withDeps.root, subdir: SUBDIR, version: '1.0.0', commit: null },
        today: TODAY,
      })
    )
    expect(plan.status).toBe('plan')
    expect(plan.dependencies.map((d: any) => `${d.path} ${d.dependency}`)).toEqual([
      'apps/web/package.json "@rocketflare/plugin-orders": "workspace:*"',
      'apps/web/package.json "left-pad": "^1.3.0"',
      'packages/shared/package.json "@rocketflare/plugin-orders": "workspace:*"',
    ])
    expect(apply(t, plan).exitCode).toBe(0)
    expect(JSON.parse(read(t, 'apps/web/package.json')).dependencies).toEqual({
      '@rocketflare/plugin-orders': 'workspace:*',
      hono: '^4.13.0',
      'left-pad': '^1.3.0',
    })
    // Removing the plugin leaves them: the app's code may import them by then.
    commit(t, 'add orders')
    const removed = planRemove(t, true)
    expect(apply(t, removed).exitCode).toBe(0)
    expect(JSON.parse(read(t, 'apps/web/package.json')).dependencies).toEqual({
      hono: '^4.13.0',
      'left-pad': '^1.3.0',
    })
  })

  it('refuses, writing nothing: a tampered release, an escaping path, a case twin, a foreign file, installed twice', () => {
    // A file that does not hash as release.json lists.
    const bad = pluginRepo()
    made.push(bad.root)
    bad.publish('1.0.0', V100, {
      tamper: dir => writeFileSync(path.join(dir, 'src/server.ts'), 'export const evil = 1\n'),
    })
    const t = app()
    const fetchFrom = (from: PluginRepo) => {
      const got = fetchPackageRelease({
        root: t.root,
        gitDir: from.root,
        ref: 'orders-v1.0.0',
        subdir: SUBDIR,
        id: ID,
      })
      return 'problems' in got
        ? { id: ID, problems: got.problems }
        : readPackageRelease(got, { id: ID, version: '1.0.0' })
    }
    const addFrom = (from: PluginRepo, extra = {}) =>
      planPackageAdd({
        root: t.root,
        release: fetchFrom(from),
        names,
        format: identityFormatter,
        source: { repo: from.root, subdir: SUBDIR, version: '1.0.0', commit: null },
        today: TODAY,
        ...extra,
      })
    let plan = unchanged(t, () => addFrom(bad))
    expect(plan.status).toBe('refused')
    expect(plan.refusals[0].details.join('\n')).toContain('src/server.ts')
    expect(exitOf(plan)).toBe(1)
    expect(plan.writes).toEqual([])

    // A file the manifest does not list (an extra engine file, smuggled in).
    const extra = pluginRepo()
    made.push(extra.root)
    extra.publish('1.0.0', V100, {
      tamper: dir => writeFileSync(path.join(dir, 'src/smuggled.ts'), 'export {}\n'),
    })
    plan = unchanged(t, () => addFrom(extra))
    expect(plan.status).toBe('refused')
    expect(plan.refusals[0].details.join('\n')).toContain('smuggled')

    // A case twin in the release.
    const twin = pluginRepo()
    made.push(twin.root)
    twin.publish('1.0.0', V100, {
      tamper: dir => writeFileSync(path.join(dir, 'README.MD'), 'x\n'),
    })
    plan = unchanged(t, () => addFrom(twin))
    expect(plan.status).toBe('refused')

    // A symlink in the release.
    const linked = pluginRepo()
    made.push(linked.root)
    linked.publish('1.0.0', V100, {
      tamper: dir => symlinkSync('/etc/hosts', path.join(dir, 'src/link.ts')),
    })
    plan = unchanged(t, () => addFrom(linked))
    expect(plan.status).toBe('refused')

    // A manifest that declares what a package cannot carry.
    const hooks = pluginRepo()
    made.push(hooks.root)
    hooks.publish('1.0.0', {
      ...V100,
      'plugin.json': `${JSON.stringify({ id: ID, version: '1.0.0', hostFiles: [{ from: 'x', path: 'y' }] })}\n`,
    })
    plan = unchanged(t, () => addFrom(hooks))
    expect(plan.refusals[0].code).toBe('manifest')

    // An app file where the scaffold lands.
    t.write(UI, 'export const mine = 1\n')
    commit(t, 'mine')
    plan = unchanged(t, () => planAdd(t))
    expect(plan.refusals[0].code).toBe('path-taken')
    expect(plan.refusals[0].details).toEqual([`${UI}: the app has its own file there`])
    expect(exitOf(plan)).toBe(7)
    t.git('rm', '-q', UI)
    commit(t, 'not mine')

    // A name the kit lacks is a warning in the plan, never a refusal.
    const warned = planAdd(t, '1.0.0', {
      api: { warn: ['api: orders imports chat, which this kit does not have'], note: [] },
    })
    expect(warned.status).not.toBe('refused')
    expect(warned.warnings).toContain('api: orders imports chat, which this kit does not have')

    // Installed twice.
    plan = unchanged(t, () => planAdd(t, '1.0.0', { installedIds: [ID] }))
    expect(plan.refusals[0].code).toBe('installed')
  })

  it('refuses, writing nothing, an id the app already uses for a plugin of its own, recorded or not', () => {
    const SERVER = 'apps/web/src/plugins/server.ts'
    const refused = (t: SealedTree, extra = {}) => {
      const plan = unchanged(t, () => planAdd(t, '1.0.0', extra))
      expect(plan.refusals[0]?.code).toBe('installed')
      expect(exitOf(plan)).toBe(7)
      expect(plan.writes).toEqual([])
      // `plugin upgrade` reads a release of the installed plugin, and the app's own has none.
      expect(renderPackagePlan(plan).join('\n')).not.toContain('plugin upgrade')
      return plan.refusals[0]
    }
    for (const [spec, name] of [
      ['./orders', 'ordersServer'],
      ['./orders/server', 'mine'],
      ['../orders', 'mine'],
      ['@/plugins/orders/server', 'mine'],
      ['@mine/plugin-orders/server', 'mine'],
      ['./elsewhere', 'ordersServer'],
    ]) {
      const t = app()
      const before = read(t, SERVER)
      const wired = before.replace(
        /^export const SERVER_PLUGINS = \[/m,
        `import { ${name} } from '${spec}'\n$&${name}`
      )
      expect(wired).not.toBe(before)
      t.write(SERVER, wired)
      commit(t, 'my own orders plugin, by hand')
      const why = refused(t)
      expect(why.reason, spec).toContain('wired in by hand')
      expect(why.details.join('\n'), spec).toContain(SERVER)
      expect(why.ways.join('\n')).toContain('another id')
    }
    const own = refused(app(), { installedIds: [ID], ownIds: [ID] })
    expect(own.reason).toContain("the app's own")
    // Another plugin wired by hand, whose name only starts or ends like it, is no clash.
    const t = app()
    t.write(
      SERVER,
      read(t, SERVER).replace(
        /^export const SERVER_PLUGINS = \[/m,
        "import { reordersServer } from './orders-archive'\nimport { x } from '@mine/plugin-reorders/orders'\n$&reordersServer"
      )
    )
    commit(t, 'two others')
    expect(planAdd(t).status).toBe('plan')
  })

  it('checks release notes the release lists, and excuses only unlisted ones', () => {
    const listed = pluginRepo()
    made.push(listed.root)
    listed.publish('1.0.0', V100, { listNotes: true })
    const t = app()
    const got = fetchPackageRelease({
      root: t.root,
      gitDir: listed.root,
      ref: 'orders-v1.0.0',
      subdir: SUBDIR,
      id: ID,
    })
    if ('problems' in got) throw new Error(got.problems.join('\n'))
    const r = readPackageRelease(got, { id: ID, version: '1.0.0' })
    expect(r.problems).toEqual([])
    expect(Object.keys(r.manifest.packages['plugin-orders'].files)).toContain(
      'docs/upgrades/1.0.0.md'
    )
    // A listed note that changed is a changed file, not an excused one.
    writeFileSync(path.join(got.dir, PKG, 'docs/upgrades/1.0.0.md'), 'changed\n')
    expect(readPackageRelease(got, { id: ID, version: '1.0.0' }).problems).toEqual([
      `changed ${PKG}/docs/upgrades/1.0.0.md`,
    ])
  })

  it('refuses a scaffold path the app ignores, so git could neither show nor undo it', () => {
    const t = app()
    t.write('.gitignore', `${read(t, '.gitignore')}apps/web/src/plugins/orders/\n`)
    commit(t, 'ignore')
    const plan = unchanged(t, () => planAdd(t))
    expect(plan.refusals.map((r: any) => r.code)).toContain('ignored-path')
  })

  it('a run killed between two writes is undone by git alone', () => {
    const t = app()
    const plan = planAdd(t)
    const before = snapshot(t.root)
    expect(() =>
      apply(t, plan, {
        afterWrite: i => {
          if (i === 3) throw new Error('killed')
        },
      })
    ).toThrow('killed')
    expect(status(t)).not.toBe('')
    t.git('checkout', '--', '.')
    t.git('clean', '-fdq')
    expect(snapshot(t.root)).toEqual(before)
  })
})

describe('a plugin that brings an app of its own (`apps/<id>/`)', () => {
  const APP = 'apps/orders'
  const appJson = `${JSON.stringify({ name: '@rocketflare/orders-app', private: true }, null, 2)}\n`
  const lines = (last: string) =>
    ['one', 'two', 'three', 'four', 'five', 'six', last]
      .map(n => `export const ${n} = '${n}'\n`)
      .join('')
  const withApp = (last: string) => ({
    [`scaffold/${APP}/package.json`]: appJson,
    [`scaffold/${APP}/.gitignore`]: 'android/\n',
    [`scaffold/${APP}/src/tabs.ts`]: lines(last),
  })
  let native: PluginRepo
  beforeAll(() => {
    native = pluginRepo()
    made.push(native.root)
    native.publish('1.0.0', release('1.0.0', withApp('seven')))
    native.publish('1.1.0', release('1.1.0', withApp('eight')))
  })
  const surfacePaths = (t: SealedTree) =>
    JSON.parse(read(t, '.rocketflare.json')).surfaces.find((x: { id: string }) => x.id === ID).paths

  it('installs it, merges an upgrade into the app’s edits, and removes it, naming what git ignores', () => {
    const t = app()
    expect(apply(t, planAdd(t, '1.0.0', {}, native)).exitCode).toBe(0)
    expect(JSON.parse(read(t, `${APP}/package.json`)).name).toBe('@my-app/orders-app')
    expect(surfacePaths(t)).toContain(`${APP}/**`)
    commit(t, 'add orders')

    t.write(`${APP}/src/tabs.ts`, read(t, `${APP}/src/tabs.ts`).replace("'one'", "'mine'"))
    commit(t, 'edit the app')
    const up = planUp(t, '1.1.0', native)
    expect(up.scaffold.merged.map((f: any) => f.path)).toEqual([`${APP}/src/tabs.ts`])
    expect(apply(t, up).exitCode).toBe(0)
    expect(read(t, `${APP}/src/tabs.ts`)).toContain("one = 'mine'")
    expect(read(t, `${APP}/src/tabs.ts`)).toContain('eight')
    commit(t, 'upgrade orders')

    t.write(`${APP}/android/release.keystore`, 'a key')
    expect(unchanged(t, () => planRemove(t)).refusals[0].code).toBe('app-files')
    const remove = planRemove(t, true)
    expect(remove.notes.join()).toContain(`${APP}/ keeps 1 file git ignores`)
    expect(apply(t, remove).exitCode).toBe(0)
    expect(() => read(t, `${APP}/package.json`)).toThrow()
    expect(read(t, `${APP}/android/release.keystore`)).toBe('a key')
  })

  it('refuses to install or upgrade into a folder the app already has', () => {
    const t = app()
    t.write(`${APP}/mine.ts`, 'export const mine = 1\n')
    commit(t, 'an app of our own')
    const add = unchanged(t, () => planAdd(t, '1.0.0', {}, native))
    expect(add.refusals[0].code).toBe('path-taken')
    expect(add.refusals[0].details).toEqual([`${APP}/mine.ts: the app has its own ${APP}/ folder`])

    const later = pluginRepo()
    made.push(later.root)
    later.publish('1.0.0', V100)
    later.publish('1.1.0', release('1.1.0', withApp('seven')))
    expect(apply(t, planAdd(t, '1.0.0', {}, later)).exitCode).toBe(0)
    commit(t, 'add orders')
    const up = unchanged(t, () => planUp(t, '1.1.0', later))
    expect(up.refusals[0].code).toBe('path-taken')
  })

  it('never removes a folder of the same name the plugin did not bring', () => {
    const t = app()
    t.write(`${APP}/mine.ts`, 'export const mine = 1\n')
    commit(t, 'an app of our own')
    expect(apply(t, planAdd(t)).exitCode).toBe(0)
    commit(t, 'add orders beside an app of our own')
    for (const force of [false, true]) {
      const plan = planRemove(t, force)
      expect(plan.status).not.toBe('refused')
      expect(plan.writes.filter((w: any) => w.path.startsWith(`${APP}/`))).toEqual([])
    }
  })

  it('keeps the kit’s own app folders out of reach', () => {
    for (const id of ['web', 'cli', 'evals']) expect(pluginIdProblem(id)).toContain(`apps/${id}`)
    expect(pluginIdProblem('mobile')).toBeNull()
  })
})

/** An app with 1.0.0 installed and committed. */
function installed(): SealedTree {
  const t = app()
  expect(apply(t, planAdd(t)).exitCode).toBe(0)
  commit(t, 'add orders')
  return t
}

describe('plugin upgrade (a package)', () => {
  it('the cycle: a changed scaffold file kept with a suggestion, a new one added, an edited file merged, then removed', () => {
    const t = installed()
    // The app edits its scaffold file, and one engine line directly.
    t.write(UI, `${read(t, UI)}export const mine = true\n`)
    t.write(
      `${PKG}/src/server.ts`,
      read(t, `${PKG}/src/server.ts`).replace('total = 1', 'total = 2')
    )
    expect(verifyTree(t.root).exitCode).toBe(0)
    commit(t, 'edit')

    const plan = unchanged(t, () => planUp(t, '1.0.1'))
    expect(plan.refusals).toEqual([])
    expect(plan.status).toBe('plan')
    expect(plan.from).toBe('1.0.0')
    expect(plan.to).toBe('1.0.1')
    // The app's edit is merged with the release's change.
    expect(plan.package.merged.map((m: any) => m.path)).toEqual([`${PKG}/src/server.ts`])
    // The app's line sits next to the release's changed lines: the merge conflicts, so the app's
    // file is kept and the release's change offered beside the plan, never with markers.
    expect(plan.scaffold.suggestions).toMatchObject([
      {
        path: UI,
        base: '1.0.0',
        why: 'both changed the same lines',
        diff: `suggestions/${UI}.diff`,
        conflict: `suggestions/${UI}.conflict`,
      },
    ])
    expect(plan.scaffold.merged).toEqual([])
    expect(plan.scaffold.added).toEqual([{ path: EXTRA }])
    expect(apply(t, plan).exitCode).toBe(0)
    // The release's line and the app's edit, both.
    expect(read(t, `${PKG}/src/server.ts`)).toBe(
      "export const ordersServer = { id: 'orders' }\nexport const total = 2\nexport const f1 = 1\nexport const f2 = 2\nexport const f3 = 3\nexport const f4 = 4\nexport const f5 = 5\nexport const f6 = 6\nexport const f7 = 7\nexport const f8 = 8\nexport const tax = 0.2\n"
    )
    expect(read(t, UI)).toBe(
      "// The My App orders pages.\nexport const ordersUi = { id: 'orders' }\nexport const mine = true\n"
    )
    expect(read(t, EXTRA)).toBe('export const extra = 1\n')
    // The app's edited UI was read against the base release rendered; nothing is recorded.
    expect(() => read(t, '.rocketflare.lock.json')).toThrow()
    // The edit is reported, not a failure.
    const verified = verifyTree(t.root)
    expect(verified.exitCode).toBe(0)
    expect(
      verified.packages?.find(x => x.id === 'plugin-orders')?.differences.map(d => d.path)
    ).toEqual([`${PKG}/src/server.ts`])
    const surface = JSON.parse(read(t, '.rocketflare.json')).surfaces[0]
    expect(surface.source.version).toBe('1.0.1')
    expect(surface.history).toHaveLength(1)
    commit(t, 'upgrade')

    // A 1.0.2 that rewrites the edited line: not refused. Both changed the line, so the file is
    // a conflict to resolve (planned, not applied).
    const broken = unchanged(t, () => planUp(t, '1.0.2'))
    expect(broken.status).toBe('plan')
    expect(broken.package.conflicts).toMatchObject([
      { path: `${PKG}/src/server.ts`, kind: 'conflict', base: '1.0.1' },
    ])
    expect(broken.held).toBeUndefined()

    // Remove: refused while the plugin's folder holds a file the app changed, unless acknowledged.
    // The edited engine file goes with its package (git keeps it).
    const refused = unchanged(t, () => planRemove(t))
    expect(refused.refusals[0].code).toBe('app-files')
    const plan2 = unchanged(t, () => planRemove(t, true))
    const shown = renderPackagePlan(plan2).join('\n')
    expect(shown).not.toContain('ownership')
    expect(plan2.scaffold.removed).toEqual([{ path: EXTRA }])
    // The changed file sits in the plugin's own folder: it goes too, acknowledged, git keeps it.
    expect(plan2.scaffold.forced).toEqual([{ path: UI }])
    expect(apply(t, plan2).exitCode).toBe(0)
    // What stays: the scaffold file the app changed. Everything else as before the add.
    expect(t.git('diff', 'HEAD', '--name-status').trim().split('\n').sort()).toEqual(
      [
        'D\tapps/web/src/plugins/orders/extra.ts',
        `D\t${UI}`,
        ...[...Object.keys(V101), 'release.json'].map(f => `D\t${PKG}/${f}`),
        ...[
          '.rocketflare.json',
          'apps/web/package.json',
          'apps/web/src/plugins/schema.ts',
          'apps/web/src/plugins/server.ts',
          'apps/web/src/plugins/ui.ts',
          'packages/shared/package.json',
          'packages/shared/src/plugins/index.ts',
        ].map(f => `M\t${f}`),
      ].sort()
    )
    const fresh = app()
    for (const f of [
      'apps/web/package.json',
      'apps/web/src/plugins/server.ts',
      'apps/web/src/plugins/ui.ts',
      'apps/web/src/plugins/schema.ts',
      'packages/shared/src/plugins/index.ts',
      'packages/shared/package.json',
    ])
      expect(read(t, f), f).toBe(read(fresh, f))
    const raw = JSON.parse(read(t, '.rocketflare.json'))
    expect(raw.surfaces).toEqual([])
  })

  it('a sealed upgrade replaces an untouched scaffold file; a deleted one stays deleted', () => {
    const t = installed()
    let plan = unchanged(t, () => planUp(t, '1.0.1'))
    expect(plan.scaffold.replaced).toEqual([{ path: UI }])
    t.git('rm', '-q', UI)
    commit(t, 'drop ui')
    plan = unchanged(t, () => planUp(t, '1.0.1'))
    expect(plan.scaffold.deletedByApp.map((f: any) => f.path)).toEqual([UI])
    expect(apply(t, plan).exitCode).toBe(0)
    expect(() => read(t, UI)).toThrow()
    expect(verifyTree(t.root).status).toBe('clean')
  })

  it('an installed package the app edited is not refused: the edit is merged, or a conflict', () => {
    const t = installed()
    t.write(`${PKG}/src/server.ts`, 'export const edited = 1\n')
    commit(t, 'edit')
    const plan = unchanged(t, () => planUp(t, '1.0.1'))
    expect(plan.refusals).toEqual([])
    expect(plan.package.conflicts.map((c: any) => [c.path, c.kind])).toEqual([
      [`${PKG}/src/server.ts`, 'conflict'],
    ])
    // Written with its markers, as git writes a conflicted file.
    expect(plan.writes.map((w: any) => w.path)).toContain(`${PKG}/src/server.ts`)
    const text = renderPackagePlan(plan).join('\n')
    expect(text).toContain('Conflicts (resolve before the gate)')
    expect(text).toContain('written with its conflict markers (merged from 1.0.0)')
    expect(apply(t, plan).exitCode).toBe(0)
    expect(read(t, `${PKG}/src/server.ts`)).toMatch(/^<<<<<<< this app\n/)
    // kit:verify fails until it is resolved: no state.json here, so every edited file is read.
    const verified = verifyTree(t.root)
    expect(verified.exitCode).toBe(1)
    expect(verified.conflictMarkers?.map(m => m.path)).toEqual([`${PKG}/src/server.ts`])
  })
})

/**
 * The scaffold the app changed, merged by the kit's rule (`mergeOrKeep`): base the installed
 * release's file rendered, the app's file, the target's rendered. A second repository whose scaffold
 * file is long enough for edits apart from each other.
 */
describe('plugin upgrade: the scaffold the app changed, merged three ways', () => {
  const lines = (n: number, edit: Record<number, string> = {}) =>
    `${Array.from({ length: n }, (_, k) => edit[k] ?? `export const line${k} = ${k}`).join('\n')}\n`
  let wide: PluginRepo
  beforeAll(() => {
    wide = pluginRepo()
    wide.publish('1.0.0', release('1.0.0', { [`scaffold/${UI}`]: lines(12) }))
    wide.publish(
      '1.1.0',
      release('1.1.0', { [`scaffold/${UI}`]: lines(12, { 10: 'export const line10 = 100' }) })
    )
    made.push(wide.root)
  })
  function installedWide(edit: Record<number, string>): SealedTree {
    const t = app()
    expect(apply(t, planAdd(t, '1.0.0', {}, wide)).exitCode).toBe(0)
    commit(t, 'add orders')
    t.write(UI, lines(12, edit))
    commit(t, 'edit the scaffold')
    return t
  }

  it('writes a clean merge and lists it, with the release’s diff', () => {
    const t = installedWide({ 1: 'export const line1 = 11' })
    const plan = unchanged(t, () => planUp(t, '1.1.0', wide))
    expect(plan.refusals).toEqual([])
    expect(plan.scaffold.merged).toEqual([
      { path: UI, base: '1.0.0', diff: `diffs/scaffold/${UI}.diff` },
    ])
    expect(plan.scaffold.suggestions).toEqual([])
    expect(plan.scaffold.replaced).toEqual([])
    expect(plan.diffs.map((d: any) => d.path)).toContain(`diffs/scaffold/${UI}.diff`)
    expect(renderPackagePlan(plan).join('\n')).toContain(
      'Scaffold you changed, merged with the release’s change'
    )
    expect(apply(t, plan).exitCode).toBe(0)
    // Both: the app's line and the release's.
    expect(read(t, UI)).toBe(
      lines(12, { 1: 'export const line1 = 11', 10: 'export const line10 = 100' })
    )
  })

  it('merges from the app’s own package copy when the installed release cannot be fetched', () => {
    const t = installedWide({ 1: 'export const line1 = 11' })
    const installed = installedPackage(t.root, ID)
    if ('error' in installed) throw new Error(installed.error)
    const plan = unchanged(t, () =>
      planPackageUpgrade({
        root: t.root,
        id: ID,
        installed,
        target: fetch(t, '1.1.0', wide),
        names,
        format: identityFormatter,
        kitManifest: JSON.parse(read(t, '.rocketflare.json')),
        today: TODAY,
        source: { repo: wide.root, commit: null },
      })
    )
    expect(plan.scaffold.merged.map((f: any) => f.path)).toEqual([UI])
  })

  it('keeps the app’s file and offers the change when both changed the same line', () => {
    const t = installedWide({ 10: 'export const line10 = 7' })
    const plan = unchanged(t, () => planUp(t, '1.1.0', wide))
    expect(plan.scaffold.merged).toEqual([])
    expect(plan.scaffold.suggestions).toEqual([
      {
        path: UI,
        base: '1.0.0',
        why: 'both changed the same lines',
        diff: `suggestions/${UI}.diff`,
        conflict: `suggestions/${UI}.conflict`,
      },
    ])
    const conflict = plan.diffs.find((d: any) => d.path === `suggestions/${UI}.conflict`)
    expect(Buffer.from(conflict.bytes).toString('utf8')).toContain('<<<<<<< this app')
    expect(plan.writes.some((w: any) => w.path === UI)).toBe(false)
    expect(apply(t, plan).exitCode).toBe(0)
    expect(read(t, UI)).toBe(lines(12, { 10: 'export const line10 = 7' }))
  })

  it('keeps the app’s file when a clean merge places a declaration twice (mergeBreaks)', () => {
    // The app adds a declaration near the top; the release adds the same one near the bottom.
    const twice = 'export const extraLine = 1'
    const t = installedWide({ 1: `export const line1 = 1\n${twice}` })
    wide.publish(
      '1.2.0',
      release('1.2.0', {
        [`scaffold/${UI}`]: lines(12, { 10: `export const line10 = 10\n${twice}` }),
      })
    )
    const plan = unchanged(t, () => planUp(t, '1.2.0', wide))
    expect(plan.scaffold.merged).toEqual([])
    expect(plan.scaffold.suggestions).toHaveLength(1)
    expect(plan.scaffold.suggestions[0].why).toContain('the same block placed twice')
    expect(plan.writes.some((w: any) => w.path === UI)).toBe(false)
  })
})

describe('plugin upgrade (a package) merges what the app edited', () => {
  const SERVER_FILE = `${PKG}/src/server.ts`
  const at = (version: string, edits: [string, string][]) => {
    let text = V100['src/server.ts'] as string
    for (const [from, to] of edits) text = text.replace(from, to)
    return release(version, { 'src/server.ts': text })
  }

  it("the app's edit in one place and the release's in another: both, after apply", () => {
    const t = installed()
    t.write(SERVER_FILE, read(t, SERVER_FILE).replace('f2 = 2', 'f2 = 20'))
    commit(t, 'edit f2')
    const plan = unchanged(t, () => planUp(t, '1.0.1'))
    expect(plan.refusals).toEqual([])
    expect(plan.package.merged).toEqual([{ path: SERVER_FILE, base: '1.0.0' }])
    expect(apply(t, plan).exitCode).toBe(0)
    const text = read(t, SERVER_FILE)
    expect(text).toContain('f2 = 20\n')
    expect(text).toContain('tax = 0.2\n')
    expect(plan.package.conflicts).toEqual([])
  })

  it('a conflict is resolved in the upgrade; the next one merges from the release taken', () => {
    const own = pluginRepo()
    made.push(own.root)
    own.publish('1.0.0', V100)
    own.publish(
      '1.0.1',
      at('1.0.1', [
        ['total = 1', 'total = 10'],
        ['f6 = 6', 'f6 = 60'],
      ])
    )
    own.publish(
      '1.0.2',
      at('1.0.2', [
        ['total = 1', 'total = 10'],
        ['f6 = 6', 'f6 = 60'],
        ['f8 = 8', 'f8 = 80'],
      ])
    )
    const t = app()
    const added = planPackageAdd({
      root: t.root,
      release: fetch(t, '1.0.0', own),
      names,
      format: identityFormatter,
      source: { repo: own.root, subdir: SUBDIR, version: '1.0.0', commit: null },
      today: TODAY,
    })
    expect(apply(t, added).exitCode).toBe(0)
    commit(t, 'add orders')
    t.write(SERVER_FILE, read(t, SERVER_FILE).replace('total = 1', 'total = 3'))
    commit(t, 'edit total')

    // 1.0.1: both change total. The file is written with its markers, f6 = 60 merged in.
    const first = unchanged(t, () => planUp(t, '1.0.1', own))
    expect(first.package.conflicts).toMatchObject([
      { path: SERVER_FILE, kind: 'conflict', base: '1.0.0' },
    ])
    // What parses the sources waits for the markers to go; the rest runs.
    const reads = { id: 'unit-doors', cmd: 'node', args: ['doors.mjs'], readsSources: true }
    const applied = apply(t, { ...first, commands: [...first.commands, reads] })
    expect(applied.exitCode).toBe(0)
    expect(applied.deferred).toContain('node doors.mjs')
    expect(applied.commands).not.toContain('node doors.mjs')
    expect(applied.commands).toContain('pnpm install --no-frozen-lockfile')
    const marked = read(t, SERVER_FILE)
    expect(marked).toContain('<<<<<<< this app\nexport const total = 3\n')
    expect(marked).toContain('export const total = 10\n>>>>>>> release 1.0.1\n')
    expect(marked).toContain('f6 = 60\n')
    // Resolved: the app keeps its total.
    t.write(
      SERVER_FILE,
      marked.replace(/<<<<<<< this app\n([^\n]*\n)=======\n[^\n]*\n>>>>>>> release 1\.0\.1\n/, '$1')
    )
    commit(t, 'upgrade to 1.0.1, total kept')

    // 1.0.2 merges from 1.0.1, the release taken: no conflict, and the app's total stays.
    const second = unchanged(t, () => planUp(t, '1.0.2', own))
    expect(second.package.conflicts).toEqual([])
    expect(second.package.merged).toEqual([{ path: SERVER_FILE, base: '1.0.1' }])
    const clean = apply(t, { ...second, commands: [...second.commands, reads] })
    expect(clean).toMatchObject({ exitCode: 0, deferred: [] })
    expect(clean.commands).toContain('node doors.mjs')
    const text = read(t, SERVER_FILE)
    for (const line of ['total = 3\n', 'f6 = 60\n', 'f8 = 80\n']) expect(text).toContain(line)
  })

  it('a run killed between two writes: git undoes it', () => {
    const t = installed()
    t.write(SERVER_FILE, read(t, SERVER_FILE).replace('f2 = 2', 'f2 = 20'))
    commit(t, 'edit f2')
    const plan = unchanged(t, () => planUp(t, '1.0.1'))
    const before = snapshot(t.root)
    expect(() =>
      apply(t, plan, {
        afterWrite: i => {
          if (i === 1) throw new Error('killed')
        },
      })
    ).toThrow('killed')
    t.git('checkout', '--', '.')
    t.git('clean', '-fd')
    expect(snapshot(t.root)).toEqual(before)
  })
})

describe('plugin remove (a package)', () => {
  it("refuses while the app changed or added a file in the plugin's folders, naming it", () => {
    const t = installed()
    t.write('apps/web/src/plugins/orders/mine.ts', 'export const mine = 1\n')
    commit(t, 'mine')
    const plan = unchanged(t, () => planRemove(t))
    expect(plan.refusals[0].code).toBe('app-files')
    expect(plan.refusals[0].details).toEqual(['apps/web/src/plugins/orders/mine.ts'])
  })

  it('a sealed plugin: everything it wrote, the barrels restored; tables named and left', () => {
    const t = installed()
    const fresh = app()
    const plan = unchanged(t, () => planRemove(t))
    expect(plan.status).toBe('plan')
    expect(renderPackagePlan(plan).join('\n')).toContain(
      'Tables left in the database: orders_items'
    )
    expect(apply(t, plan).exitCode).toBe(0)
    commit(t, 'remove')
    expect(t.git('diff', 'HEAD~2', 'HEAD').trim()).toBe('')
    expect(snapshot(t.root)).toEqual(snapshot(fresh.root))
  })
})

describe('plugin remove (a package converted in place, recorded in the sidecar)', () => {
  const SIDECAR = '.rocketflare.local.json'
  /**
   * What `plugin convert` leaves: the scaffold
   * in the app byte for byte as the package's `scaffold/` copy, and, for a `--local` tree plugin,
   * the surface in the sidecar rather than `.rocketflare.json`.
   */
  function converted(): SealedTree {
    const t = installed()
    t.write(UI, read(t, `${PKG}/scaffold/${UI}`))
    const raw = JSON.parse(read(t, '.rocketflare.json'))
    const surface = raw.surfaces.find((s: { id: string }) => s.id === ID)
    raw.surfaces = raw.surfaces.filter((s: { id: string }) => s.id !== ID)
    t.write('.rocketflare.json', `${JSON.stringify(raw, null, 2)}\n`)
    t.write('.gitignore', `${read(t, '.gitignore')}${SIDECAR}\n`)
    t.write(SIDECAR, `${JSON.stringify({ format: 1, surfaces: [surface] }, null, 2)}\n`)
    commit(t, 'converted')
    return t
  }
  const planConverted = (t: SealedTree, force = false) => {
    const sidecar = JSON.parse(read(t, SIDECAR))
    return planPackageRemove({
      root: t.root,
      id: ID,
      surface: sidecar.surfaces[0],
      format: identityFormatter,
      force,
      kitManifest: JSON.parse(read(t, '.rocketflare.json')),
      recordsFile: '.rocketflare.json',
      sidecar: SIDECAR,
    })
  }

  it('removes a scaffold equal to the package’s own copy without --force-app-owned', () => {
    const t = converted()
    const manifestBefore = read(t, '.rocketflare.json')
    const plan = unchanged(t, () => planConverted(t))
    expect(plan.refusals).toEqual([])
    expect(plan.scaffold.removed).toEqual([{ path: UI }])
    expect(plan.records.map((r: { path: string }) => r.path)).toEqual([SIDECAR])
    expect(apply(t, plan).exitCode).toBe(0)
    expect(JSON.parse(read(t, SIDECAR)).surfaces).toEqual([])
    expect(read(t, '.rocketflare.json')).toBe(manifestBefore)
    expect(() => read(t, UI)).toThrow()
  })

  it('still refuses a scaffold file the app changed', () => {
    const t = converted()
    t.write(UI, `${read(t, UI)}export const mine = true\n`)
    commit(t, 'mine')
    const plan = unchanged(t, () => planConverted(t))
    expect(plan.refusals[0].code).toBe('app-files')
    expect(plan.refusals[0].details).toEqual([UI])
  })
})

describe('an app-owned plugin package', () => {
  it('has nothing to fetch: add wires it, remove unwires it and keeps its code', () => {
    const t = app()
    for (const [rel, text] of Object.entries(release('0.1.0'))) {
      if (text !== null) t.write(`${PKG}/${rel}`, text)
    }
    commit(t, 'my own plugin')
    const files = Object.keys(release('0.1.0'))
    const plan = unchanged(t, () =>
      planPackageAdd({
        root: t.root,
        release: {
          id: ID,
          appOwned: true,
          dir: t.root,
          files,
          pluginJson: JSON.parse(read(t, `${PKG}/plugin.json`)),
          packageJson: JSON.parse(read(t, `${PKG}/package.json`)),
          problems: [],
        },
        names,
        format: identityFormatter,
        source: { repo: '.', subdir: PKG, version: '0.1.0', commit: null },
        today: TODAY,
      })
    )
    expect(plan.status).toBe('plan')
    expect(plan.writes.some((w: any) => w.section === 'package')).toBe(false)
    expect(plan.records.map((r: any) => r.path)).toEqual(['.rocketflare.json'])
    expect(apply(t, plan).exitCode).toBe(0)
    expect(JSON.parse(read(t, '.rocketflare.json')).surfaces[0].appOwned).toBe(true)
    expect(packageFindings(t.root, ID, { appOwned: true })).toEqual([])
    commit(t, 'wire')
    // Removing it deletes the app's own code: refused unless acknowledged; git keeps it.
    expect(unchanged(t, () => planRemove(t)).refusals[0].code).toBe('app-owned')
    const removal = planRemove(t, true)
    expect(removal.writes.some((w: any) => w.path === `${PKG}/src/server.ts`)).toBe(true)
    expect(apply(t, removal).exitCode).toBe(0)
    expect(() => read(t, `${PKG}/src/server.ts`)).toThrow()
    t.git('checkout', 'HEAD', '--', PKG)
    expect(read(t, `${PKG}/src/server.ts`)).toBe(V100['src/server.ts'])
  })
})

describe('plugin add of an installed app-owned package: the barrels re-wired (F58)', () => {
  const UI_BARREL = 'apps/web/src/plugins/ui.ts'
  const PACKAGE_LINE = "import { ordersUi } from '@rocketflare/plugin-orders/ui'"
  const ASSEMBLY_LINE = "import { ordersUi } from './orders/ui'"

  /** The app's own package as on disk: `plugin.json` with or without a UI assembly. */
  function ownRelease(t: SealedTree, files: string[]) {
    return {
      id: ID,
      appOwned: true,
      dir: t.root,
      files,
      pluginJson: JSON.parse(read(t, `${PKG}/plugin.json`)),
      packageJson: JSON.parse(read(t, `${PKG}/package.json`)),
      problems: [],
    }
  }
  function planOwn(t: SealedTree, files: string[], installedIds: string[] = []) {
    return planPackageAdd({
      root: t.root,
      release: ownRelease(t, files),
      names,
      format: identityFormatter,
      source: { repo: '.', subdir: PKG, version: '0.1.0', commit: null },
      today: TODAY,
      installedIds,
    })
  }

  /** Installed with its UI from the package's `./ui`, then given a scaffold assembly file. */
  function gainedAssembly() {
    const t = app()
    const pkg = JSON.parse(release('0.1.0')['package.json'] as string)
    pkg.exports['./ui'] = './src/ui.ts'
    const manifest = JSON.parse(release('0.1.0')['plugin.json'] as string)
    delete manifest.scaffold
    const files: Record<string, string> = {
      'package.json': `${JSON.stringify(pkg, null, 2)}\n`,
      'plugin.json': `${JSON.stringify(manifest, null, 2)}\n`,
      'src/server.ts': V100['src/server.ts'] as string,
      'src/schema.ts': V100['src/schema.ts'] as string,
      'src/contracts.ts': V100['src/contracts.ts'] as string,
      'src/ui.ts': "export const ordersUiEngine = { id: 'orders' }\n",
    }
    for (const [rel, text] of Object.entries(files)) t.write(`${PKG}/${rel}`, text)
    commit(t, 'my own plugin')
    expect(apply(t, planOwn(t, Object.keys(files))).exitCode).toBe(0)
    expect(read(t, UI_BARREL)).toContain(PACKAGE_LINE)
    commit(t, 'wire')
    // The package gains a scaffold assembly: the pages move into the app.
    manifest.scaffold = { assembly: { ui: UI } }
    const uiText =
      "import { ordersUiEngine } from '@rocketflare/plugin-orders/ui'\nexport const ordersUi = ordersUiEngine\n"
    t.write(`${PKG}/plugin.json`, `${JSON.stringify(manifest, null, 2)}\n`)
    t.write(`${PKG}/scaffold/${UI}`, uiText)
    t.write(UI, uiText)
    commit(t, 'gain an assembly')
    return { t, files: [...Object.keys(files), `scaffold/${UI}`] }
  }

  it('rewires a gained UI assembly, writing the barrel and nothing else', () => {
    const { t, files } = gainedAssembly()
    const plan = unchanged(t, () => planOwn(t, files, [ID]))
    expect(plan.status).toBe('plan')
    expect(plan.command).toBe('rewire')
    expect(plan.writes.map((w: any) => w.path)).toEqual([UI_BARREL])
    expect(plan.records).toEqual([])
    expect(plan.barrels).toEqual([
      {
        path: UI_BARREL,
        lines: [ASSEMBLY_LINE, 'UI_PLUGINS entry: ordersUi'],
        removed: [PACKAGE_LINE],
      },
    ])
    expect(renderPackagePlan(plan)[0]).toMatch(/^Rewire plugin orders/)
    expect(apply(t, plan).exitCode).toBe(0)
    const barrel = read(t, UI_BARREL)
    expect(barrel).toContain(ASSEMBLY_LINE)
    expect(barrel).not.toContain(PACKAGE_LINE)
    expect(barrel).toMatch(/UI_PLUGINS = \[ordersUi\]/)
    expect(status(t).split('\n').filter(Boolean)).toEqual([` M ${UI_BARREL}`])
  })

  it('is a no-op when the barrels are already right', () => {
    const { t, files } = gainedAssembly()
    expect(apply(t, planOwn(t, files, [ID])).exitCode).toBe(0)
    commit(t, 'rewired')
    const again = unchanged(t, () => planOwn(t, files, [ID]))
    expect(again.status).toBe('plan')
    expect(again.writes).toEqual([])
    expect(again.notes).toContain('orders is wired as its manifest says: nothing to write')
  })

  it('re-writes a barrel the writer would not have written, and says what it changed', () => {
    const { t, files } = gainedAssembly()
    expect(apply(t, planOwn(t, files, [ID])).exitCode).toBe(0)
    commit(t, 'rewired')
    const SCHEMA_BARREL = 'apps/web/src/plugins/schema.ts'
    const right = read(t, SCHEMA_BARREL)
    expect(right).toBe(
      "/** The schema barrel. */\nexport * from '@rocketflare/plugin-orders/schema'\n"
    )
    // A blank line after the header comment, which the writer never writes.
    t.write(SCHEMA_BARREL, right.replace('*/\n', '*/\n\n'))
    commit(t, 'a stray blank line')
    const plan = unchanged(t, () => planOwn(t, files, [ID]))
    expect(plan.status).toBe('plan')
    expect(plan.writes.map((w: any) => w.path)).toEqual([SCHEMA_BARREL])
    expect(plan.barrels).toEqual([{ path: SCHEMA_BARREL, lines: [], removed: [] }])
    expect(plan.notes).toContain(
      `${SCHEMA_BARREL}: re-written as the barrel writer writes it (1 blank line removed)`
    )
    expect(apply(t, plan).exitCode).toBe(0)
    expect(read(t, SCHEMA_BARREL)).toBe(right)
    commit(t, 'normalised')
    expect(unchanged(t, () => planOwn(t, files, [ID])).writes).toEqual([])
  })

  it('lays in a skill declared since, never over one the app has, and check names one that is missing', () => {
    const { t, files } = gainedAssembly()
    expect(apply(t, planOwn(t, files, [ID])).exitCode).toBe(0)
    const manifest = JSON.parse(read(t, `${PKG}/plugin.json`))
    manifest.skills = ['orders-help']
    t.write(`${PKG}/plugin.json`, `${JSON.stringify(manifest, null, 2)}\n`)
    const missing = () =>
      packageFindings(t.root, ID, { appOwned: true }).filter(f => f.key === `${ID}:package-skill`)
    expect(missing()).toHaveLength(1)
    t.write(`${PKG}/skills/orders-help/SKILL.md`, '---\nname: orders-help\n---\nHelp.\n')
    t.write(`${PKG}/skills/orders-help/more.md`, 'More.\n')
    commit(t, 'a skill')
    expect(missing()).toHaveLength(1)

    const at = '.claude/skills/orders-help'
    const all = [...files, 'skills/orders-help/SKILL.md', 'skills/orders-help/more.md']
    const plan = unchanged(t, () => planOwn(t, all, [ID]))
    expect(plan.writes.map((w: any) => w.path).sort()).toEqual(
      [`${at}/SKILL.md`, `${at}/more.md`, '.rocketflare.json'].sort()
    )
    expect(apply(t, plan).exitCode).toBe(0)
    expect(missing()).toEqual([])
    const surface = JSON.parse(read(t, '.rocketflare.json')).surfaces.find((s: any) => s.id === ID)
    expect(surface.paths).toContain(`${at}/**`)

    t.write(`${at}/SKILL.md`, 'the app’s words\n')
    commit(t, 'edited')
    expect(planOwn(t, all, [ID]).writes).toEqual([])
  })

  it('refuses when the assembly file is not in the app', () => {
    const { t, files } = gainedAssembly()
    rmSync(path.join(t.root, UI))
    commit(t, 'lost the assembly')
    const plan = unchanged(t, () => planOwn(t, files, [ID]))
    expect(plan.status).toBe('refused')
    expect(plan.refusals[0].code).toBe('assembly-missing')
    expect(plan.refusals[0].details).toEqual([UI])
  })

  it('leaves a published plugin alone: already installed is still a refusal', () => {
    const t = installed()
    const plan = unchanged(t, () => planAdd(t, '1.0.0', { installedIds: [ID] }))
    expect(plan.status).toBe('refused')
    expect(plan.command).toBe('add')
    expect(plan.refusals[0].code).toBe('installed')
  })
})

describe('plugin export and check (a package)', () => {
  it('export writes uses and the release manifest; --check (write false) changes nothing', () => {
    const t = installed()
    const dir = path.join(repo.root, SUBDIR)
    const before = snapshot(dir)
    const checked = exportPackage(dir, { uses: {}, write: false, lister: 'walk' })
    expect(checked.changed).toContain('plugin.json')
    expect(snapshot(dir)).toEqual(before)
    // Installed, a release.json of its package's own version is part of check.
    expect(packageFindings(t.root, ID)).toEqual([])
    const own = JSON.parse(read(t, `${PKG}/release.json`))
    own.plugin.version = '9.9.9'
    t.write(`${PKG}/release.json`, `${JSON.stringify(own, null, 2)}\n`)
    expect(packageFindings(t.root, ID).map(f => f.key)).toEqual([`${ID}:package-release`])
  })

  it('export lists no release note in release.json, so editing a note changes no digest', () => {
    const dir = path.join(repo.root, SUBDIR)
    const note = path.join(dir, 'docs/upgrades/1.0.2.md')
    const was = readFileSync(note)
    const first = exportPackage(dir, { uses: {}, write: false, lister: 'walk' }).release
    const files = Object.keys(first.packages['plugin-orders'].files)
    expect(files.length).toBeGreaterThan(0)
    expect(files.filter(f => f.startsWith('docs/'))).toEqual([])
    try {
      writeFileSync(note, 'edited\n')
      const second = exportPackage(dir, { uses: {}, write: false, lister: 'walk' }).release
      expect(second.packages['plugin-orders'].digest).toBe(first.packages['plugin-orders'].digest)
    } finally {
      writeFileSync(note, was)
    }
  })

  it('a version bump in the package is the version its surface records', () => {
    const t = installed()
    const files = [path.join(t.root, '.rocketflare.json'), path.join(t.root, 'missing.json')]
    const anchor = `${PKG}/plugin.json`
    expect(surfaceVersionEdits({ anchor, version: '1.0.0', files })).toEqual([])
    const edits = surfaceVersionEdits({ anchor, version: '2.0.0', files })
    expect(edits.map(e => e.file)).toEqual([files[0]])
    const entry = edits[0].raw.surfaces.find((s: { id: string }) => s.id === ID)
    expect(entry.source.version).toBe('2.0.0')
    expect(entry.source.repo).toBe(repo.root)
    expect(
      surfaceVersionEdits({ anchor: 'packages/plugin-other/plugin.json', version: '2.0.0', files })
    ).toEqual([])
  })

  it('names the export that settles a stale manifest or an undeclared use, with the real id', () => {
    const root = '/work/app'
    expect(exportCommand(root, '/work/app/packages/plugin-orders')).toBe(
      'pnpm plugin export packages/plugin-orders'
    )
    // A plugin repository's folder outside the checkout is named as it is.
    expect(exportCommand(root, '/work/orders/plugins/orders')).toBe(
      'pnpm plugin export /work/orders/plugins/orders'
    )
    const line = undeclaredUsesLine('orders', ['@rocketflare/kit-sdk/ai#toolCtx'])
    expect(line).toContain('`pnpm plugin export packages/plugin-orders`')
    expect(line).toContain('@rocketflare/kit-sdk/ai#toolCtx')
  })

  it("names the imports outside the kit's plugin entries, the app's shared package excused for its own plugin", () => {
    const uses = {
      '@/plugins/api': ['x'],
      '@rocketflare/kit-sdk/ai': ['toolCtx'],
      '@rocketflare/shared/helpers/dates': ['formatDay'],
      '@testkit/db': ['seed'],
    }
    expect(outsideKitEntries(uses)).toEqual([
      '@/plugins/api',
      '@rocketflare/shared/helpers/dates',
      '@testkit/db',
    ])
    // An app-owned package may depend on the app's own contracts package; never on its aliases.
    expect(outsideKitEntries(uses, { appOwned: true })).toEqual(['@/plugins/api', '@testkit/db'])
    expect(outsideKitEntries(undefined)).toEqual([])
  })

  it('tells a package source from a tree one', () => {
    const has = (files: string[]) => (rel: string) => files.includes(rel)
    expect(isPackageSource(has(['package.json', 'plugin.json']))).toBe(true)
    expect(isPackageSource(has(['package.json', 'plugin.json', 'rocketflare-plugin.json']))).toBe(
      false
    )
    expect(isPackageSource(has(['rocketflare-plugin.json']))).toBe(false)
  })
})

describe('a package’s Claude Code hooks and host files', () => {
  const SETTINGS = '.claude/settings.json'
  const KIT_HOOKS = `${JSON.stringify(
    { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node kit-stop.mjs' }] }] } },
    null,
    2
  )}\n`
  const hook = (timeout: number) => ({
    command: 'node "$CLAUDE_PROJECT_DIR/.claude/skills/orders/scripts/stale.mjs" --hook',
    timeout,
  })
  const withHooks = (version: string, extra: Record<string, unknown>, files = {}) =>
    release(version, {
      'plugin.json': `${JSON.stringify(
        {
          id: ID,
          label: 'Orders',
          version,
          scaffold: { assembly: { ui: UI } },
          skills: ['orders'],
          ...extra,
        },
        null,
        2
      )}\n`,
      'skills/orders/SKILL.md':
        '---\nname: orders\ndescription: Keep the orders docs in step. Use when they change.\n---\n\n# orders\n',
      'skills/orders/scripts/stale.mjs': 'process.exit(0)\n',
      'seed/docs/a.md': '# A\n',
      'seed/docs/b.md': '# B\n',
      'seed/data.ts': 'export const DATA = 1\n',
      ...files,
    })
  const HOST = [
    { path: 'docs/orders', from: 'seed/docs' },
    { path: 'apps/web/src/host/orders/data.ts', from: 'seed/data.ts' },
  ]
  let hooks: PluginRepo
  beforeAll(() => {
    hooks = pluginRepo()
    made.push(hooks.root)
    hooks.publish(
      '1.0.0',
      withHooks('1.0.0', { claudeHooks: { Stop: [hook(30)] }, hostFiles: HOST })
    )
    hooks.publish(
      '1.1.0',
      withHooks(
        '1.1.0',
        {
          claudeHooks: { Stop: [hook(60)] },
          hostFiles: [...HOST, { path: 'docs/orders/extra', from: 'seed/extra' }],
        },
        { 'seed/docs/a.md': '# A, rewritten\n', 'seed/extra/c.md': '# C\n' }
      )
    )
  })
  const fetchHooks = (t: SealedTree, version: string) => {
    const got = fetchPackageRelease({
      root: t.root,
      gitDir: hooks.root,
      ref: `orders-v${version}`,
      subdir: SUBDIR,
      id: ID,
    })
    if ('problems' in got) throw new Error(got.problems.join('\n'))
    return readPackageRelease(got, { id: ID, version })
  }

  it('add seeds where absent and merges the hook; upgrade seeds only a new entry and replaces the hook; remove takes the hook out and leaves the files', () => {
    const t = app()
    t.write(SETTINGS, KIT_HOOKS)
    t.write('docs/orders/b.md', '# B, the developer’s\n')
    commit(t, 'kit hook, a page of mine')

    const plan = unchanged(t, () =>
      planPackageAdd({
        root: t.root,
        release: fetchHooks(t, '1.0.0'),
        names,
        format: identityFormatter,
        source: { repo: hooks.root, subdir: SUBDIR, version: '1.0.0', commit: null },
        today: TODAY,
      })
    )
    expect(plan.refusals).toEqual([])
    expect(plan.hostFiles).toEqual([
      { path: 'apps/web/src/host/orders/data.ts', state: 'seeded' },
      { path: 'docs/orders/a.md', state: 'seeded' },
      { path: 'docs/orders/b.md', state: 'kept' },
    ])
    expect(plan.claudeHooks?.added).toEqual([{ event: 'Stop', ...hook(30) }])
    const text = renderPackagePlan(plan).join('\n')
    expect(text).toContain('Claude Code hooks (.claude/settings.json')
    expect(text).toContain('kept    docs/orders/b.md')
    expect(apply(t, plan).exitCode).toBe(0)
    expect(read(t, 'docs/orders/a.md')).toBe('# A\n')
    expect(read(t, 'docs/orders/b.md')).toBe('# B, the developer’s\n')
    expect(read(t, 'apps/web/src/host/orders/data.ts')).toBe('export const DATA = 1\n')
    expect(read(t, '.claude/skills/orders/scripts/stale.mjs')).toBe('process.exit(0)\n')
    const stops = JSON.parse(read(t, SETTINGS)).hooks.Stop
    expect(stops).toHaveLength(2)
    expect(stops[0].hooks[0].command).toBe('node kit-stop.mjs')
    expect(stops[1].hooks[0]).toMatchObject({ command: hook(30).command, timeout: 30 })
    const surface = JSON.parse(read(t, '.rocketflare.json')).surfaces[0]
    expect(surface.hostFiles).toEqual([
      'docs/orders',
      'docs/orders/**',
      'apps/web/src/host/orders/data.ts',
      'apps/web/src/host/orders/data.ts/**',
    ])
    expect(surface.paths.some((p: string) => p.startsWith('docs/orders'))).toBe(false)
    commit(t, 'add orders')

    // The developer rewrites a seeded page; the release rewrites its seed and adds an entry.
    t.write('docs/orders/a.md', '# A, mine now\n')
    commit(t, 'my page')
    const installed = installedPackage(t.root, ID)
    if ('error' in installed) throw new Error(installed.error)
    const up = unchanged(t, () =>
      planPackageUpgrade({
        root: t.root,
        id: ID,
        installed,
        target: fetchHooks(t, '1.1.0'),
        names,
        format: identityFormatter,
        verify: verifyTree(t.root),
        kitManifest: JSON.parse(read(t, '.rocketflare.json')),
        today: TODAY,
        source: { repo: hooks.root, commit: hooks.git('rev-parse', 'orders-v1.1.0').trim() },
      })
    )
    expect(up.refusals).toEqual([])
    expect(up.hostFiles).toEqual([{ path: 'docs/orders/extra/c.md', state: 'seeded' }])
    expect(up.claudeHooks?.removed).toEqual([{ event: 'Stop', ...hook(30) }])
    expect(up.claudeHooks?.added).toEqual([{ event: 'Stop', ...hook(60) }])
    expect(apply(t, up).exitCode).toBe(0)
    expect(read(t, 'docs/orders/a.md')).toBe('# A, mine now\n')
    expect(read(t, 'docs/orders/extra/c.md')).toBe('# C\n')
    expect(JSON.parse(read(t, SETTINGS)).hooks.Stop[1].hooks[0].timeout).toBe(60)
    commit(t, 'upgrade orders')

    const gone = unchanged(t, () => planRemove(t, true))
    expect(gone.refusals).toEqual([])
    expect(gone.hostFiles).toEqual([
      { path: 'docs/orders', state: 'left' },
      { path: 'apps/web/src/host/orders/data.ts', state: 'left' },
      { path: 'docs/orders/extra', state: 'left' },
    ])
    expect(apply(t, gone).exitCode).toBe(0)
    expect(read(t, SETTINGS)).toBe(KIT_HOOKS)
    expect(read(t, 'docs/orders/a.md')).toBe('# A, mine now\n')
    expect(read(t, 'apps/web/src/host/orders/data.ts')).toBe('export const DATA = 1\n')
  })

  it('refuses a hook whose script the package does not ship, and a host file seeded from its code', () => {
    const t = app()
    for (const [manifest, said] of [
      [
        {
          claudeHooks: {
            Stop: [
              { command: 'node "$CLAUDE_PROJECT_DIR/.claude/skills/orders/scripts/gone.mjs"' },
            ],
          },
        },
        'claudeHooks.Stop runs skills/orders/scripts/gone.mjs, which the package does not ship',
      ],
      [
        { hostFiles: [{ path: 'apps/web/src/host/orders/server.ts', from: 'src/server.ts' }] },
        'hostFiles from "src/server.ts" is the package\'s own code or manifest, not content it seeds',
      ],
      [
        { hostFiles: [{ path: 'docs/orders', from: 'seed/none' }] },
        'hostFiles from "seed/none" matches no file the package ships',
      ],
      [{ hostFiles: [{ path: 'apps/web/src/kit.ts', from: 'seed/data.ts' }] }, 'is outside'],
    ] as const) {
      const bad = pluginRepo()
      made.push(bad.root)
      bad.publish('1.0.0', withHooks('1.0.0', manifest))
      const got = fetchPackageRelease({
        root: t.root,
        gitDir: bad.root,
        ref: 'orders-v1.0.0',
        subdir: SUBDIR,
        id: ID,
      })
      if ('problems' in got) throw new Error(got.problems.join('\n'))
      const plan = unchanged(t, () =>
        planPackageAdd({
          root: t.root,
          release: readPackageRelease(got, { id: ID, version: '1.0.0' }),
          names,
          format: identityFormatter,
          source: { repo: bad.root, subdir: SUBDIR, version: '1.0.0', commit: null },
          today: TODAY,
        })
      )
      expect(plan.refusals[0]?.code).toBe('manifest')
      expect(plan.refusals[0]?.details.join('\n')).toContain(said)
    }
  })
})
