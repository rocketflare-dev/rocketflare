/**
 * The hand-over and the formatter. Only the target release's upgrader plans and writes: the first
 * one runs it from `.upgrade/<version>/tree/` with `KIT_UPGRADE_ROOT`, or from a patched copy when
 * the app patched kit-tools (as released when that patch does not apply), and a handed-over run
 * refuses a release that is not its own. The upgrader must run with no `node_modules` (its imports are `node:` and relative only). And a
 * scaffold file the app's formatter reflowed at birth is still recognised as the kit's: a short and
 * a long app name, through Biome itself.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { ensureMirror } from '../../src/repository/git-lib.mjs'
import { bornLock, formatLock, LOCK_FILE } from '../../src/upgrade/release-manifest.mjs'
import { biomeFormatter } from '../../src/upgrade/upgrade-plan.mjs'
import { runUpgrade } from '../../src/upgrade/upgrade-run.mjs'
import {
  type Copy,
  cloneCopy,
  type Kit,
  kitRepo,
  patchInCopy,
  renamedCopy,
} from './fixtures/upgrade-kit'
import { upgrade } from './fixtures/upgrade-run'

const TOOLS = path.resolve(import.meta.dirname, '../..')
const REPO_ROOT = path.resolve(TOOLS, '../..')
const BIOME = path.join(REPO_ROOT, 'node_modules/.bin/biome')

let made: { cleanup(): void }[] = []
afterEach(() => {
  for (const m of made) m.cleanup()
  made = []
})

/** A stand-in upgrader for a release: it records how it was run and exits 0. */
const STUB = `import { writeFileSync } from 'node:fs'
// the stub upgrader
writeFileSync(process.env.KIT_UPGRADE_ROOT + '/.upgrade/handed.json', JSON.stringify({
  root: process.env.KIT_UPGRADE_ROOT, argv: process.argv.slice(2), cwd: process.cwd(), from: import.meta.url,
}))
`

function handOver(copy: Copy, argv: string[]) {
  const lines: string[] = []
  const r = runUpgrade({
    root: copy.root,
    argv,
    self: { version: '1.0.0', toolsDir: '' },
    log: l => lines.push(l),
    warn: l => lines.push(l),
  })
  const file = path.join(copy.root, '.upgrade/handed.json')
  return {
    ...r,
    out: lines.join('\n'),
    handed: existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null,
  }
}

describe('the hand-over', () => {
  // 1.0.0 ships the stub; 1.0.1 adds a line to it; 1.0.2 rewrites the line the patch changes.
  let kit: Kit
  let plain: Copy
  let patched: Copy
  beforeAll(() => {
    kit = kitRepo({ 'packages/kit-tools/bin/upgrade.mjs': STUB })
    plain = renamedCopy(kit)
    patched = renamedCopy(kit)
    patchInCopy(patched, 'kit-tools', 'bin/upgrade.mjs', t =>
      t.replace('// the stub upgrader', '// the stub upgrader, patched')
    )
    patched.commit('patch kit-tools')
    kit.release('1.0.1', { 'packages/kit-tools/bin/upgrade.mjs': `${STUB}// 1.0.1\n` })
    kit.release('1.0.2', {
      'packages/kit-tools/bin/upgrade.mjs': STUB.replace('// the stub upgrader', '// rewritten'),
    })
  })
  afterAll(() => {
    plain?.cleanup()
    patched?.cleanup()
    kit?.cleanup()
  })
  const fresh = (from: Copy) => {
    const copy = cloneCopy(from)
    made.push(copy)
    return copy
  }

  it("runs the target's upgrader from the mirror with KIT_UPGRADE_ROOT and --no-fetch", () => {
    const copy = fresh(plain)
    const r = handOver(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.handed).toMatchObject({
      root: copy.root,
      argv: ['--to', '1.0.1', '--apply', '--no-fetch'],
    })
    expect(r.handed.from).toContain('/.upgrade/1.0.1/tree/packages/kit-tools/bin/upgrade.mjs')
    expect(copy.git('status', '--porcelain')).toBe('')
  })

  it("with kit-tools patched, runs a patched copy of the target's kit-tools", () => {
    const copy = fresh(patched)
    const r = handOver(copy, ['--to', '1.0.1'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.handed.from).toContain('/.upgrade/1.0.1/handover/packages/kit-tools/bin/upgrade.mjs')
    const ran = readFileSync(new URL(r.handed.from), 'utf8')
    expect(ran).toContain('// the stub upgrader, patched')
    expect(ran).toContain('// 1.0.1')
  })

  it("when kit-tools' patch does not apply to the target's, the release's upgrader runs as released", () => {
    const copy = fresh(patched)
    const r = handOver(copy, ['--to', '1.0.2'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.out).toContain('the app’s patch to kit-tools does not apply')
    expect(r.handed.from).toContain('/.upgrade/1.0.2/tree/packages/kit-tools/bin/upgrade.mjs')
  })

  it('a handed-over run refuses a release that is not its own', () => {
    const copy = fresh(plain)
    const lines: string[] = []
    const r = runUpgrade({
      root: copy.root,
      argv: ['--to', '1.0.1'],
      self: { version: '1.0.2', toolsDir: '' },
      handedOver: true,
      log: l => lines.push(l),
      warn: l => lines.push(l),
    })
    expect(r.exitCode).toBe(1)
    expect(lines.join('\n')).toContain(
      "this upgrader is release 1.0.2's, and was handed release 1.0.1"
    )
  })

  it("reuses its mirror when git's insteadOf rewrites kit.repo (an SSH rule for GitHub)", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'rf-insteadof-'))
    made.push({ cleanup: () => rmSync(dir, { recursive: true, force: true }) })
    const url = 'https://github.example/kit/rocketflare.git'
    writeFileSync(path.join(dir, 'gitconfig'), `[url "${kit.dir}"]\n\tinsteadOf = ${url}\n`)
    const saved = process.env.GIT_CONFIG_GLOBAL
    process.env.GIT_CONFIG_GLOBAL = path.join(dir, 'gitconfig')
    try {
      const mirror = path.join(dir, 'kit.git')
      ensureMirror(url, mirror, { quiet: true })
      // The second run reads the URL as recorded, not as rewritten: the same repository.
      expect(() => ensureMirror(url, mirror, { quiet: true })).not.toThrow()
      expect(() => ensureMirror('https://elsewhere.example/kit.git', mirror)).toThrow(
        `points at ${url}`
      )
    } finally {
      if (saved === undefined) delete process.env.GIT_CONFIG_GLOBAL
      else process.env.GIT_CONFIG_GLOBAL = saved
    }
  })

  it('the upgrader runs with no node_modules: its imports are node: and relative only', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'rf-tools-'))
    made.push({ cleanup: () => rmSync(dir, { recursive: true, force: true }) })
    for (const sub of ['bin', 'src', 'release.json']) {
      cpSync(path.join(TOOLS, sub), path.join(dir, 'packages/kit-tools', sub), { recursive: true })
    }
    const bin = path.join(dir, 'packages/kit-tools/bin/upgrade.mjs')
    const help = spawnSync(process.execPath, [bin, '--help'], { cwd: dir, encoding: 'utf8' })
    expect(help.stderr).toBe('')
    expect(help.status).toBe(0)
    expect(help.stdout).toContain('usage: pnpm kit:upgrade')
    // Not a git checkout, no manifest: it refuses in words, not with a module error.
    const run = spawnSync(process.execPath, [bin], { cwd: dir, encoding: 'utf8' })
    expect(run.status).toBe(1)
    expect(run.stderr).toContain('kit:upgrade: refused: .rocketflare.json is missing')
  })
})

describe('the formatter: a scaffold file Biome reflowed at birth', () => {
  const long = (word: string) =>
    `export const describe = (who: string) => \`${word} welcomes \${who} to ${word} today and every day\`\n`
  let kit: Kit
  const copies: Record<'short' | 'wide', Copy> = {} as never

  /** Copies formatted by Biome before their lock was written, as the rename does. */
  beforeAll(() => {
    kit = kitRepo({
      'biome.json': `${JSON.stringify({ files: { includes: ['**/*.ts', '**/*.json'] }, formatter: { lineWidth: 100, indentStyle: 'space' }, javascript: { formatter: { quoteStyle: 'single', semicolons: 'asNeeded', arrowParentheses: 'asNeeded' } }, linter: { enabled: false }, assist: { enabled: false } }, null, 2)}\n`,
      'apps/web/src/names.ts': `${long('Rocketflare')}export const first = 1\n`,
    })
    const apps = {
      short: { slug: 'ab', display: 'Ab' },
      wide: { slug: 'acme-enterprise-desk', display: 'Acme Enterprise Service Desk Platform' },
    }
    for (const [key, app] of Object.entries(apps) as ['short' | 'wide', typeof apps.short][]) {
      const copy = renamedCopy(kit, '1.0.0', app)
      execFileSync(BIOME, ['check', '--write', '--vcs-enabled=false', '.'], {
        cwd: copy.root,
        stdio: 'ignore',
      })
      copy.write(LOCK_FILE, formatLock(bornLock(copy.root)))
      copy.commit('formatted')
      copies[key] = copy
    }
    kit.release('1.0.1', {
      'apps/web/src/names.ts': `${long('Rocketflare')}export const first = 2\n`,
    })
  })
  afterAll(() => {
    for (const copy of Object.values(copies)) copy.cleanup()
    kit?.cleanup()
  })

  it('at birth: the long name was wrapped, the short one was not', () => {
    expect(copies.wide.read('apps/web/src/names.ts').split('\n')[0]?.length).toBeLessThan(100)
    expect(copies.short.read('apps/web/src/names.ts').split('\n').length).toBe(3)
    // Without the formatter the wrapped file is not the release's bytes: it would be left alone.
    const r = upgrade(copies.wide, ['--to', '1.0.1'])
    expect(r.plan.scaffold.ownSinceBirth.map((x: any) => x.path)).toEqual(['apps/web/src/names.ts'])
  })

  for (const key of ['short', 'wide'] as const) {
    it(`the ${key} name: recognised as the kit's, replaced, formatted as Biome would`, () => {
      const copy = copies[key]
      const r = upgrade(copy, ['--to', '1.0.1', '--apply', '--no-gate'], {
        format: biomeFormatter(copy.root, path.join(copy.root, '.upgrade/1.0.1/stage'), {
          bin: BIOME,
        }),
      })
      expect(r.exitCode, r.out).toBe(0)
      expect(r.plan.scaffold.replaced.map((x: any) => x.path)).toEqual(['apps/web/src/names.ts'])
      expect(r.plan.scaffold.ownSinceBirth).toEqual([])
      const written = copy.read('apps/web/src/names.ts')
      expect(written).toContain('export const first = 2')
      execFileSync(BIOME, ['check', '--write', '--vcs-enabled=false', 'apps/web/src/names.ts'], {
        cwd: copy.root,
        stdio: 'ignore',
      })
      expect(copy.read('apps/web/src/names.ts')).toBe(written)
    })
  }
})

describe('the hand-over contract: flags the installed upgrader does not know', () => {
  // 1.0.0's upgrader is the one installed; 1.0.1's is a stub that records what it was given.
  let kit: Kit
  let copy: Copy
  beforeAll(() => {
    kit = kitRepo()
    copy = renamedCopy(kit)
    kit.release('1.0.1', { 'packages/kit-tools/bin/upgrade.mjs': STUB })
  })
  afterAll(() => {
    copy?.cleanup()
    kit?.cleanup()
  })

  it('a flag only a later release knows is handed over to it, in order, not refused', () => {
    const c = cloneCopy(copy)
    made.push(c)
    const r = handOver(c, ['--to', '1.0.1', '--from-the-future', 'x'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.handed.argv).toEqual(['--to', '1.0.1', '--from-the-future', 'x', '--no-fetch'])
  })

  it('a flag neither knows is refused by the release’s upgrader with the usual message', () => {
    const c = cloneCopy(copy)
    made.push(c)
    const lines: string[] = []
    const r = runUpgrade({
      root: c.root,
      argv: ['--to', '1.0.1', '--from-the-future', '--no-fetch'],
      self: { version: '1.0.1', toolsDir: '' },
      handedOver: true,
      log: l => lines.push(l),
      warn: l => lines.push(l),
    })
    expect(r.exitCode).toBe(2)
    expect(lines.join('\n')).toContain("kit:upgrade: unknown argument '--from-the-future'")
  })
})
