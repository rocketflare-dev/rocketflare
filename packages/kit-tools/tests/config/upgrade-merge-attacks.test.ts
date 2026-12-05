/**
 * Attacks on the merge upgrade (A6 review). Each test asserts what SHOULD happen; a failing test is
 * a finding. Local git only (`fixtures/upgrade-kit.ts`).
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  applyPackagePlan,
  fetchPackageRelease,
  heldReleaseEntry,
  installedPackage,
  planPackageAdd,
  planPackageUpgrade,
  readPackageRelease,
} from '../../src/plugins/package/plugin-package.mjs'
import { deriveNames } from '../../src/setup/internal/rename-lib.mjs'
import { applyPlan, planOwn } from '../../src/upgrade/own-lib.mjs'
import { identityFormatter } from '../../src/upgrade/upgrade-plan.mjs'
import { appTree, ID, PKG, pluginRepo, SUBDIR, V100, V101 } from './fixtures/plugin-repo'
import {
  type Copy,
  gitIn,
  type Kit,
  kitRepo,
  patchInCopy,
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

const lock = (copy: Copy) => JSON.parse(copy.read('.rocketflare.lock.json'))

describe('attack: an app edit dropped', () => {
  it('a package with a saved patch: a direct edit to another file of it survives the upgrade', () => {
    const { kit, copy } = scene()
    patchInCopy(copy, 'kit-alpha', 'src/alpha.ts', t => t.replace('alpha3 = 3', 'alpha3 = 30'))
    copy.commit('patch alpha3')
    // No sealing now: the app edits another file of the same package directly.
    copy.write(BETA, "export const beta = 'mine'\n")
    copy.commit('edit beta directly')
    // The release does not even touch beta.ts.
    kit.release('1.0.1', { [ALPHA]: kit.read(ALPHA).replace('alpha15 = 15', 'alpha15 = 150') })
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(copy.read(ALPHA)).toContain('alpha3 = 30\n')
    expect(copy.read(BETA)).toBe("export const beta = 'mine'\n")
  })

  it('a package with a saved patch: a held file is not overwritten while its record stays', () => {
    const { kit, copy } = scene()
    patchInCopy(copy, 'kit-alpha', 'src/alpha.ts', t => t.replace('alpha3 = 3', 'alpha3 = 30'))
    copy.write(BETA, "export const beta = 'held'\n")
    const l = lock(copy)
    l.held = { [BETA]: { base: '1.0.0', reason: 'kept on purpose' } }
    copy.write('.rocketflare.lock.json', `${JSON.stringify(l, null, 2)}\n`)
    copy.commit('patch + held beta')
    kit.release('1.0.1', { [BETA]: "export const beta = 'two'\n" })
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    const after = lock(copy).held?.[BETA]
    // Either the file is still the app's (held), or the record is gone: never both overwritten and held.
    if (after) expect(copy.read(BETA)).toBe("export const beta = 'held'\n")
    expect(copy.read(BETA)).not.toBe("export const beta = 'two'\n")
  })

  it('a held base the source cannot read: the missed change is still offered, the record kept', () => {
    const { kit, copy } = scene()
    copy.write(ALPHA, copy.read(ALPHA).replace('alpha5 = 5', 'alpha5 = 50'))
    copy.commit('edit alpha5')
    kit.release('1.0.1', {
      [ALPHA]: kit
        .read(ALPHA)
        .replace('alpha5 = 5', 'alpha5 = 500')
        .replace('alpha10 = 10', 'alpha10 = 100'),
    })
    expect(upgrade(copy, ['--to', '1.0.1', '--apply']).exitCode).toBe(0)
    expect(lock(copy).held?.[ALPHA]?.base).toBe('1.0.0')
    copy.commit('upgrade to 1.0.1 (alpha.ts held)')
    kit.release('1.0.2', { [ALPHA]: kit.read(ALPHA).replace('alpha18 = 18', 'alpha18 = 180') })
    // A mirror of the kit (`--repo`, "a local release, a mirror") that no longer has 1.0.0.
    const mirror = mkdtempSync(path.join(os.tmpdir(), 'rf-mirror-'))
    made.push({ cleanup: () => rmSync(mirror, { recursive: true, force: true }) })
    execFileSync('git', ['clone', '-q', '--mirror', kit.dir, mirror])
    gitIn(mirror, 'tag', '-d', '1.0.0')
    const r = upgrade(copy, ['--to', '1.0.2', '--apply', '--repo', mirror])
    expect(r.exitCode, r.out).toBe(0)
    const text = copy.read(ALPHA)
    // 1.0.1's alpha10 = 100 was never taken: it must not be silently dropped for good.
    const offered = text.includes('alpha10 = 100\n') || lock(copy).held?.[ALPHA]
    expect(offered, `alpha.ts now:\n${text}\nheld: ${JSON.stringify(lock(copy).held)}`).toBeTruthy()
    // Fixed: not merged at all, the record kept at 1.0.0, and an item that says why.
    expect(lock(copy).held?.[ALPHA]?.base).toBe('1.0.0')
    expect(r.plan.items[0]).toMatchObject({
      kind: 'held-base-missing',
      files: [ALPHA],
      base: '1.0.0',
    })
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
  it('a package with a saved patch: a direct edit to another file of it survives plugin upgrade', () => {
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
    const opened = planOwn(t.root, {
      piece: 'plugin-orders',
      mode: 'patch',
      reason: 'Tax rounding the app needs',
    })
    expect(opened.status, JSON.stringify(opened)).toBe('plan')
    applyPlan(t.root, opened)
    t.write(`${PKG}/src/server.ts`, read(`${PKG}/src/server.ts`).replace('total = 1', 'total = 2'))
    applyPlan(t.root, planOwn(t.root, { piece: 'plugin-orders', mode: 'patch', save: true }))
    commit('patch')
    // A direct edit (no sealing) to a file the patch does not cover, and the release does not change.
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
      heldBase: (v: string, rel: string) => heldReleaseEntry(fetch(v), ID, v, rel),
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
