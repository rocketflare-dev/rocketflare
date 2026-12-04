/**
 * Kit-only text stays out of the docs a copy receives.
 *
 * A copy never has a `kitOnly` file, nor the package.json script that runs one (the rename removes
 * both), but it does receive every other doc, and `kit:upgrade` ports each change to one as a
 * hunk. 0.51.3 added a `pnpm kit:boundaries` line to the root `CLAUDE.md` (now `KIT.md`) and a long bullet about it to
 * `docs/CONCEPTS.md`: in copies those hunks rejected, or landed as text about a tool the copy does
 * not have. Text about a kit-only tool belongs in a kit-only document (`CONTRIBUTING.md`).
 *
 * The check: every markdown file a copy receives (not `kitOnly`, not `neverPort`, not a released
 * porting note — those are history, written for the kit's own release), counted for the names of
 * the kit-only root scripts and the kit-only `scripts/` paths. The counts that stand today are
 * ALLOWED below, each with the reason it is true in a copy too; a new mention, or one more in an
 * allowed file, fails, and so does a count that fell (lower the entry). Code and config files are
 * outside it: the tooling names what it strips (`stripKitOnlyWiring`), and `launch.kit.json`
 * lists the kit-only paths by design.
 */
import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  kitOnlyGlobs,
  matchesAny,
  stripKitOnlyWiring,
} from '../../../../packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs'
import { ADDED_PLUGINS } from './added-plugins'

const REPO = path.resolve(__dirname, '../../../..')
const manifest = JSON.parse(readFileSync(path.join(REPO, '.rocketflare.json'), 'utf8'))
const globs = kitOnlyGlobs(manifest)
const tracked = execFileSync('git', ['ls-files'], { cwd: REPO, encoding: 'utf8' })
  .trim()
  .split('\n')

/** Released notes and rollups: the kit's history, written about the kit's own release. */
const RELEASED_NOTE = /^docs\/upgrades\/(\d+\.\d+\.\d+\.md|rollups\/)/

/**
 * `file → name → lines` that may name a kit-only script or path. Every entry states why the text
 * is still true in a copy; most are the kit's release flow, marked "kit repository only" where it
 * is described, or the installer a copy was made by.
 */
const ALLOWED: Record<string, Record<string, number>> = {
  // The "in the kit repository only" porting-note paragraph and the commands block's pointer to it.
  'KIT.md': { 'kit:release': 2 },
  // Where each kit test's home is recorded, marked "kit repository only" where it is named.
  '.claude/rules/kit/testing.md': { 'scripts/lib/test-homes.json': 1 },
  // Why `/rf-agent-docs` expects the scripts the rename removed (`kitOnlyScripts`) to be missing.
  '.claude/skills/rf-agent-docs/SKILL.md': { 'kit:release': 1, 'test:kit-only': 1 },
  // A plugin repository releases with the same script; the kit's check of `defaultPlugins`.
  '.claude/skills/rf-plugin/SKILL.md': { 'scripts/release.mjs': 1 },
  '.claude/skills/rf-plugin/reference.md': { 'kit:release': 2 },
  // The kit's installer: a list of what a copy never takes from it.
  '.claude/skills/rf-upgrade/porting.md': { 'scripts/install.sh': 1 },
  // The 0.x steps: a 0.x copy still has its own upgrader at that path (kit-only from 1.0).
  '.claude/skills/rf-upgrade/SKILL.md': { 'scripts/upgrade.mjs': 2 },
  // The installer a new copy is made with, read before running it.
  'README.md': { 'scripts/install.sh': 1 },
  // "Kit repository only: `pnpm kit:release` does this step instead" in the release steps.
  'SETUP.md': { 'kit:release': 1 },
  // §13 (releases, notes, the rename), §16 (plugin CI), the decision table and §18's release audit.
  // §13 also describes the 0.x upgrader and its 1.0 refuser, which 0.x copies run from the kit.
  'docs/CONCEPTS.md': {
    'kit:release': 8,
    'scripts/lib/replant.mjs': 1,
    'scripts/plugin-matrix.mjs': 1,
    'scripts/release.mjs': 1,
    'scripts/upgrade.mjs': 5,
  },
  // The release section: version-only releases, defaultPlugins' CI reader, the site nudge.
  'docs/DEPLOY.md': {
    'kit:release': 3,
    'scripts/default-plugins.mjs': 1,
    'scripts/release-site-nudge.mjs': 1,
  },
  // Auditing a release range, in the kit repository.
  'docs/SECURITY-AUDIT.md': { 'kit:release': 1 },
  // How a porting note is written and folded into a release: the kit's process, read by copies
  // only to understand the notes they receive.
  // And what a release must hold at its tag for the 1.x upgrader to take it.
  'docs/upgrades/README.md': { 'kit:release': 6, 'scripts/release.mjs': 2 },
}

/** The root and package scripts the rename removes: each runs a kit-only file or project. */
function kitOnlyScripts(): string[] {
  const names = new Set<string>()
  for (const rel of ['package.json', 'apps/web/package.json', 'apps/cli/package.json']) {
    const text = readFileSync(path.join(REPO, rel), 'utf8')
    for (const name of stripKitOnlyWiring(text, globs).removed) names.add(name)
  }
  return [...names]
}

/** A file under an installed plugin's directory (`…/plugins/<id>/…`), in any of its trees. */
function ofAddedPlugin(rel: string): boolean {
  const parts = rel.split('/')
  return parts.some((p, i) => p === 'plugins' && ADDED_PLUGINS.has(parts[i + 1] ?? ''))
}

/** What each received markdown file names, `file → name → lines`. */
function mentions(): Record<string, Record<string, number>> {
  const scripts = kitOnlyScripts()
  const paths = tracked.filter(f => f.startsWith('scripts/') && matchesAny(f, globs))
  const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const byName = [
    ...scripts.map(s => ({ name: s, re: new RegExp(`(?<![\\w:-])${literal(s)}(?![\\w:-])`) })),
    ...paths.map(p => ({ name: p, re: new RegExp(`${literal(p)}(?![\\w.-])`) })),
  ]
  const found: Record<string, Record<string, number>> = {}
  for (const rel of tracked) {
    if (!rel.endsWith('.md') || RELEASED_NOTE.test(rel)) continue
    if (matchesAny(rel, globs) || matchesAny(rel, manifest.neverPort ?? [])) continue
    // An installed plugin's docs are the plugin's, written in its own repository about its own
    // release tooling: not text the kit sends a copy.
    if (ofAddedPlugin(rel)) continue
    // AGENTS.md is a symlink to CLAUDE.md: one file, counted once.
    if (lstatSync(path.join(REPO, rel)).isSymbolicLink()) continue
    for (const line of readFileSync(path.join(REPO, rel), 'utf8').split('\n')) {
      for (const { name, re } of byName) {
        if (!re.test(line)) continue
        found[rel] ??= {}
        found[rel][name] = (found[rel][name] ?? 0) + 1
      }
    }
  }
  return found
}

describe('kit-only names in the docs a copy receives', () => {
  it('finds the kit-only scripts and paths to look for', () => {
    expect(kitOnlyScripts()).toEqual(expect.arrayContaining(['kit:release', 'kit:boundaries']))
  })

  it('are exactly the allowed ones — move new kit-only text to CONTRIBUTING.md', () => {
    expect(mentions()).toEqual(ALLOWED)
  })
})
