/**
 * `replant plant <copy>`: the fresh tree and the branch (phase 2 of the replant), then the two
 * steps a fresh copy takes after its rename: the install (lockfile, generated files, formatting,
 * the lock as born) and the examples it does not have, removed with 1.0's own `examples` command.
 *
 * **What it writes.** A new branch (`replant/<version>`, from the copy's `main`) checked out in a
 * new git worktree beside the copy, and commits on that branch. Nothing else: the copy's HEAD,
 * index, working tree and existing refs are never touched, nothing is pushed, and the only remote
 * read is the kit's. Undo is deleting the worktree and the branch (`undoCommand`), printed by
 * every run.
 *
 * **The plant commit** (`Replant-Phase: plant`) has the release's tree in the copy's names: every
 * file of the tag, checked (`release.mjs`); then 1.0's own rename, run from the planted tree with
 * the names the copy's provenance records; the files the rename changed formatted with the
 * workbench's Biome (the rename's `lint:fix`, which needs an installed tree); the provenance file
 * given the release's commit and the `replanted` record; for a release before 1.6.0, the lock as
 * born (the rename's `--lock`; from 1.6.0 a copy keeps none). Before the commit, `kit:verify`'s library function must find the tree clean.
 *
 * **Order.** Every check (`check.mjs`) before the first write. Then: the branch and worktree, the
 * state file, and each step of the phase with the state saved after it. Only a commit makes a
 * phase durable: a run stopped before the plant commit is started over from an empty worktree
 * (the steps are deterministic, so the result is the same tree); a run stopped in a later phase
 * resets the worktree to the last commit and runs that phase again.
 */
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { formatJson } from '../../packages/kit-tools/src/repository/json-format.mjs'
import { containedPath } from '../../packages/kit-tools/src/repository/repo-paths.mjs'
import { biomeFormatter } from '../../packages/kit-tools/src/upgrade/upgrade-plan.mjs'
import { verifyTree } from '../../packages/kit-tools/src/upgrade/verify-lib.mjs'
import { compareVersions } from '../lib/replant.mjs'
import { otherTreeEnv } from '../lib/scratch-checkout.mjs'
import { COPY_OPTIONS, copyOptions, examplesToRemove, printResults, runChecks } from './check.mjs'
import {
  branchFor,
  consoleIo,
  defaultRelease,
  defaultWorktree,
  EXIT,
  git,
  gitOut,
  parseArgs,
  provenanceAt,
  quote,
  realish,
  TRAILER,
  today,
  undoCommand,
  WORKBENCH,
} from './common.mjs'
import { placeSkill, SKILL_DIR } from './next-skill.mjs'
import { dropStage } from './release.mjs'
import {
  newState,
  phaseOf,
  readState,
  reconcile,
  setPhase,
  stateDirOf,
  writeState,
} from './state.mjs'

export const USAGE = `usage: node scripts/replant.mjs plant <copy> [--apply] [--install] [--to <version>]
                                     [--branch <name>] [--worktree <path>] [--kit <repo>] [--main <branch>]

Phase 2 of the replant: a new branch of the copy's repository, in its own worktree beside the copy,
with one commit whose tree is the release in the copy's names. Then, once the worktree is
installed, the install's own commit and the examples the copy does not have removed.

  --apply            write it (without: the plan, and nothing written)
  --install          run \`pnpm install\` in the worktree (without: plant stops before the install
                     and says what to run; run plant again afterwards to finish)
  (and every option of \`check\`: --to, --kit, --branch, --worktree, --main, --no-fetch)

Run again, it resumes: the commits are kept, a step that was running is done again. The copy's
checkout and its existing branches are never written; nothing is pushed.`

/** The steps of the plant phase, in order: the state records the last one finished. */
export const PLANT_STEPS = Object.freeze(['tree', 'rename', 'format', 'provenance', 'verify'])

/** Stop dead after a named step when the environment asks: the kill tests' hook. */
function checkpoint(name) {
  if (process.env.REPLANT_KILL_AFTER === name) process.kill(process.pid, 'SIGKILL')
}

/** The `replanted` record the provenance file carries from the plant on. */
export function replantedRecord({ from, at, names }) {
  return { from, at, legacyRole: `${names.snake}_app` }
}

/** The provenance file's text with the release's commit and the `replanted` record (after `app`). */
export function stampProvenance(text, { commit, replanted }) {
  const data = JSON.parse(text)
  data.kit = { ...data.kit, commit }
  const out = {}
  for (const [k, v] of Object.entries(data)) {
    if (k === 'replanted') continue
    out[k] = v
    if (k === 'app') out.replanted = replanted
  }
  if (!('replanted' in out)) out.replanted = replanted
  return formatJson(out)
}

/** The commit message of a phase, with the trailers that make history the durable record. */
export function phaseMessage(state, phase, subject, body) {
  return [
    subject,
    '',
    body,
    '',
    `${TRAILER.release}: ${state.release.version}`,
    `${TRAILER.releaseCommit}: ${state.release.commit}`,
    `${TRAILER.from}: ${state.copy.pin}`,
    `${TRAILER.base}: ${state.copy.base}`,
    `${TRAILER.main}: ${state.copy.main}`,
    `${TRAILER.phase}: ${phase}`,
    '',
  ].join('\n')
}

/** True when the worktree has been installed (`pnpm install` ran there). */
export const installed = wt => existsSync(path.join(wt, 'node_modules', '.modules.yaml'))

/**
 * Refuse unless `wt` is the replant's worktree: a git top level of its own, on `branch`, and not
 * the copy. Asked before anything in it is removed.
 */
function assertWorktree(wt, { copyRoot, branch }) {
  const top = git(wt, ['rev-parse', '--show-toplevel'])
  const head = git(wt, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
  if (!top.ok || realish(top.out.trim()) !== realish(wt)) {
    throw new Error(`${wt} is not a git worktree's top level`)
  }
  if (realish(wt) === realish(copyRoot)) throw new Error(`${wt} is the copy's own checkout`)
  if (!head.ok || head.out.trim() !== branch) {
    throw new Error(`${wt} is not on ${branch} (it has ${head.out.trim() || 'a detached HEAD'})`)
  }
}

/** Remove everything in the worktree but its `.git` file and the replant's `.upgrade/` state. */
function clearWorktree(wt, guard) {
  assertWorktree(wt, guard)
  for (const name of readdirSync(wt)) {
    if (name === '.git' || name === '.upgrade') continue
    rmSync(path.join(wt, name), { recursive: true, force: true })
  }
}

/** Copy the staged release into `wt`, every path checked against `wt` as it is written. */
function writeRelease(stage, wt) {
  for (const rel of stage.files) {
    const to = containedPath(wt, rel)
    mkdirSync(path.dirname(to), { recursive: true })
    const from = path.join(stage.dir, rel)
    if (stage.modes[rel] === 'symlink') symlinkSync(readlinkSync(from), to)
    else {
      copyFileSync(from, to)
      if (stage.modes[rel] === 'exec') chmodSync(to, 0o755)
    }
  }
}

/**
 * Stage every change. The replant's own state under `.upgrade/` stays out because the release's
 * `.gitignore` ignores it, which the tree step checks before the first `addAll`.
 */
const addAll = wt => gitOut(wt, ['add', '-A'])

/** Run `command` in the worktree; output to `log` (and the terminal when `show`). */
function run(wt, command, args, { log, show = false, io }) {
  io.log(`$ ${[command, ...args].map(quote).join(' ')}`)
  const r = spawnSync(command === 'node' ? process.execPath : command, args, {
    cwd: wt,
    encoding: 'utf8',
    env: otherTreeEnv(),
    stdio: show ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    maxBuffer: 256 * 1024 * 1024,
  })
  if (!show && log) {
    mkdirSync(path.dirname(log), { recursive: true })
    writeFileSync(log, `${r.stdout ?? ''}${r.stderr ?? ''}`, { flag: 'a' })
  }
  if (r.status !== 0) {
    const tail = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim().split('\n').slice(-15)
    throw new Error(
      `${command} ${args.join(' ')} failed (exit ${r.status ?? r.signal})${tail.length && !show ? `:\n${tail.join('\n')}` : ''}`
    )
  }
}

/** The Biome the workbench has, for a tree that has a `biome.json`; null when either is missing. */
function workbenchFormatter(wt) {
  const bin = path.join(WORKBENCH, 'node_modules', '.bin', 'biome')
  if (!existsSync(bin) || !existsSync(path.join(wt, 'biome.json'))) return null
  return { bin }
}

/** Format the files the rename changed (against the release's tree) as `lint:fix` would. */
function formatChanged(wt, releaseTree, io) {
  const formatter = workbenchFormatter(wt)
  if (!formatter) {
    io.log('  no Biome to format with here: the install phase runs `pnpm lint:fix`')
    return 0
  }
  const changed = gitOut(wt, [
    'diff-index',
    '--cached',
    '--name-only',
    '--diff-filter=AM',
    '-z',
    releaseTree,
  ])
    .split('\0')
    .filter(Boolean)
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'rf-replant-format-'))
  try {
    const links = new Set(
      gitOut(wt, ['ls-files', '-s', '-z'])
        .split('\0')
        .filter(l => l.startsWith('120000 '))
        .map(l => l.slice(l.indexOf('\t') + 1))
    )
    // Biome's own configuration is left out: `biomeFormatter` stages it at `.rendered/biome.json`,
    // which Biome 2 reads as a second root configuration and then formats nothing at all.
    const files = new Map(
      changed
        .filter(rel => !links.has(rel) && path.posix.basename(rel) !== 'biome.json')
        .map(rel => [rel, readFileSync(path.join(wt, rel), 'utf8')])
    )
    const out = biomeFormatter(wt, scratch, formatter)(files, 'rename')
    let n = 0
    for (const [rel, text] of out) {
      if (text === files.get(rel)) continue
      writeFileSync(containedPath(wt, rel), text)
      n += 1
    }
    return n
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

/** Commit the index (`allowEmpty` to record a phase that changed nothing); the commit's hash. */
function commit(wt, message, { allowEmpty = false } = {}) {
  gitOut(wt, ['commit', '--no-verify', '-q', ...(allowEmpty ? ['--allow-empty'] : []), '-F', '-'], {
    input: message,
  })
  return gitOut(wt, ['rev-parse', 'HEAD']).trim()
}

/** The plant phase: the release, renamed, formatted, stamped, locked, verified, committed. */
function plantPhase(ctx) {
  const { wt, state, stage, names, io } = ctx
  const save = step => {
    setPhase(state, 'plant', { state: 'doing', step })
    writeState(state)
  }
  // Anything a stopped run left is ours and deterministic: start the phase from an empty tree.
  clearWorktree(wt, ctx.guard)
  save('start')
  writeRelease(stage, wt)
  gitOut(wt, ['read-tree', '--empty'])
  gitOut(wt, ['add', '-f', '--pathspec-from-file=-', '--pathspec-file-nul'], {
    input: `${stage.files.join('\0')}\0`,
    env: { GIT_LITERAL_PATHSPECS: '1' },
  })
  const written = gitOut(wt, ['write-tree']).trim()
  if (written !== state.release.tree) {
    throw new Error(
      `the worktree's tree is ${written.slice(0, 12)}, not the release's ${state.release.tree.slice(0, 12)}: the files did not land as git stores them (core.autocrlf or core.symlinks in this repository's config?)`
    )
  }
  if (!git(wt, ['check-ignore', '-q', '.upgrade/state.json']).ok) {
    throw new Error(
      "the release's .gitignore does not ignore .upgrade/, where the replant keeps its state"
    )
  }
  save('tree')
  checkpoint('tree')

  const log = path.join(stateDirOf(wt, state.release.version), 'rename.log')
  rmSync(log, { force: true })
  run(
    wt,
    'node',
    [
      'packages/kit-tools/bin/rename.mjs',
      names.slug,
      names.display,
      '--domain',
      names.domain,
      '--force',
      '--skip-install',
    ],
    { log, io }
  )
  addAll(wt)
  io.log(`  the rename's report: ${path.relative(wt, log)}`)
  save('rename')
  checkpoint('rename')

  const formatted = formatChanged(wt, state.release.tree, io)
  addAll(wt)
  if (formatted) io.log(`  formatted ${formatted} file(s) the rename changed`)
  save('format')
  checkpoint('format')

  const prov = path.join(wt, '.rocketflare.json')
  writeFileSync(
    prov,
    stampProvenance(readFileSync(prov, 'utf8'), {
      commit: state.release.commit,
      replanted: replantedRecord({ from: state.copy.pin, at: state.at, names }),
    })
  )
  if (writesLock(state))
    run(wt, 'node', ['packages/kit-tools/bin/rename.mjs', '--lock'], { log, io })
  addAll(wt)
  save('provenance')
  checkpoint('provenance')

  const verified = verifyTree(wt)
  if (verified.status !== 'clean') {
    throw new Error(
      `kit:verify does not find the planted tree clean (${verified.status}${verified.error ? `: ${verified.error}` : ''})`
    )
  }
  save('verify')
  checkpoint('verify')

  const sha = commit(
    wt,
    phaseMessage(
      state,
      'plant',
      `Replant: the ${state.release.version} tree, as ${names.display}`,
      `The kit's ${state.release.version} release (${state.release.commit.slice(0, 12)}), renamed to this app's names (${names.slug}, ${names.domain}), with its lock as born and the replanted record. Nothing of the app's own work yet: it is carried in the commits after this one.`
    )
  )
  checkpoint('commit')
  setPhase(state, 'plant', { state: 'done', commit: sha })
  state.head = sha
  writeState(state)
  io.log(`✔ plant: ${sha.slice(0, 12)}, the ${state.release.version} tree as ${names.display}`)
}

/** Back to the last commit, when a later phase stopped part way. */
function resetToHead(wt, guard) {
  assertWorktree(wt, guard)
  gitOut(wt, ['reset', '-q', '--hard', 'HEAD'])
  gitOut(wt, ['clean', '-fdq', '-e', '.upgrade'])
}

/** The install phase: pnpm install (when asked), the plugin surface, lint:fix, the lock, a commit. */
function installPhase(ctx, { install }) {
  const { wt, state, io } = ctx
  const phase = phaseOf(state, 'install')
  if (phase.state === 'doing' || git(wt, ['status', '--porcelain']).out.trim() !== '') {
    resetToHead(wt, ctx.guard)
  }
  setPhase(state, 'install', { state: 'doing' })
  writeState(state)
  const log = path.join(stateDirOf(wt, state.release.version), 'install.log')
  if (install) run(wt, 'pnpm', ['install', '--no-frozen-lockfile'], { io, show: true })
  checkpoint('install')
  run(wt, 'node', ['packages/kit-tools/bin/plugin-api-doc.mjs'], { log, io })
  const scripts = JSON.parse(readFileSync(path.join(wt, 'package.json'), 'utf8')).scripts ?? {}
  if (scripts['lint:fix']) run(wt, 'pnpm', ['lint:fix'], { log, io })
  // A release before 1.6.0 keeps a lock: its rename writes it last, once the copy is installed,
  // generated and formatted.
  if (writesLock(state)) {
    rmSync(path.join(wt, '.rocketflare.lock.json'), { force: true })
    run(wt, 'node', ['packages/kit-tools/bin/rename.mjs', '--lock'], { log, io })
  }
  addAll(wt)
  const sha = commit(
    wt,
    phaseMessage(
      state,
      'install',
      'Replant: installed',
      "The lockfile for this app's package names, the plugin surface generated from the renamed source, and (before 1.6.0) the lock written again once installed, as the rename does."
    ),
    { allowEmpty: true }
  )
  setPhase(state, 'install', { state: 'done', commit: sha })
  state.head = sha
  writeState(state)
  io.log(`✔ install: ${sha.slice(0, 12)}`)
}

/**
 * The examples phase: `examples remove` for the examples the copy did not have, and `examples add`
 * for the ones it kept that the release ships only for copying (`copyFrom`), so they stay the
 * app's own domains. One commit.
 */
function examplesPhase(ctx) {
  const { wt, state, io } = ctx
  const phase = phaseOf(state, 'examples')
  const ids = phase.remove ?? []
  const adds = phase.add ?? []
  if (ids.length === 0 && adds.length === 0) {
    setPhase(state, 'examples', { state: 'done', remove: [], add: [] })
    writeState(state)
    io.log('✔ examples: the copy has every example 1.x brings; nothing removed or added')
    return
  }
  if (phase.state === 'doing' || git(wt, ['status', '--porcelain']).out.trim() !== '') {
    resetToHead(wt, ctx.guard)
  }
  setPhase(state, 'examples', { state: 'doing', remove: ids, add: adds })
  writeState(state)
  const log = path.join(stateDirOf(wt, state.release.version), 'examples.log')
  const examples = 'packages/kit-tools/bin/examples.mjs'
  if (ids.length) run(wt, 'node', [examples, 'remove', ...ids, '--apply'], { log, io })
  if (adds.length) {
    run(
      wt,
      'node',
      [examples, 'add', ...adds, '--apply', ...(ids.length ? ['--allow-dirty'] : [])],
      {
        log,
        io,
      }
    )
  }
  checkpoint('examples')
  addAll(wt)
  const did = [
    ...(ids.length ? [`remove the examples this app did not have (${ids.join(', ')})`] : []),
    ...(adds.length ? [`add the examples this app kept (${adds.join(', ')})`] : []),
  ]
  const sha = commit(
    wt,
    phaseMessage(
      state,
      'examples',
      `Replant: ${did.join('; ')}`,
      "The app's 0.x tree is the measure: an example it did not have is removed, and one it kept that 1.x ships only for copying is copied in as the app's own domain. Their tables are the migrations' business: the app's own migrations are carried whole."
    ),
    { allowEmpty: true }
  )
  setPhase(state, 'examples', { state: 'done', commit: sha, remove: ids, add: adds })
  state.head = sha
  writeState(state)
  const told = [
    ...(ids.length ? [`removed ${ids.join(', ')}`] : []),
    ...(adds.length ? [`added ${adds.join(', ')}`] : []),
  ]
  io.log(`✔ examples: ${sha.slice(0, 12)}, ${told.join('; ')}`)
}

/** Make the branch and its worktree, or find them; the worktree's path. */
function ensureWorktree(run_, copy, options) {
  const { existing } = run_
  const wt = run_.worktree
  if (!existing.tip) {
    gitOut(copy.root, [
      'worktree',
      'add',
      '-q',
      '--no-checkout',
      '-b',
      options.branch,
      wt,
      copy.tip,
    ])
    return wt
  }
  if (existing.registered && !existing.registered.prunable) return wt
  // The branch is there without its worktree (a run stopped inside `worktree add`, or the worktree
  // was deleted by hand): add it back, forcing only over this path's own stale registration.
  gitOut(copy.root, [
    'worktree',
    'add',
    '-q',
    ...(existing.registered?.prunable ? ['-f'] : []),
    ...(existing.planted ? [] : ['--no-checkout']),
    wt,
    options.branch,
  ])
  return wt
}

/** The command that runs this plant again, with the options it was given. */
function rerun(options, copyRoot, wt) {
  const args = ['plant', copyRoot, '--apply']
  if (options.kit !== WORKBENCH) args.push('--kit', options.kit)
  if (options.to !== defaultRelease(options.kit)) args.push('--to', options.to)
  if (options.branch !== branchFor(options.to)) args.push('--branch', options.branch)
  if (realish(wt) !== realish(defaultWorktree(copyRoot))) args.push('--worktree', wt)
  if (options.main !== 'main') args.push('--main', options.main)
  return ['node', path.join(WORKBENCH, 'scripts/replant.mjs'), ...args].map(quote).join(' ')
}

/** The plan, as lines. */
function planLines(run_, options) {
  const { copy, names, release, stage, existing, examples } = run_
  const pin = copy.provenance.version
  const lines = [
    `Replant ${copy.root} (${names.display}, on ${pin}) onto ${options.to} (${release.commit.slice(0, 12)})`,
    '',
    existing.tip
      ? `  1. resume ${options.branch} (${existing.planted ? 'planted' : 'not planted yet'}) in ${run_.worktree}`
      : `  1. branch ${options.branch} from ${copy.main} at ${copy.tip.slice(0, 12)}, in a new worktree ${run_.worktree}`,
    `  2. the ${options.to} tree (${stage.files.length} files), renamed to ${names.slug} ("${names.display}", ${names.domain}),`,
    '     formatted, the lock as born, and the provenance file given',
    `     "replanted": ${JSON.stringify(replantedRecord({ from: pin, at: today(), names }))}: one commit`,
    '  3. install: pnpm install, the plugin surface, lint:fix, the lock again: one commit',
    `     (${options.install ? '--install: run here' : 'needs --install, or `pnpm install` run in the worktree first'})`,
    examples.remove.length || examples.add.length
      ? `  4. ${[
          ...(examples.remove.length
            ? [`remove the examples the copy does not have: ${examples.remove.join(', ')}`]
            : []),
          ...(examples.add.length
            ? [`add the examples the copy kept: ${examples.add.join(', ')}`]
            : []),
        ].join('; ')}: one commit`
      : '  4. no example to remove or add: the copy has every one 1.x brings',
    `  5. place the rf-replant skill in the worktree (${SKILL_DIR}), never committed: the repository's`,
    '     info/exclude ignores it, and `finish` removes both',
    '',
    `Undo, at any point: ${undoCommand({ copyRoot: copy.root, worktree: run_.worktree, branch: options.branch })}`,
  ]
  return lines
}

/** The state to carry on with: the file, else rebuilt from history, else new. */
function loadState(run_, options, wt) {
  const { copy, release, names, existing } = run_
  const read = readState(wt, options.to)
  if (read.problem) throw new Error(read.problem)
  let state = read.state ?? null
  if (state && state.release.commit !== release.commit) {
    throw new Error(
      `release ${options.to} is ${release.commit.slice(0, 12)} now, but this replant started from ${state.release.commit.slice(0, 12)}: the tag moved`
    )
  }
  const history = existing.planted ? existing.history : null
  if (!state) {
    const base = history?.base ?? existing.tip ?? copy.tip
    const baseProv = provenanceAt(copy.root, base) ?? copy.provenance
    state = newState({
      release,
      workbench: WORKBENCH,
      copy: {
        root: copy.root,
        main: copy.main,
        base,
        pin: history?.from ?? baseProv.version,
        app: { slug: names.slug, display: names.display, domain: names.domain },
      },
      branch: options.branch,
      worktree: wt,
      at: history ? atOfPlanted(wt) : today(),
    })
    state.rebuilt = history ? 'the state file was missing: rebuilt from the commit trailers' : false
    const settle = history
      ? examplesToRemove(run_.stage.kitManifest, { ...copy, provenance: baseProv }, base)
      : run_.examples
    setPhase(state, 'examples', { state: 'todo', remove: settle.remove, add: settle.add })
  }
  state.workbench = WORKBENCH
  if (history) reconcile(state, history, gitOut(wt, ['rev-parse', 'HEAD']).trim())
  // A state `status` rebuilt does not know which examples to remove or add: the same rule, at the
  // base.
  const examples = phaseOf(state, 'examples')
  if (
    examples.state !== 'done' &&
    (!Array.isArray(examples.remove) || !Array.isArray(examples.add))
  ) {
    const baseProv = provenanceAt(copy.root, state.copy.base) ?? copy.provenance
    const settle = examplesToRemove(
      run_.stage.kitManifest,
      { ...copy, provenance: baseProv },
      state.copy.base
    )
    examples.remove = settle.remove
    examples.add = settle.add
  }
  return state
}

/** The `replanted.at` the planted tree records (so a resumed run keeps the plant's date). */
function atOfPlanted(wt) {
  try {
    return JSON.parse(readFileSync(path.join(wt, '.rocketflare.json'), 'utf8')).replanted.at
  } catch {
    return today()
  }
}

/**
 * Plant (`apply`) or print the plan. `{ exitCode, worktree? }`. Every check runs first; with
 * `apply`, a failure after the first write leaves the state where `plant` resumes it.
 */
export function plant(options, io = consoleIo()) {
  const run_ = runChecks(options)
  try {
    if (!printResults(run_, io)) {
      io.warn('\nNothing was written.')
      return { exitCode: EXIT.refused }
    }
    io.log('')
    for (const line of planLines(run_, options)) io.log(line)
    if (!options.apply) {
      io.log('\nNothing was written. `--apply` plants it.')
      return { exitCode: EXIT.ok }
    }
    io.log('')
    return apply(run_, options, io)
  } finally {
    dropStage(run_.stage?.dir)
  }
}

function apply(run_, options, io) {
  const { copy, names } = run_
  const wt = ensureWorktree(run_, copy, options)
  checkpoint('branch')
  const guard = { copyRoot: copy.root, branch: options.branch }
  const undo = undoCommand({ copyRoot: copy.root, worktree: wt, branch: options.branch })
  let state
  try {
    state = loadState(run_, options, wt)
  } catch (err) {
    io.warn(`✖ ${err.message}`, `Nothing more was written. Undo: ${undo}`)
    return { exitCode: EXIT.refused, worktree: wt }
  }
  writeState(state)
  checkpoint('state')
  const ctx = { wt, state, stage: run_.stage, names, io, guard }
  let skill = null
  try {
    if (phaseOf(state, 'plant').state !== 'done') plantPhase(ctx)
    else io.log(`✔ plant: ${phaseOf(state, 'plant').commit.slice(0, 12)} (already done)`)
    // The loop's skill, for a session opened in the worktree: placed once the tree is planted.
    skill = placeSkill(wt, WORKBENCH)
    if (phaseOf(state, 'install').state !== 'done') {
      if (!options.install && !installed(wt)) {
        io.log(
          '',
          'Next, install the planted app, then run plant again to finish (the install commit and the examples):',
          `  cd ${quote(wt)} && pnpm install`,
          `  ${rerun(options, copy.root, wt)}`,
          `or, to have plant run the install itself: ${rerun(options, copy.root, wt)} --install`,
          '',
          `State: ${path.relative(wt, path.join(stateDirOf(wt, state.release.version), 'state.json'))} in the worktree. Undo: ${undo}`
        )
        return { exitCode: EXIT.ok, worktree: wt }
      }
      installPhase(ctx, { install: options.install })
    } else io.log(`✔ install: ${phaseOf(state, 'install').commit.slice(0, 12)} (already done)`)
    if (phaseOf(state, 'examples').state !== 'done') examplesPhase(ctx)
  } catch (err) {
    const phase = state.phases.find(p => p.state === 'doing')
    if (phase) {
      phase.error = err.message
      writeState(state)
    }
    io.warn(`✖ ${err.message}`)
    io.warn(`Run plant again to resume, or undo: ${undo}`)
    return { exitCode: EXIT.refused, worktree: wt }
  }
  io.log(
    '',
    `Planted: ${options.branch} in ${wt}. The copy's checkout and its branches are as they were; nothing was pushed.`,
    ...(skill
      ? [
          `The rf-replant skill is placed in the worktree (${SKILL_DIR}), ignored through the repository's info/exclude and never committed; \`finish\` removes it.`,
        ]
      : []),
    `Next: the carries (node ${quote(path.join(WORKBENCH, 'scripts/replant.mjs'))} carry ${quote(wt)}), then \`next\` for each step after.`,
    `Undo: ${undo}`
  )
  return { exitCode: EXIT.ok, worktree: wt }
}

export function main(argv, io = consoleIo()) {
  const parsed = parseArgs(argv, {
    values: COPY_OPTIONS.values,
    flags: [...COPY_OPTIONS.flags, 'apply', 'install'],
  })
  if (parsed.error) {
    io.warn(`replant plant: ${parsed.error}\n\n${USAGE}`)
    return EXIT.usage
  }
  if (parsed.flags.help) {
    io.log(USAGE)
    return EXIT.ok
  }
  if (parsed.positional.length !== 1) {
    io.warn(`replant plant: name one copy\n\n${USAGE}`)
    return EXIT.usage
  }
  const options = {
    ...copyOptions(parsed),
    apply: Boolean(parsed.flags.apply),
    install: Boolean(parsed.flags.install),
  }
  return plant(options, io).exitCode
}

/** True when the planted release keeps a lock (1.0–1.5): its rename's `--lock` writes it. */
function writesLock(state) {
  return compareVersions(state.release.version, '1.6.0') < 0
}
