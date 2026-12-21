/**
 * The runtime-names guard: a file of a kit package names no app. A package's bytes are the same in
 * every app built from the kit, so the kit's name may appear
 * in one only where it IS the kit's name in every app, and the app's own names (its slug, its
 * queue, its key prefix, its CLI's command) arrive as config or from the app's own files.
 *
 * Every line of a kit-package file (`scripts/lib/kit-packages.mjs`) that names the kit, in any
 * case, must be one of:
 *
 * - the workspace package scope `@rocketflare/` (the packages' names, settled in Phase B);
 * - a name the rename keeps — `KIT.preserved`, its upstream and site patterns, `KIT.fixed` and
 *   `KIT.fixedPatterns` (`packages/kit-tools/src/setup/internal/rename-lib.mjs`) — each with its reason in `FIXED` below,
 *   which a test holds to `KIT.fixed` and `KIT.fixedPatterns` in both directions;
 * - a STOPPED name: one the rename still translates, because a copy holds data under its own
 *   spelling and no migration path is in place yet (each with that reason);
 * - a line in a file on the per-file allowlist, with its reason (the kit tooling names the kit it
 *   manages; a file a concurrent slice owns is listed until that slice rewords it).
 *
 * Kit-only: the map and the rename are the kit repository's machinery.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  applyReplacements,
  deriveNames,
  KIT,
} from '../../../../packages/kit-tools/src/setup/internal/rename-lib.mjs'
import {
  checkoutScope,
  classifyFile,
  compileMap,
  scopeFiles,
} from '../../../../scripts/lib/kit-boundaries.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')

/** The workspace package scope: the packages' own names, which Phase B settles. */
const SCOPE = /@rocketflare\//g

/** Why each name the rename keeps is the kit's in every app. Keys: a `KIT.fixed` entry, or a pattern's source. */
const FIXED: Record<string, string> = {
  'rocketflare-light': 'a theme name; plugin stylesheets name it',
  'rocketflare-dark': 'a theme name; plugin stylesheets name it',
  "KIT_NAME = 'rocketflare'": 'the kit’s own name: the OTLP scope and the reserved plugin-id word',
  'rocketflare:signed-state:v1':
    'the HKDF label of signed OAuth/SAML state; a change only voids state in flight',
  'rocketflare-agent': 'an eval target name',
  'rocketflare-chat': 'an eval target name',
  'rocketflare-facts': 'an eval target name',
  'rocketflare-judge': 'an eval target name',
  'rocketflare-retrieval': 'an eval target name',
  'rocketflare-skill': 'an eval target name',
  'a copy of the Rocketflare kit':
    'the skill eval’s system prompt: the model works in a copy of the kit',
  ROCKETFLARE_ALLOW_ROOT: 'a kit tooling switch',
  ROCKETFLARE_BOOTSTRAP_SKIP: 'a kit tooling switch',
  ROCKETFLARE_GUARD: 'a kit tooling switch',
  ROCKETFLARE_UPDATE_CHECK: 'a kit tooling switch',
  ROCKETFLARE_PROC_VERSION: 'a kit tooling switch (the prerequisite checks’ test seam)',
  ROCKETFLARE_WINDOWS_ROOT: 'a kit tooling switch (the prerequisite checks’ test seam)',
  [KIT.fixedPatterns[0]?.source ?? '']:
    'the kit’s span-attribute and Symbol namespace: a wire format trace backends and the CLI read',
  rocketflare_app:
    'the RLS role: kit-core’s policies name it, and so do the app’s migrations and test environment, which must agree with the sealed package',
  'rocketflare-security-sandbox':
    'the security-audit sandbox image, built by the sealed sandbox command and named by the app’s compose file and audit tools',
  'rocketflare-security': 'the security-audit sandbox’s compose project, beside its image',
  [KIT.fixedPatterns[1]?.source ?? '']:
    'the sealed packages’ scope and the contracts package they import: never renamed, so a copy imports them by the kit’s scope',
  [KIT.fixedPatterns[2]?.source ?? '']:
    'the security-audit runs folder: the sealed sandbox command and the app’s audit tools name one folder',
  [KIT.fixedPatterns[3]?.source ?? '']:
    'the machine-wide test-server lock: every checkout on the same test ports names one file',
  [KIT.fixedPatterns[4]?.source ?? '']:
    'the build map’s folders: `pnpm map` and the app’s `.gitignore` and hooks name the same ones',
}

/**
 * Names a copy made before the packages were sealed holds data under in its own spelling (the
 * rename translated them then); a sealed package is never translated, so a copy born now holds
 * the kit's, and the 0.x copy's spelling is the upgrade's to carry.
 */
const STOPPED: readonly { file: string; text: string; reason: string }[] = [
  {
    file: 'packages/kit-tools/src/seed/seed.ts',
    text: 'rocketflare-demo:',
    reason:
      'the salt of the demo seed’s stable ids; a new spelling would seed every demo row again ' +
      'beside the ones a copy’s dev database already holds',
  },
  {
    file: 'packages/kit-tools/src/gate/test-db.mjs',
    text: 'rocketflare-test-checkout:',
    reason:
      'the comment stamped on each checkout’s test database; a new spelling would orphan the ' +
      'databases a copy has already made',
  },
]

/**
 * Files whose every mention of the kit is allowed, and why, by repo path. The kit repository's own
 * tooling and the 0.x upgrader under `scripts/` sit in no package and are not scanned.
 */
const FILES: Record<string, string> = {
  // The kit tooling names the kit it manages, its repository, its manifest and its rename.
  'packages/kit-tools/bin/rename.mjs': 'the rename: names the kit it renames from',
  'packages/kit-tools/src/setup/internal/rename-lib.mjs': 'the rename’s tokens are the kit’s names',
  'packages/kit-tools/src/setup/internal/rename-lib.d.mts':
    'the rename’s tokens are the kit’s names',
  'packages/kit-tools/bin/detach.sh': 'detaches a copy from the kit’s repository',
  'packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs':
    'ports kit releases: names the kit and its manifest',
  'packages/kit-tools/src/upgrade/internal/upgrade-lib.d.mts': 'ports kit releases',
  'packages/kit-tools/bin/release-check.mjs': 'the kit’s release gates',
  'packages/kit-tools/bin/bootstrap.mjs': 'the kit’s bootstrap: names the kit in its output',
  'packages/kit-tools/bin/bootstrap.sh': 'the kit’s bootstrap',
  'packages/kit-tools/src/setup/bootstrap-lib.mjs': 'the kit’s bootstrap',
  'packages/kit-tools/src/setup/bootstrap-lib.d.mts': 'the kit’s bootstrap',
  'packages/kit-tools/bin/plugin.mjs':
    'the plugin installer: the ecosystem’s manifest names the kit',
  'packages/kit-tools/src/plugins/internal/plugin-lib.mjs': 'the plugin installer',
  'packages/kit-tools/bin/design-docs.mjs': 'the design docs name the kit they build on',
  'packages/kit-tools/src/design/design-docs-lib.mjs': 'the design docs name the kit they build on',
  'packages/kit-tools/bin/guard.mjs': 'the kit-core guard',
  'packages/kit-tools/src/guard/kit-guard-lib.mjs': 'the kit-core guard',
  'packages/kit-tools/src/guard/kit-guard-lib.d.mts': 'the kit-core guard',
  'packages/kit-tools/src/guard/internal/kit-guard-rules.mjs': 'the kit-core guard',
  'packages/kit-tools/bin/update-check.mjs': 'tells a copy about a newer kit release',
  'packages/kit-tools/src/upgrade/update-check-lib.mjs': 'tells a copy about a newer kit release',
  'packages/kit-tools/src/repository/internal/manifest.mjs':
    'reads the kit manifest (`.rocketflare.json`)',
  'packages/kit-tools/src/repository/internal/manifest.d.mts': 'reads the kit manifest',
  'packages/kit-tools/bin/security-sandbox.mjs': 'the kit’s security-audit sandbox',
  'packages/kit-tools/src/plugins/internal/units.mjs':
    'the unit boundary check names the kit’s own units',
  'packages/kit-tools/src/repository/source-roots.mjs': 'kit tooling',
  'packages/kit-tools/src/repository/git-lib.mjs': 'kit tooling',
  'packages/kit-tools/src/repository/json-format.mjs': 'kit tooling',
  'packages/kit-tools/src/gate/biome-run.mjs': 'kit tooling',
  'packages/kit-tools/src/design/brand.mjs': 'the brand tooling names the kit’s palette',
  'packages/kit-tools/src/setup/prereqs.sh': 'kit tooling',
  'packages/kit-tools/bin/dev-db.mjs': 'the dev database tooling names the kit’s containers',
  'packages/kit-tools/src/provision/cloudflare-dns.ts': 'provisioning tooling',
  'packages/kit-tools/src/provision/patch-toml.ts': 'provisioning tooling',
  'packages/kit-tools/release.json': 'the release manifest names the kit it describes',
}

interface Allow {
  fixed: readonly RegExp[]
  stopped: readonly { file: string; text: string }[]
  files: Readonly<Record<string, string>>
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Every way the rename keeps the kit's name, as global patterns. */
function keptPatterns(): RegExp[] {
  return [
    SCOPE,
    KIT.preservedPattern,
    KIT.sitePattern,
    ...KIT.preserved.map(p => new RegExp(escapeRegex(p), 'g')),
    ...KIT.fixed.map(f => new RegExp(`${escapeRegex(f)}(?![\\w-])`, 'g')),
    ...KIT.fixedPatterns,
  ].map(p => new RegExp(p.source, 'g'))
}

/** `file:line: text` for each line that still names the kit once everything allowed is removed. */
function offenders(files: readonly { file: string; text: string }[], allow: Allow): string[] {
  const out: string[] = []
  for (const { file, text } of files) {
    if (file in allow.files) continue
    const stopped = allow.stopped.filter(s => s.file === file).map(s => s.text)
    text.split('\n').forEach((line, i) => {
      let rest = line
      for (const p of allow.fixed) rest = rest.replace(p, '')
      for (const s of stopped) rest = rest.split(s).join('')
      if (/rocketflare/i.test(rest)) out.push(`${file}:${i + 1}: ${line.trim()}`)
    })
  }
  return out
}

/** The files of the kit packages, as the map classifies this checkout. */
function kitPackageFiles(): { file: string; text: string }[] {
  // This checkout's map: a moved package's old paths hold stubs, which are the shell's.
  const map = compileMap({ repoRoot: REPO_ROOT })
  const read = (rel: string) => readFileSync(path.join(REPO_ROOT, rel), 'utf8')
  return scopeFiles(REPO_ROOT, checkoutScope(REPO_ROOT))
    .filter((file: string) => {
      const placed = classifyFile(file, { map, domains: [], read })
      return 'kind' in placed && placed.kind === 'package'
    })
    .flatMap((file: string) => {
      try {
        return [{ file, text: readFileSync(path.join(REPO_ROOT, file), 'utf8') }]
      } catch {
        return []
      }
    })
}

const ALLOW: Allow = { fixed: keptPatterns(), stopped: STOPPED, files: FILES }

describe('the guard, on fixtures', () => {
  const file = 'apps/web/src/x.ts'
  it('flags an app name in any case, and passes what the kit keeps', () => {
    const text = [
      "import { z } from '@rocketflare/shared/x'",
      "const attr = 'rocketflare.tenant_id'",
      "const theme = 'rocketflare-dark'",
      "const queue = 'rocketflare-jobs'",
      "const name = 'Rocketflare'",
      'const env = process.env.ROCKETFLARE_URL',
      "const role = 'rocketflare_app'",
      "const salt = 'rocketflare-demo:'",
    ].join('\n')
    expect(offenders([{ file, text }], ALLOW)).toEqual([
      `${file}:4: const queue = 'rocketflare-jobs'`,
      `${file}:5: const name = 'Rocketflare'`,
      `${file}:6: const env = process.env.ROCKETFLARE_URL`,
      `${file}:8: const salt = 'rocketflare-demo:'`,
    ])
  })

  it('passes a stopped name only in its own file, and flags it once its entry is gone', () => {
    const text = "const SALT = 'rocketflare-demo:'"
    const seed = 'packages/kit-tools/src/seed/seed.ts'
    expect(offenders([{ file: seed, text }], ALLOW)).toEqual([])
    expect(offenders([{ file, text }], ALLOW)).toHaveLength(1)
    expect(offenders([{ file: seed, text }], { ...ALLOW, stopped: [] })).toHaveLength(1)
  })

  it('passes an allowlisted file, and flags it once its entry is gone', () => {
    const text = "const x = 'rocketflare-www'"
    const tool = 'packages/kit-tools/bin/release-check.mjs'
    expect(offenders([{ file: tool, text }], ALLOW)).toEqual([])
    const { [tool]: _gone, ...rest } = FILES
    expect(offenders([{ file: tool, text }], { ...ALLOW, files: rest })).toHaveLength(1)
  })

  it('flags a fixed name once the rename stops keeping it', () => {
    const text = "const label = 'rocketflare:signed-state:v1'"
    expect(offenders([{ file, text }], ALLOW)).toEqual([])
    const fixed = keptPatterns().filter(p => !p.source.includes('signed-state'))
    expect(offenders([{ file, text }], { ...ALLOW, fixed })).toHaveLength(1)
  })
})

describe('the kit packages', () => {
  const files = kitPackageFiles()

  it('cover the folders the map names', () => {
    expect(files.length).toBeGreaterThan(500)
  })

  it('name no app: every mention of the kit is kept by the rename, stopped, or allowlisted', () => {
    expect(offenders(files, ALLOW)).toEqual([])
  })

  it('carry no stale allowlist entry', () => {
    const byFile = new Map(files.map(f => [f.file, f.text]))
    expect(Object.keys(FILES).filter(f => !/rocketflare/i.test(byFile.get(f) ?? ''))).toEqual([])
    expect(STOPPED.filter(s => !(byFile.get(s.file) ?? '').includes(s.text))).toEqual([])
  })
})

describe('the allowlist and the rename agree', () => {
  it('gives a reason for exactly the names the rename keeps', () => {
    expect(Object.keys(FIXED).sort()).toEqual(
      [...KIT.fixed, ...KIT.fixedPatterns.map(p => p.source)].sort()
    )
    for (const reason of [...Object.values(FIXED), ...Object.values(FILES)]) {
      expect(reason.length).toBeGreaterThan(5)
    }
  })

  it('keeps every fixed name through a rename, and translates every stopped one', () => {
    const names = deriveNames('my-app', 'My App', { domain: 'example.com' })
    for (const fixed of KIT.fixed) {
      expect(applyReplacements(`x ${fixed} y`, names).text, fixed).toBe(`x ${fixed} y`)
    }
    expect(applyReplacements("'rocketflare.tenant_id'", names).text).toBe("'rocketflare.tenant_id'")
    for (const { text } of STOPPED) {
      expect(applyReplacements(text, names).text, text).not.toMatch(/rocketflare/i)
      expect(KIT.fixed).not.toContain(text)
    }
  })
})
