/**
 * No surface names a file a kit package seals. After the move a file inside `packages/kit-*` is
 * the kit's: an app does not edit or delete it, so a surface that lists one (as its anchor, a
 * path, a registry, or a file its `remove` recipe edits) promises a removal that cannot happen,
 * and an upgrader that skips an absent surface's paths would skip kit code.
 *
 * Every entry of every surface in `.rocketflare.json` is classified by the package map
 * (`scripts/lib/kit-packages.mjs`, the boundary check's own classifier), a glob through the
 * tracked files it matches. The nine packages the first move seals hold none. The three that move
 * later (kit-tools, kit-testkit, kit-evals) hold exactly the entries pinned below, a list that
 * only shrinks. Re-run it with `pnpm test kit-only tests/kit-only/surfaces-off-packages.test.ts`.
 *
 * Kit-only because it judges this checkout's manifest against this checkout's map.
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { appDomainIds } from '../../../../packages/kit-tools/src/plugins/units.mjs'
import { readManifest } from '../../../../packages/kit-tools/src/repository/manifest.mjs'
import { matchesAny } from '../../../../packages/kit-tools/src/upgrade/upgrade-lib.mjs'
import { classifyFile, compileMap } from '../../../../scripts/lib/kit-boundaries.mjs'
import { KIT_PACKAGES, SPLIT } from '../../../../scripts/lib/kit-packages.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')

/** The packages the first move seals. */
const FIRST_MOVE = [
  'kit-contracts',
  'kit-core',
  'kit-ai',
  'kit-agents',
  'kit-mcp',
  'kit-platform-cloudflare',
  'kit-ui',
  'kit-sdk',
  'kit-cli',
]

interface SurfaceEntry {
  id: string
  kind?: string
  anchor: string
  paths: string[]
  registries?: string[]
  remove?: { edits?: { file: string }[] }
}

const { manifest } = readManifest(REPO_ROOT)
const surfaces = (manifest?.surfaces ?? []) as unknown as SurfaceEntry[]
const tracked = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
  cwd: REPO_ROOT,
  encoding: 'utf8',
})
  .trim()
  .split('\n')
  .filter(f => existsSync(path.join(REPO_ROOT, f)))
const map = compileMap()
const domains = appDomainIds(REPO_ROOT)

/** The package a file is in, or null for the shell, a unit's tree or a file outside the map. */
function packageOf(file: string): string | null {
  const where = classifyFile(file, { map, domains })
  return 'kind' in where && where.kind === 'package' ? where.group : null
}

/** One line per surface entry that names a package file: `<surface> <field> <entry> -> <pkgs>`. */
function packageEntries(): string[] {
  const out: string[] = []
  for (const s of surfaces) {
    const entries: [string, string][] = [
      ['anchor', s.anchor],
      ...s.paths.map(p => ['paths', p] as [string, string]),
      ...(s.registries ?? []).map(r => ['registries', r] as [string, string]),
      ...(s.remove?.edits ?? []).map(e => ['remove.edits', e.file] as [string, string]),
    ]
    for (const [field, entry] of entries) {
      const file = entry.split('#')[0] as string
      const files = file.includes('*') ? tracked.filter(f => matchesAny(f, [file])) : [file]
      const pkgs = [...new Set(files.map(packageOf).filter(p => p !== null))].sort()
      if (pkgs.length > 0) out.push(`${s.id} ${field} ${entry} -> ${pkgs.join(',')}`)
    }
  }
  return out
}

describe('surfaces and sealed packages', () => {
  const lines = packageEntries()

  it('name no file of a package the first move seals', () => {
    const sealed = lines.filter(l =>
      (l.split(' -> ')[1] ?? '').split(',').some(p => FIRST_MOVE.includes(p))
    )
    expect(sealed, 'a surface lists a sealed file: list its scaffold instead').toEqual([])
  })

  it('name only these files of the packages that move later (a list that only shrinks)', () => {
    expect(lines).toEqual([
      'feature-agents paths packages/kit-tools/src/dev/agent-replay.ts -> kit-tools',
      'feature-evals anchor packages/kit-evals/src/index.ts -> kit-evals',
      'feature-evals paths apps/evals/** -> kit-evals',
      'demo-seed anchor packages/kit-tools/src/seed/seed.ts -> kit-tools',
      'demo-seed paths packages/kit-tools/src/seed/seed.ts -> kit-tools',
      'demo-seed registries packages/kit-tools/src/seed/seed.ts#seedDemo -> kit-tools',
    ])
  })

  it('leave nothing to split in a package the first move seals', () => {
    for (const id of FIRST_MOVE) expect(KIT_PACKAGES.map(p => p.id)).toContain(id)
    const touching = SPLIT.filter(
      s =>
        s.into.some(p => FIRST_MOVE.includes(p)) ||
        FIRST_MOVE.includes(packageOf(s.file) ?? 'shell')
    )
    expect(touching).toEqual([])
  })
})
