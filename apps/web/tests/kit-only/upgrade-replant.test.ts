/**
 * The replant release (`REPLANT_RELEASE`) is never ported: `kit:upgrade` refuses to carry a copy
 * below it across it — with no `--force` — and names the replant and the newest release the copy
 * can port; within the new line it upgrades as before.
 *
 * The refusal has to work in a copy whose OWN upgrader predates it, because a released upgrader
 * cannot be changed: such an upgrader hands the run to the TARGET release's script (`handOver`),
 * so the refusal is that script's. The copy here runs an upgrader with the check taken out, and
 * the kit's 1.0.0 carries the real one.
 *
 * Real git over local repositories only.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { REPLANT_RELEASE } from '../../../../scripts/lib/upgrade-lib.mjs'

const REPO = path.resolve(__dirname, '../../../..')
const MANIFEST =
  readdirSync(REPO).find(f => /^\.[a-z0-9-]+\.json$/.test(f) && !f.includes('local')) ?? ''
const SCRIPT = 'scripts/upgrade.mjs'

function git(cwd: string, args: string[]) {
  return execFileSync(
    'git',
    [
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@t',
      '-c',
      'commit.gpgsign=false',
      '-c',
      'tag.gpgsign=false',
      ...args,
    ],
    { cwd, encoding: 'utf8' }
  ).trim()
}

function writeAt(root: string, rel: string, text: string) {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  writeFileSync(path.join(root, rel), text)
}

const note = (version: string, previous: string, replant = false) => `---
version: ${version}
previous: ${previous}
date: 2026-01-01
breaking: ${replant}
migrations: []
areas: [api]
touches_surfaces: []
requires_surfaces: []
manual: false${replant ? '\nreplant: true' : ''}
---

## What changed

Release ${version}.

## How to apply

1. Nothing.

## Conflicts to expect

None.

## Verify

1. Nothing.
`

let tmp = ''
let kit = ''
let kitManifest: Record<string, any> = {}

const manifestAt = (version: string, app: Record<string, string> | null = null, commit = '') =>
  `${JSON.stringify(
    {
      ...kitManifest,
      kit: { ...kitManifest.kit, repo: kit, version, commit: commit || null },
      app,
      history: [],
    },
    null,
    2
  )}\n`

function release(version: string, previous: string, extra: Record<string, string> = {}) {
  writeAt(kit, MANIFEST, manifestAt(version))
  writeAt(kit, `docs/upgrades/${version}.md`, note(version, previous, version === REPLANT_RELEASE))
  writeAt(kit, 'apps/web/src/api/release.ts', `export const release = '${version}'\n`)
  for (const [rel, text] of Object.entries(extra)) writeAt(kit, rel, text)
  git(kit, ['add', '-A'])
  git(kit, ['commit', '-q', '-m', version])
  git(kit, ['tag', version])
}

/** The upgrader and its lib as released at 1.0.0: today's, so it differs from the copy's. */
function upgraderFiles() {
  const files: Record<string, string> = {
    [SCRIPT]: readFileSync(path.join(REPO, SCRIPT), 'utf8').replace(
      /^const HERE = /m,
      '// the target release\nconst HERE = '
    ),
  }
  for (const f of readdirSync(path.join(REPO, 'scripts/lib'))) {
    files[`scripts/lib/${f}`] = readFileSync(path.join(REPO, 'scripts/lib', f), 'utf8')
  }
  return files
}

/** A copy on `version`, whose own upgrader is today's — or, `older`, one that knows no replant. */
function makeApp(name: string, version: string, { older = false } = {}) {
  const app = path.join(tmp, name)
  mkdirSync(app)
  cpSync(path.join(REPO, 'scripts/lib'), path.join(app, 'scripts/lib'), { recursive: true })
  const script = readFileSync(path.join(REPO, SCRIPT), 'utf8')
  // An upgrader from before the replant release: it neither caps its target nor refuses.
  const withoutCheck = script.replaceAll('crossesReplant(', '(() => false)(')
  if (older && withoutCheck === script) throw new Error('the refusal moved: update this test')
  writeAt(app, SCRIPT, older ? withoutCheck : script)
  symlinkSync(path.join(REPO, 'node_modules'), path.join(app, 'node_modules'))
  cpSync(path.join(REPO, 'biome.json'), path.join(app, 'biome.json'))
  writeAt(
    app,
    MANIFEST,
    manifestAt(
      version,
      { slug: 'acme', display: 'Acme', domain: 'acme.example.com' },
      git(kit, ['rev-parse', version])
    )
  )
  writeAt(app, 'apps/web/src/api/release.ts', `export const release = '${version}'\n`)
  writeAt(app, '.gitignore', '.upgrade/\nnode_modules\n')
  git(app, ['init', '-q', '-b', 'main'])
  git(app, ['add', '-A'])
  git(app, ['commit', '-q', '-m', 'Start'])
  return app
}

const run = (app: string, args: string[]) =>
  spawnSync(process.execPath, [SCRIPT, ...args], { cwd: app, encoding: 'utf8' })

beforeAll(() => {
  if (!MANIFEST) throw new Error('no provenance manifest at the repo root')
  tmp = mkdtempSync(path.join(tmpdir(), 'upgrade-replant-'))
  kitManifest = JSON.parse(readFileSync(path.join(REPO, MANIFEST), 'utf8'))
  kit = path.join(tmp, 'kit')
  mkdirSync(kit)
  git(kit, ['init', '-q', '-b', 'main'])
  // Above the 0.44 stop (`upgradeStops`), as every copy that can reach the replant release is.
  release('0.51.0', 'null')
  release('0.52.0', '0.51.0')
  release(REPLANT_RELEASE, '0.52.0', upgraderFiles())
  release('1.1.0', REPLANT_RELEASE)
  // A branch past the replant release, named rather than tagged.
  git(kit, ['checkout', '-q', '-b', 'trunk'])
  writeAt(kit, 'apps/web/src/api/release.ts', "export const release = 'trunk'\n")
  git(kit, ['commit', '-q', '-am', 'trunk'])
  git(kit, ['checkout', '-q', 'main'])
})

afterAll(() => {
  if (tmp) rmSync(tmp, { recursive: true, force: true })
})

describe('a copy below the replant release', () => {
  it("is refused by the target's upgrader, even when its own has no such check", () => {
    const app = makeApp('older', '0.51.0', { older: true })
    const r = run(app, [])
    expect(r.status).toBe(1)
    expect(r.stdout).toContain("1.1.0's, not this copy's")
    expect(r.stderr).toContain('1.1.0 is reached by replanting, not by `kit:upgrade`')
    expect(r.stderr).toContain('/rf-replant')
    expect(r.stderr).toContain('`pnpm kit:upgrade --to 0.52.0 --apply`')
    expect(readdirSync(path.join(app, '.upgrade'))).not.toContain('work')
  })

  it('is refused straight to the replant release, with --force too, and to a branch past it', () => {
    const app = makeApp('forced', '0.51.0')
    const forced = run(app, ['--to', REPLANT_RELEASE, '--force'])
    expect(forced.status).toBe(1)
    expect(forced.stderr).toContain(`${REPLANT_RELEASE} is reached by replanting`)
    const branch = run(app, ['--to', 'trunk', '--no-fetch'])
    expect(branch.status).toBe(1)
    expect(branch.stderr).toContain(`trunk (1.1.0) is reached by replanting`)
  })

  it('with no --to, aims at the newest release it can port and names the replant release', () => {
    const app = makeApp('default', '0.51.0')
    const r = run(app, [])
    expect(r.status, r.stderr).toBe(0)
    expect(r.stdout).toContain(
      'target      0.52.0, the newest 0.x release — 1.1.0 is reached by replanting'
    )
    expect(readdirSync(path.join(app, '.upgrade/work'))).toEqual(['0.52.0'])
  })

  it('still upgrades within its own line', () => {
    const app = makeApp('patch', '0.51.0')
    const r = run(app, ['--to', '0.52.0'])
    expect(r.stderr).not.toContain('replanting')
    expect(r.status, r.stderr).toBe(0)
    expect(r.stdout).toContain('3/6 notes')
  })
})

describe('a copy on the new line', () => {
  it('upgrades as before', () => {
    const app = makeApp('new-line', REPLANT_RELEASE)
    const r = run(app, [])
    expect(r.stderr).not.toContain('replanting')
    expect(r.status, r.stderr).toBe(0)
    expect(r.stdout).toContain('3/6 notes')
  })
})

/**
 * What a released upgrader (0.44.0 to 0.52.x) relies on to hand a run to this release's: it
 * extracts `scripts/upgrade.mjs` and everything under `scripts/lib/` at the target and runs it,
 * but only when that script names `UPGRADE_ROOT_ENV`. Moved, renamed or reaching outside those
 * files, it would not run, and the old upgrader would plan the jump across the replant release
 * itself. Keep the path (a stub that refuses will do) while any such copy exists.
 */
describe('the hand-over contract', () => {
  it('keeps scripts/upgrade.mjs, names UPGRADE_ROOT_ENV, and imports only scripts/lib and node:', () => {
    const entry = path.join(REPO, SCRIPT)
    expect(readFileSync(entry, 'utf8')).toMatch(/\bUPGRADE_ROOT_ENV\b/)
    const lib = `${path.join(REPO, 'scripts/lib')}${path.sep}`
    const seen = new Set<string>()
    const outside: string[] = []
    const walk = (file: string) => {
      if (seen.has(file)) return
      seen.add(file)
      const text = readFileSync(file, 'utf8')
      const specs = [
        ...text.matchAll(/^(?:import\b[^'\n]*?from\s*|\}\s*from\s*|import\s*)'([^']+)'/gm),
        ...text.matchAll(/\bawait import\(\s*'([^']+)'\s*\)/g),
      ].map(m => m[1] ?? '')
      for (const spec of specs) {
        if (spec.startsWith('node:')) continue
        if (!spec.startsWith('.')) {
          outside.push(`${path.relative(REPO, file)} imports '${spec}'`)
          continue
        }
        const target = path.resolve(path.dirname(file), spec)
        if (!target.startsWith(lib)) outside.push(`${path.relative(REPO, file)} imports '${spec}'`)
        else walk(target)
      }
    }
    walk(entry)
    expect(outside).toEqual([])
    expect(seen.size).toBeGreaterThan(1)
  })
})
