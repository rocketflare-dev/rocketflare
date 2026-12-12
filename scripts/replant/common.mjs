/**
 * What every replant command shares: the names and defaults, git run so that it never writes the
 * copy's own files, the copy as its main branch records it, and the argument reader.
 *
 * The replant crosses a 0.x copy to 1.0 on a NEW branch of the copy's own repository, in its own
 * git worktree beside the copy. These commands run from a kit checkout (the workbench) against the
 * copy's path; none of them is installed into the copy. Every read of the copy is a git read of a
 * ref or a status that takes no lock, so the copy's HEAD, index, working tree and every existing ref
 * stay byte for byte as they were.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { GATE_STEPS } from '../../packages/kit-tools/src/gate/gate-lib.mjs'
import { deriveNames } from '../../packages/kit-tools/src/setup/internal/rename-lib.mjs'
import {
  compareVersions,
  PROVENANCE_NAME,
  pickProvenance,
  REPLANT_RELEASE,
} from '../lib/replant.mjs'

/** The kit checkout these commands run from. */
export const WORKBENCH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

/** The oldest pin a copy replants from: 0.51.0's migrations are byte for byte 1.0's. */
export const FIRST_PIN = '0.51.0'
/** The workbench's own release: its root `package.json` version, null when unreadable. */
export const WORKBENCH_VERSION = (() => {
  try {
    const v = JSON.parse(readFileSync(path.join(WORKBENCH, 'package.json'), 'utf8')).version
    return /^\d+\.\d+\.\d+$/.test(v) ? v : null
  } catch {
    return null
  }
})()

/**
 * The release a copy replants onto unless `--to` names another: the kit repository's newest
 * release tag from the replant release (1.0.0) up to the workbench's own version, so a workbench
 * never plants a release newer than its own tooling. A kit given as a URL (not mirrored yet) takes
 * the workbench's version; 1.0.0 when nothing later is found.
 */
export function defaultRelease(kit = WORKBENCH) {
  const ceiling =
    WORKBENCH_VERSION && compareVersions(WORKBENCH_VERSION, REPLANT_RELEASE) >= 0
      ? WORKBENCH_VERSION
      : REPLANT_RELEASE
  if (!isDir(kit)) return ceiling
  const listed = git(kit, ['tag', '--list'])
  if (!listed.ok) return REPLANT_RELEASE
  const tags = listed.out
    .split('\n')
    .map(t => t.trim())
    .filter(
      t =>
        /^\d+\.\d+\.\d+$/.test(t) &&
        compareVersions(t, REPLANT_RELEASE) >= 0 &&
        compareVersions(t, ceiling) <= 0
    )
    .sort(compareVersions)
  return tags.at(-1) ?? REPLANT_RELEASE
}

/** The default release in this workbench's own repository (for usage text). */
export const DEFAULT_RELEASE = defaultRelease()

export const EXIT = Object.freeze({ ok: 0, refused: 1, usage: 2 })

/**
 * The commit trailers that make the branch's history the durable record. `status` rebuilds the
 * state from them when the state file is gone; every phase's commit carries the first six, and
 * every item's commit carries `Replant-Item: <id>` (one line per item it finishes). An item closed
 * with no file changed has no commit of its own: the next commit carries its `Replant-Item` with
 * a `Replant-Closed` record, and until then `closed.json` holds it (`closed.mjs`).
 */
export const TRAILER = Object.freeze({
  release: 'Replant-Release',
  releaseCommit: 'Replant-Release-Commit',
  from: 'Replant-From',
  base: 'Replant-Base',
  main: 'Replant-Main',
  phase: 'Replant-Phase',
  item: 'Replant-Item',
})

/** The replant branch for a release: `replant/1.0.0`. */
export const branchFor = version => `replant/${version}`

/** The worktree beside the copy: `<parent>/<copy folder>-replant`. */
export const defaultWorktree = copyRoot =>
  path.join(path.dirname(copyRoot), `${path.basename(copyRoot)}-replant`)

/** The command that undoes a plant: the worktree and the branch, nothing else. */
export function undoCommand({ copyRoot, worktree, branch }) {
  return `git -C ${quote(copyRoot)} worktree remove --force ${quote(worktree)} && git -C ${quote(copyRoot)} branch -D ${branch}`
}

/** `s` quoted for a POSIX shell when it needs it. */
export function quote(s) {
  return /^[A-Za-z0-9_./:@%+=,-]+$/.test(s) ? s : `'${s.replaceAll("'", `'\\''`)}'`
}

/**
 * git in `cwd`, never prompting and never taking an optional lock (so a `status` in the copy does
 * not refresh its index file). `{ ok, out, err, status }`; `out` is text unless `buffer`.
 */
export function git(cwd, args, { input, env = {}, buffer = false } = {}) {
  const r = spawnSync('git', args, {
    cwd,
    input,
    encoding: buffer ? 'buffer' : 'utf8',
    maxBuffer: 512 * 1024 * 1024,
    env: {
      ...process.env,
      GIT_OPTIONAL_LOCKS: '0',
      GIT_TERMINAL_PROMPT: '0',
      ...env,
    },
  })
  return {
    ok: r.status === 0,
    status: r.status,
    out: r.stdout ?? (buffer ? Buffer.alloc(0) : ''),
    err: String(r.stderr ?? r.error?.message ?? ''),
  }
}

/** git's output, or a thrown error naming the command and git's message. */
export function gitOut(cwd, args, options) {
  const r = git(cwd, args, options)
  if (!r.ok) throw new Error(`git ${args.join(' ')} failed: ${r.err.trim()}`)
  return r.out
}

/** Whether the module at `metaUrl` is the script node was started with (kit-tools' one guard). */
export { isEntry } from '../../packages/kit-tools/src/repository/repo-paths.mjs'

/** The real path of `p` when it exists, else its resolved path with its existing parent real. */
export function realish(p) {
  const abs = path.resolve(p)
  if (existsSync(abs)) return realpathSync(abs)
  const parent = path.dirname(abs)
  return parent === abs ? abs : path.join(realish(parent), path.basename(abs))
}

/** True when `child` is `parent` or inside it (both real paths). */
export function isWithin(child, parent) {
  const rel = path.relative(parent, child)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

/** True when `p` is an existing directory. */
export function isDir(p) {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

/** The commit `ref` names in the repository at `cwd`, or null. */
export function resolveCommit(cwd, ref) {
  const r = git(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
  return r.ok ? r.out.trim() : null
}

/**
 * The copy as its branch `main` records it: `{ root, main, tip, head, provenance: { name, data,
 * version, isKit } | null, problem? }`. `root` is the repository's top level (real path). The
 * provenance file is found by its shape, as the 0.x refuser finds it, at `main`'s tip: the replant
 * starts from `main`, whatever the checkout has out.
 */
export function readCopy(copyPath, { main = 'main' } = {}) {
  const asked = realish(copyPath)
  if (!isDir(asked)) return { root: asked, problem: `${asked} is not a directory` }
  const top = git(asked, ['rev-parse', '--show-toplevel'])
  if (!top.ok) return { root: asked, problem: `${asked} is not a git repository` }
  const root = realish(top.out.trim())
  if (root !== asked) {
    return { root, problem: `${asked} is inside the repository at ${root}: name its top level` }
  }
  const head = git(root, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
  const tip = resolveCommit(root, `refs/heads/${main}`)
  const copy = { root, main, tip, head: head.ok ? head.out.trim() : null, provenance: null }
  if (!tip) return { ...copy, problem: `the repository has no branch ${main}` }
  copy.provenance = provenanceAt(root, tip)
  return copy
}

/** The provenance file at `ref`'s root, found by its shape; null when there is none. */
export function provenanceAt(cwd, ref) {
  const listed = git(cwd, ['ls-tree', '-z', '--name-only', ref])
  if (!listed.ok) return null
  const candidates = []
  for (const name of listed.out.split('\0').filter(Boolean)) {
    if (!PROVENANCE_NAME.test(name)) continue
    const shown = git(cwd, ['show', `${ref}:${name}`])
    if (shown.ok) candidates.push({ name, text: shown.out })
  }
  return pickProvenance(candidates)
}

/**
 * The app's names as the rename takes them, from a provenance file's `app` block: `{ names }` (the
 * rename's own `deriveNames`, which checks every one) or `{ problem }`. The rename takes the slug,
 * the display name, the domain and an optional colour; a copy's provenance records the first three
 * (the colour lives in its theme, carried later), so the colour is never passed.
 */
export function appNames(app) {
  if (!app || typeof app !== 'object') return { problem: 'the provenance file has no `app` block' }
  const missing = ['slug', 'display', 'domain'].filter(
    k => typeof app[k] !== 'string' || app[k] === ''
  )
  if (missing.length) {
    return { problem: `the provenance file's \`app\` block has no ${missing.join(', ')}` }
  }
  try {
    return { names: deriveNames(app.slug, app.display, { domain: app.domain }) }
  } catch (err) {
    return { problem: `the app's names are not ones the rename takes: ${err.message}` }
  }
}

/** True when `v` is an `X.Y.Z` release at least `floor`. */
export const atLeast = (v, floor) =>
  /^\d+\.\d+\.\d+$/.test(v ?? '') && compareVersions(v, floor) >= 0

/** Today as `YYYY-MM-DD`, or the date `SOURCE_DATE_EPOCH` names (reproducible runs and tests). */
export function today(env = process.env) {
  const epoch = Number(env.SOURCE_DATE_EPOCH)
  const d = Number.isFinite(epoch) && env.SOURCE_DATE_EPOCH ? new Date(epoch * 1000) : new Date()
  return d.toISOString().slice(0, 10)
}

/**
 * The worktrees of the repository at `cwd`: `[{ path, head, branch, prunable }]`, `path` real when
 * it exists, `branch` without `refs/heads/`.
 */
export function worktrees(cwd) {
  const r = git(cwd, ['worktree', 'list', '--porcelain'])
  if (!r.ok) return []
  const out = []
  let cur = null
  for (const line of r.out.split('\n')) {
    if (line.startsWith('worktree ')) {
      cur = { path: realish(line.slice(9)), head: null, branch: null, prunable: false }
      out.push(cur)
    } else if (cur && line.startsWith('HEAD ')) cur.head = line.slice(5)
    else if (cur && line.startsWith('branch '))
      cur.branch = line.slice(7).replace(/^refs\/heads\//, '')
    else if (cur && line.startsWith('prunable')) cur.prunable = true
  }
  return out
}

/**
 * Parse `argv` against `spec` (`{ flags: [names], values: [names] }`): `{ positional, flags,
 * values }`, or `{ error }`. `--name=value` and `--name value` both work; `-h` is `--help`.
 */
export function parseArgs(argv, spec) {
  const out = { positional: [], flags: {}, values: {} }
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i]
    if (a === '-h') a = '--help'
    if (!a.startsWith('--')) {
      out.positional.push(a)
      continue
    }
    const eq = a.indexOf('=')
    const name = eq === -1 ? a.slice(2) : a.slice(2, eq)
    if (name === 'help' || spec.flags.includes(name)) {
      if (eq !== -1) return { error: `--${name} takes no value` }
      out.flags[name] = true
    } else if (spec.values.includes(name)) {
      const v = eq === -1 ? argv[++i] : a.slice(eq + 1)
      if (v === undefined || v === '' || (eq === -1 && v.startsWith('--'))) {
        return { error: `--${name} needs a value` }
      }
      out.values[name] = v
    } else return { error: `unknown option --${name}` }
  }
  return out
}

/** The output sinks a command writes to: lines to stdout and to stderr. */
export function consoleIo() {
  return {
    log: (...lines) => console.log(lines.join('\n')),
    warn: (...lines) => console.error(lines.join('\n')),
  }
}

/**
 * A 0.x upgrade not finished in the copy's checkout: a plan its `--apply` wrote that `--continue`
 * has not recorded, or an untracked reject. Lines, empty when none. A plan for a release at or below
 * the copy's recorded `version` is a hop main has landed or gone past: an upgrader up to 0.51.3 marked
 * no plan continued, so a copy that upgraded often keeps several, all finished. An empty or
 * leftover `.upgrade/decisions/` is no upgrade. `check` and `inventory` both ask this, so they agree.
 */
export function upgradeInFlight(root, version) {
  const found = []
  const work = path.join(root, '.upgrade', 'work')
  if (existsSync(work)) {
    for (const d of readdirSync(work)) {
      if (version && /^\d+\.\d+\.\d+$/.test(d) && compareVersions(d, version) <= 0) continue
      const file = path.join(work, d, 'plan.json')
      if (!existsSync(file)) continue
      try {
        const plan = JSON.parse(readFileSync(file, 'utf8'))
        if (plan.applied && !plan.continued)
          found.push(`.upgrade/work/${d}: applied, not continued`)
      } catch {
        found.push(`.upgrade/work/${d}/plan.json is unreadable`)
      }
    }
  }
  const rej = git(root, ['ls-files', '--others', '--exclude-standard', '-z', '--', '*.rej'])
  for (const f of rej.out.split('\0').filter(Boolean)) found.push(`${f}: a reject not resolved`)
  return found
}

/**
 * The flags the gate's lint step gives Biome in the worktree `wt`: those of its root `package.json`
 * `lint` script (`pnpm lint`, which the gate runs), else those the gate lists for the step. The
 * replant's own Biome runs (the plugins step, `done`) take them, so a file they pass the gate
 * passes too: without `--error-on-warnings` a warning (an unused suppression) passed the replant
 * and failed `finish`.
 */
export function gateBiomeFlags(wt) {
  const flagsOf = command => {
    const words = String(command ?? '')
      .trim()
      .split(/\s+/)
    const at = words.findIndex((w, i) => /(^|\/)biome$/.test(w) && words[i + 1] === 'check')
    return at < 0 ? null : words.slice(at + 2).filter(w => w.startsWith('-'))
  }
  let script = null
  try {
    script = JSON.parse(readFileSync(path.join(wt, 'package.json'), 'utf8')).scripts?.lint ?? null
  } catch {}
  const own = flagsOf(script)
  if (own?.length) return own
  return flagsOf(GATE_STEPS.find(s => s.id === 'lint')?.display) ?? ['--error-on-warnings']
}

/**
 * Biome's arguments for checking `paths` in the worktree `wt` as the gate does (its `--changed`
 * form: the lint script's flags, unmatched and unknown files ignored).
 */
export function gateBiomeArgs(wt, paths) {
  const flags = [...gateBiomeFlags(wt), '--no-errors-on-unmatched', '--files-ignore-unknown=true']
  return ['check', ...new Set(flags), ...paths]
}
