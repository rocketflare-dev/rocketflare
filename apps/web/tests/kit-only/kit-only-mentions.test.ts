/**
 * Kit-only text stays out of the docs a copy receives.
 *
 * A copy never has a `kitOnly` file, nor the package.json script that runs one (the rename removes
 * both), but it does receive every other doc, and `kit:upgrade` ports each change to one as a
 * hunk. 0.51.3 added a `pnpm kit:boundaries` line to the root `CLAUDE.md` (now `KIT.md`) and a long bullet about it to
 * `docs/CONCEPTS.md`: in copies those hunks rejected, or landed as text about a tool the copy does
 * not have. Text about a kit-only tool belongs in a kit-only document (`CONTRIBUTING.md`).
 *
 * The check: every markdown file a copy receives (not `kitOnly`, not a released
 * porting note — those are history, written for the kit's own release), counted for the names of
 * the kit-only root scripts, the kit-only `scripts/` paths, and every other `kitOnly` entry read
 * from `.rocketflare.json` (a file by its path, a `dir/**` glob by its `dir/` prefix, a kit-only
 * skill by its `/name`: `docs/plans/`, `CONTRIBUTING.md`, `/rf-replant`…). The counts that stand today are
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
const manifest = JSON.parse(readFileSync(path.join(REPO, 'packages/kit-tools/kit.json'), 'utf8'))
const globs = kitOnlyGlobs(manifest)
const tracked = execFileSync('git', ['ls-files'], { cwd: REPO, encoding: 'utf8' })
  .trim()
  .split('\n')

/** Released notes: the kit's history, written about the kit's own release. */
const RELEASED_NOTE = /^docs\/upgrades\/\d+\.\d+\.\d+\.md$/

/**
 * `file → name → lines` that may name a kit-only script or path. Every entry states why the text
 * is still true in a copy; most are the kit's release flow, marked "kit repository only" where it
 * is described, or the installer a copy was made by.
 */
const ALLOWED: Record<string, Record<string, number>> = {
  // The "in the kit repository only" porting-note paragraph, and the Docs-in-sync non-negotiable.
  'KIT.md': { 'docs/upgrades/unreleased/': 2, 'kit:release': 1 },
  // Where each kit test's home is recorded, marked "kit repository only" where it is named.
  '.claude/rules/kit/testing.md': { 'scripts/lib/test-homes.json': 1 },
  // Why `/rf-agent-docs` expects the scripts the rename removed (`kitOnlyScripts`) to be missing.
  // And its "kit repository only" porting-note fragment for a guidance change.
  '.claude/skills/rf-agent-docs/SKILL.md': {
    'docs/upgrades/unreleased/': 1,
    'kit:release': 1,
    'test:kit-only': 1,
  },
  '.claude/skills/rf-plugin/reference.md': { 'kit:release': 1 },
  // The kit's release index: the rename starts a copy's CHANGELOG.md empty. 1.0.0's line is the
  // replant notice, which names the replant skill and guide of the kit's own checkout.
  'CHANGELOG.md': {
    '/rf-replant': 1,
    'apps/web/tests/kit-only/': 2,
    'docs/REPLANT.md': 1,
    'kit:boundaries': 1,
  },
  // The installer a new copy is made with, read before running it, and the contributor documents
  // it says a copy loses (README: contributing to the kit itself).
  'README.md': { 'CODE_OF_CONDUCT.md': 2, 'CONTRIBUTING.md': 2, 'scripts/install.sh': 1 },
  'docs/ADAPTING.md': { 'CODE_OF_CONDUCT.md': 1, 'CONTRIBUTING.md': 1, 'scripts/install.sh': 1 },
  // "Kit repository only: `pnpm kit:release` does this step instead" in the release steps, which
  // folds the porting-note fragments.
  'SETUP.md': {
    'docs/upgrades/unreleased.md': 1,
    'docs/upgrades/unreleased/': 1,
    'kit:release': 1,
  },
  // §13 (releases and porting notes), §16 (plugin CI), the decision table and §18's release audit.
  // §13.8 names the 0.x refuser the kit keeps for 0.x copies, which they run from the kit's tag.
  'docs/CONCEPTS.md': {
    'docs/upgrades/unreleased/': 1,
    'kit:release': 6,
    'scripts/plugin-matrix.mjs': 1,
    'scripts/release.mjs': 1,
    'scripts/upgrade.mjs': 1,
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
  'docs/upgrades/README.md': { 'kit:release': 4, 'scripts/release.mjs': 2 },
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

/**
 * The `kitOnly` entries outside `scripts/` (whose tracked files are matched one by one), as the
 * literal a document would name: a file's path, a `dir/**` glob's `dir/`, and a skill folder's
 * `/name` (how a skill is invoked). A glob with any other wildcard has no literal and is skipped.
 */
function kitOnlyLiterals(): string[] {
  const out = new Set<string>()
  for (const g of globs) {
    // `.github/`: the kit's CI, which docs name as such and a plugin repository calls by its
    // remote path (`rocketflare-dev/rocketflare/.github/workflows/plugin-ci.yml@main`).
    if (g.startsWith('scripts/') || g.startsWith('.github/')) continue
    const skill = g.match(/^\.claude\/skills\/([\w-]+)\/\*\*$/)
    if (skill) out.add(`/${skill[1]}`)
    else if (g.endsWith('/**') && !g.slice(0, -3).includes('*')) out.add(g.slice(0, -2))
    else if (!g.includes('*')) out.add(g)
  }
  return [...out]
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
    ...kitOnlyLiterals().map(p => ({
      name: p,
      // A sentence's full stop may follow the name; a longer name (`.md.bak`, `-x`) may not.
      re: new RegExp(`(?<![\\w.-])${literal(p)}${p.endsWith('/') ? '' : '(?![\\w-]|\\.\\w)'}`),
    })),
  ]
  const found: Record<string, Record<string, number>> = {}
  for (const rel of tracked) {
    if (!rel.endsWith('.md') || RELEASED_NOTE.test(rel)) continue
    if (matchesAny(rel, globs)) continue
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
    expect(kitOnlyLiterals()).toEqual(
      expect.arrayContaining([
        'apps/web/tests/kit-only/',
        'docs/plans/',
        'docs/REPLANT.md',
        'CONTRIBUTING.md',
        '/rf-replant',
      ])
    )
  })

  it('are exactly the allowed ones — move new kit-only text to CONTRIBUTING.md', () => {
    expect(mentions()).toEqual(ALLOWED)
  })
})
