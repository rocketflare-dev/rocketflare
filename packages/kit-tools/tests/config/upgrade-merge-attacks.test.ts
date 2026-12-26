// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/**
/**
 * Attacks on the merge upgrade (A6 review). Each test asserts what SHOULD happen; a failing test is
 * a finding. Local git only (`fixtures/upgrade-kit.ts`).
 */
import { readdirSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  applyPackagePlan,
  fetchPackageRelease,
  installedPackage,
  planPackageAdd,
  planPackageUpgrade,
  readPackageRelease,
} from '../../src/plugins/package/plugin-package.mjs'
import { deriveNames } from '../../src/setup/internal/rename-lib.mjs'
import { identityFormatter } from '../../src/upgrade/upgrade-plan.mjs'
import { appTree, ID, PKG, pluginRepo, SUBDIR, V100, V101 } from './fixtures/plugin-repo'
import {
  type Copy,
  editInCopy,
  type Kit,
  kitRepo,
  legacyLock,
  renamedCopy,
} from './fixtures/upgrade-kit'
import { upgrade } from './fixtures/upgrade-run'

const ALPHA = 'packages/kit-alpha/src/alpha.ts'
const BETA = 'packages/kit-alpha/src/beta.ts'

let made: { cleanup(): void }[] = []
afterEach(() => {
  for (const m of made) m.cleanup()
  made = []
})

function scene(): { kit: Kit; copy: Copy } {
  const kit = kitRepo()
  const copy = renamedCopy(kit)
  made.push(copy, kit)
  return { kit, copy }
}

describe('attack: an app edit dropped', () => {
  it('a package with two edited files: both edits survive the upgrade', () => {
    const { kit, copy } = scene()
    editInCopy(copy, 'kit-alpha', 'src/alpha.ts', t => t.replace('alpha3 = 3', 'alpha3 = 30'))
    copy.commit('edit alpha3')
    // Another file of the same package, edited directly too.
    copy.write(BETA, "export const beta = 'mine'\n")
    copy.commit('edit beta directly')
    // The release does not even touch beta.ts.
    kit.release('1.0.1', { [ALPHA]: kit.read(ALPHA).replace('alpha15 = 15', 'alpha15 = 150') })
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(copy.read(ALPHA)).toContain('alpha3 = 30\n')
    expect(copy.read(BETA)).toBe("export const beta = 'mine'\n")
  })

  it('a file a retired lock held, beside an edited one: never overwritten, a conflict instead', () => {
    const { kit, copy } = scene()
    editInCopy(copy, 'kit-alpha', 'src/alpha.ts', t => t.replace('alpha3 = 3', 'alpha3 = 30'))
    copy.write(BETA, "export const beta = 'held'\n")
    legacyLock(copy, { held: { [BETA]: '1.0.0' } })
    copy.commit('edit + held beta')
    kit.release('1.0.1', { [BETA]: "export const beta = 'two'\n" })
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(copy.read(BETA)).not.toBe("export const beta = 'two'\n")
    expect(copy.read(BETA)).toContain("export const beta = 'held'\n")
    expect(r.plan.packages.conflicts).toMatchObject([{ path: BETA, kind: 'conflict' }])
    expect(copy.exists('.rocketflare.lock.json')).toBe(false)
  })

  it.skipIf(process.platform !== 'darwin')(
    'holds: a file renamed by case across two releases is refused, nothing deleted',
    () => {
      const { kit, copy } = scene()
      const content = kit.read(BETA)
      kit.release('1.0.1', { [BETA]: null })
      kit.release('1.0.2', { 'packages/kit-alpha/src/Beta.ts': content })
      const r = upgrade(copy, ['--to', '1.0.2', '--apply'])
      expect(r.exitCode).toBe(1)
      expect(r.out).toContain('renames files by case only')
      expect(readdirSync(path.join(copy.root, 'packages/kit-alpha/src'))).toContain('beta.ts')
    }
  )
})

describe('attack: the A1b steps', () => {
  it('the format step fails: the resume line does not format the whole tree unrecorded', () => {
    const { kit, copy } = scene()
    kit.release('1.0.1', {
      'apps/web/src/home.ts': "export const title = 'Rocketflare'\nexport const home = '/x'\n",
    })
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'], {
      formatWritten: () => ({ status: 1, error: 'biome crashed' }),
    })
    // The resume line is one command that formats exactly the written files and re-hashes them
    // (`bin/upgrade.mjs --format-written <files…>`): `biome check --write` with no files would
    // format every file of the app, and no relock would follow.
    const resume = r.out.split('\n').find(l => /^\s+node \S+ --format-written/.test(l)) ?? ''
    expect(resume, r.out).toMatch(/--format-written apps\/web\/src\/home\.ts( && |$)/)
    const item = r.plan.items.find((i: { kind: string }) => i.kind === 'format-failed')
    expect(item, r.out).toMatchObject({ files: ['apps/web/src/home.ts'], error: 'biome crashed' })
  })

  it("drizzle-kit 0.31's real answer to a rename question (exit 0, no TTY) becomes an item", () => {
    const { kit, copy } = scene()
    kit.release('1.0.1', {
      'apps/web/src/home.ts': "export const title = 'Rocketflare'\nexport const home = '/x'\n",
    })
    // Captured from `pnpm --filter ./apps/web exec drizzle-kit generate` with stdin ignored, CI=1,
    // after renaming a column: status 0, no migration written.
    const output = [
      "No config path provided, using default 'drizzle.config.ts'",
      "Reading config file '/x/apps/web/drizzle.config.ts'",
      'Error: Interactive prompts require a TTY terminal (process.stdin.isTTY or process.stdout.isTTY is false). This can happen when running in CI, piped input, or non-interactive shells.',
      '    at render10 (/x/node_modules/drizzle-kit/bin.cjs:1450:31)',
      '    at promptColumnsConflicts (/x/node_modules/drizzle-kit/bin.cjs:32711:65)',
      '',
    ].join('\n')
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'], {
      respond: line => (line.includes('drizzle-kit') ? { status: 0, output } : undefined),
    })
    const kinds = (r.plan.items ?? []).map((i: { kind: string }) => i.kind)
    expect(kinds, r.out).toContain('migration-prompt')
  })
})

describe('attack: a plugin package', () => {
  it('a package with two edited files: both edits survive plugin upgrade', () => {
    const repo = pluginRepo()
    repo.publish('1.0.0', V100)
    repo.publish('1.0.1', V101)
    const t = appTree()
    made.push({ cleanup: () => rmSync(repo.root, { recursive: true, force: true }) })
    made.push({ cleanup: () => rmSync(t.root, { recursive: true, force: true }) })
    const names = deriveNames('my-app')
    const read = (rel: string) => readFileSync(path.join(t.root, rel), 'utf8')
    const commit = (m: string) => {
      t.git('add', '-A')
      t.git('commit', '-q', '-m', m)
    }
    const fetch = (version: string) => {
      const got = fetchPackageRelease({
        root: t.root,
        gitDir: repo.root,
        ref: `orders-v${version}`,
        subdir: SUBDIR,
        id: ID,
      })
      if ('problems' in got) return { id: ID, problems: got.problems }
      return readPackageRelease(got, { id: ID, version })
    }
    const run = () => ({ status: 0 })
    const add = planPackageAdd({
      root: t.root,
      release: fetch('1.0.0'),
      names,
      format: identityFormatter,
      source: { repo: repo.root, subdir: SUBDIR, version: '1.0.0', commit: null },
      today: '2026-12-04',
    })
    expect(add.status, JSON.stringify(add.refusals)).toBe('plan')
    expect(applyPackagePlan({ root: t.root, plan: add, run }).exitCode).toBe(0)
    commit('add orders')
    t.write(`${PKG}/src/server.ts`, read(`${PKG}/src/server.ts`).replace('total = 1', 'total = 2'))
    commit('edit server')
    // A second edited file, which the release does not change.
    t.write(`${PKG}/src/schema.ts`, 'export const ordersItems = { mine: true }\n')
    commit('edit schema directly')
    const installed = installedPackage(t.root, ID)
    if ('error' in installed) throw new Error(installed.error)
    const plan = planPackageUpgrade({
      root: t.root,
      id: ID,
      installed,
      target: fetch('1.0.1'),
      base: fetch('1.0.0'),
      names,
      format: identityFormatter,
      kitManifest: JSON.parse(read('.rocketflare.json')),
      today: '2026-12-04',
      source: { repo: repo.root, commit: repo.git('rev-parse', 'orders-v1.0.1').trim() },
    })
    expect(plan.status, JSON.stringify(plan.refusals)).toBe('plan')
    expect(applyPackagePlan({ root: t.root, plan, run }).exitCode).toBe(0)
    expect(read(`${PKG}/src/server.ts`)).toContain('total = 2')
    expect(read(`${PKG}/src/schema.ts`)).toBe('export const ordersItems = { mine: true }\n')
  })
})
