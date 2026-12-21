/**
 * The porting-note gates, planned in-process: an app born at an earlier release, the next
 * release's tree made from a checkout's files with the pending fragments folded into its note, and
 * the upgrader's own plan between them (`planUpgrade`, which runs `gateNotes` and `noteSteps`).
 * Kit-only (`scripts/**`). Used by `scripts/note-gates.mjs` (the steps an app is asked to do),
 * `pnpm kit:divergent`'s gated-steps check (the divergent copy's plan) and the rehearsal runner's
 * fixture test (`scripts/rehearse-upgrade.mjs`).
 */
import { execFileSync, spawnSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { biomeFormatter, planUpgrade } from '../../packages/kit-tools/src/upgrade/upgrade-plan.mjs'
import { mergeNotes } from '../release.mjs'
import { otherTreeEnv } from './scratch-checkout.mjs'

export const KIT_ROOT = path.resolve(import.meta.dirname, '..', '..')
export const UNRELEASED = 'docs/upgrades/unreleased'
/** The date every planned note carries: the plans are compared, never dated. */
export const PLAN_DATE = '2026-12-31'

export const git = (cwd, ...args) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).trim()

const commitAll = (dir, message) => {
  git(dir, 'add', '-A')
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', message)
}

/** The next minor: `1.5.0` → `1.6.0`. */
export function nextVersion(v) {
  const [major, minor] = v.split('.').map(Number)
  return `${major}.${minor + 1}.0`
}

/** The release at `tag` of the kit at `root`, extracted to `dir`: `{ dir, files, version, commit }`. */
export function releaseAt(tag, dir, { root = KIT_ROOT } = {}) {
  mkdirSync(dir, { recursive: true })
  const tar = spawnSync('git', ['archive', '--format=tar', tag], { cwd: root, maxBuffer: 1 << 30 })
  if (tar.status !== 0) throw new Error(`git archive ${tag} failed: ${tar.stderr}`)
  const x = spawnSync('tar', ['-x', '-C', dir], { input: tar.stdout })
  if (x.status !== 0) throw new Error(`tar failed: ${x.stderr}`)
  const files = git(root, 'ls-tree', '-r', '--name-only', tag).split('\n').filter(Boolean)
  return { dir, files, version: tag, commit: git(root, 'rev-list', '-n1', tag) }
}

/**
 * The checkout at `root`'s files (tracked and new, as on disk) copied to `dir`, the pending
 * fragments folded as `docs/upgrades/<version>.md` unless that version is already cut: the release's tree.
 */
export function targetTree(dir, version, previous, { root = KIT_ROOT } = {}) {
  const files = git(root, 'ls-files', '--cached', '--others', '--exclude-standard')
    .split('\n')
    .filter(f => f && existsSync(path.join(root, f)))
  for (const f of files) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true })
    cpSync(path.join(root, f), path.join(dir, f), { verbatimSymlinks: true })
  }
  const rel = `docs/upgrades/${version}.md`
  // A version already cut keeps its own note: the fragments left pending belong to a later one,
  // and on the release commit there are none.
  if (!existsSync(path.join(root, rel))) {
    const fragments = readdirSync(path.join(root, UNRELEASED))
      .filter(f => f.endsWith('.md') && f !== 'README.md')
      .sort()
      .map(name => ({ name, text: readFileSync(path.join(root, UNRELEASED, name), 'utf8') }))
    writeFileSync(
      path.join(dir, rel),
      mergeNotes(fragments, { version, previous, date: PLAN_DATE })
    )
  }
  return {
    dir,
    files: [...new Set([...files, rel])].sort(),
    version,
    commit: git(root, 'rev-parse', 'HEAD'),
  }
}

/**
 * A copy of the release at `base`, renamed by that release's own rename and committed, in its own
 * git repository at `dir`; `node_modules` links to the kit's.
 */
export function renamedApp(base, dir, { slug = 'demo-desk', name = 'Demo Desk' } = {}) {
  cpSync(base.dir, dir, { recursive: true })
  git(dir, 'init', '-q')
  writeFileSync(path.join(dir, '.git/info/exclude'), 'node_modules\n')
  symlinkSync(path.join(KIT_ROOT, 'node_modules'), path.join(dir, 'node_modules'))
  commitAll(dir, 'born')
  const r = spawnSync(
    process.execPath,
    ['packages/kit-tools/bin/rename.mjs', '--skip-install', slug, name],
    { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: otherTreeEnv() }
  )
  if (r.status !== 0) throw new Error(`rename failed:\n${r.stdout}\n${r.stderr}`)
  // The lock a real app has from its install (`--skip-install` leaves it to `--lock`); a release
  // whose rename has no `--lock` writes none, and refuses the flag, which is fine.
  spawnSync(process.execPath, ['packages/kit-tools/bin/rename.mjs', '--lock'], {
    cwd: dir,
    encoding: 'utf8',
    env: otherTreeEnv(),
  })
  commitAll(dir, 'renamed')
  return dir
}

/** Commit the app's edits: `edits` maps a path to its new text, or a function of the old. */
export function editApp(dir, edits, message = 'edits') {
  for (const [rel, edit] of Object.entries(edits)) {
    const abs = path.join(dir, rel)
    if (!existsSync(abs)) throw new Error(`${rel}: the app has no such file`)
    const old = readFileSync(abs, 'utf8')
    writeFileSync(abs, typeof edit === 'function' ? edit(old) : edit)
  }
  commitAll(dir, message)
}

/** The upgrader's plan of `root` from `base` to `target` (nothing written in `root`). */
export function planOver({ root, base, target, work }) {
  rmSync(work, { recursive: true, force: true })
  mkdirSync(work, { recursive: true })
  return planUpgrade({
    root,
    base,
    target,
    workDir: work,
    format: biomeFormatter(root, path.join(work, 'stage'), {
      bin: path.join(KIT_ROOT, 'node_modules', '.bin', 'biome'),
    }),
    today: PLAN_DATE,
  })
}

/** The note's steps by state, and the porting-note items the report lists. */
export function noteSummary(p, version) {
  const note = p.notes.find(n => n.version === version)
  if (!note) throw new Error(`the plan crosses no ${version} note (status ${p.status})`)
  const byState = {}
  for (const s of note.steps) byState[s.state] = (byState[s.state] ?? 0) + 1
  const items = (p.items ?? []).filter(i => i.kind === 'porting-note')
  const shown = note.steps
    .filter(s => s.state === 'todo')
    .map(s => ({ applies: s.applies ?? null, warning: s.warning ?? null, text: s.text }))
  return { status: p.status, steps: note.steps.length, byState, items: items.length, todo: shown }
}

/**
 * What is wrong with the gates in a plan's note for `version`: a condition that could not be read,
 * a step the gates left out (not applicable, or information) listed as an item anyway, a step left
 * to do with no item. `[]` when the plan holds to the gates.
 */
export function gatedStepProblems(p, version) {
  const note = p.notes.find(n => n.version === version)
  if (!note) return [`the plan crosses no ${version} note (status ${p.status})`]
  const items = (p.items ?? []).filter(i => i.kind === 'porting-note' && i.version === version)
  const listed = new Set(items.map(i => i.step))
  const problems = []
  const short = t => t.replace(/\s+/g, ' ').slice(0, 90)
  for (const s of note.steps) {
    if (s.warning) problems.push(`unreadable condition (${s.warning}): ${short(s.text)}`)
    if ((s.state === 'not-applicable' || s.state === 'info') && listed.has(s.text)) {
      problems.push(`listed though ${s.state} (${s.applies}): ${short(s.text)}`)
    }
    if (s.state === 'todo' && !listed.has(s.text)) problems.push(`no item: ${short(s.text)}`)
  }
  return problems
}
