/**
 * `replant check <copy>`: phase 0, the preconditions, each a line and each refusal with its way
 * out. Writes nothing (a URL's mirror in the workbench excepted); `plant` runs the same checks
 * before its first write.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { exampleIdsOf } from '../../packages/kit-tools/src/plugins/internal/units.mjs'
import { compareVersions } from '../lib/replant.mjs'
import {
  appNames,
  atLeast,
  branchFor,
  consoleIo,
  DEFAULT_RELEASE,
  defaultRelease,
  defaultWorktree,
  EXIT,
  FIRST_PIN,
  git,
  isWithin,
  parseArgs,
  readCopy,
  realish,
  resolveCommit,
  undoCommand,
  upgradeInFlight,
  WORKBENCH,
  worktrees,
} from './common.mjs'
import { copiedExampleKept } from './example-homes.mjs'
import { dropStage, openRelease, stageRelease } from './release.mjs'
import { stateFromHistory } from './state.mjs'

export const USAGE = `usage: node scripts/replant.mjs check <copy> [--to <version>] [--kit <repo>]
                                     [--branch <name>] [--worktree <path>] [--main <branch>]

Phase 0 of the replant: every precondition, each with its way out. Writes nothing.

  <copy>             the 0.x app's checkout (its repository's top level)
  --to <version>     the release to replant onto (default: the kit's newest 1.x release up to
                     this workbench's own, ${DEFAULT_RELEASE} here)
  --kit <repo>       the kit repository holding that release's tag: a folder (a kit checkout or a
                     mirror) or a URL, mirrored into this checkout's .upgrade/replant/
                     (default: this kit checkout)
  --branch <name>    the replant branch (default replant/<version>)
  --worktree <path>  where the replant worktree goes (default beside the copy: <copy>-replant)
  --main <branch>    the copy's branch the replant starts from (default main)
  --no-fetch         use a URL's mirror as it is

Exit 0 when the copy may be planted (or already is: then \`status\` and \`plant\` resume),
1 when a check refuses, 2 on a usage error.`

/** The options every replant command that reads a copy takes. */
export const COPY_OPTIONS = Object.freeze({
  values: ['to', 'kit', 'branch', 'worktree', 'main', 'work-dir'],
  flags: ['no-fetch'],
})

/** The options object from parsed arguments. */
export function copyOptions(parsed) {
  const kit = parsed.values.kit ? realishOrUrl(parsed.values.kit) : WORKBENCH
  const to = parsed.values.to ?? defaultRelease(kit)
  return {
    copy: parsed.positional[0],
    to,
    kit,
    branch: parsed.values.branch ?? branchFor(to),
    worktree: parsed.values.worktree ?? null,
    main: parsed.values.main ?? 'main',
    workDir: parsed.values['work-dir'] ?? undefined,
    fetch: !parsed.flags['no-fetch'],
  }
}

const realishOrUrl = v => (/^[a-z][a-z0-9+.-]*:\/\/|^[^/]+@[^:]+:/i.test(v) ? v : realish(v))

/**
 * What already exists of the replant: `{ tip, ours, planted, history, worktree, registered }`.
 * `ours` when the branch is a replant (it has a plant commit) or holds nothing beyond main's
 * history (a run stopped before its first commit).
 */
export function existingReplant(copy, branch) {
  const tip = resolveCommit(copy.root, `refs/heads/${branch}`)
  const registered = worktrees(copy.root).find(w => w.branch === branch) ?? null
  if (!tip) return { tip: null, ours: false, planted: false, history: null, registered }
  const history = stateFromHistory(copy.root, `refs/heads/${branch}`)
  const inMain =
    copy.tip && git(copy.root, ['merge-base', '--is-ancestor', tip, copy.tip]).ok === true
  return { tip, ours: Boolean(history) || inMain, planted: Boolean(history), history, registered }
}

/**
 * What the examples phase does with each example the release names (`exampleIdsOf`, the kept ones
 * excepted), by whether the copy's `main` records its surface with its anchor present:
 * `remove`, one the release's tree carries that the copy does not have; `add`, one the release
 * ships for copying (`copyFrom`, not in its tree) that the copy has, so the replanted app keeps it
 * as its own domain. `{ remove, keep, add }`, ids in the release's order.
 */
export function examplesToRemove(releaseManifest, copy, ref) {
  const ids = exampleIdsOf(releaseManifest)
  const mine = new Map((copy.provenance?.data?.surfaces ?? []).map(s => [s.id, s]))
  const remove = []
  const keep = []
  const add = []
  /** Whether the copy's `main` holds the anchor of its own record of surface `id`. */
  const has = id => {
    const anchor = mine.get(id)?.anchor
    return typeof anchor === 'string' && git(copy.root, ['cat-file', '-e', `${ref}:${anchor}`]).ok
  }
  for (const s of releaseManifest.surfaces ?? []) {
    if (!ids.has(s.id) || s.remove?.keep) continue
    if (typeof s.copyFrom === 'string') {
      // An example the copy kept under the surfaces this one `replaces` (the three
      // `example-agent-*` agents, now the `example-agents` domain) is kept as this one.
      if (copiedExampleKept(s, has)) add.push(s.id)
    } else (has(s.id) ? keep : remove).push(s.id)
  }
  return { remove, keep, add }
}

/**
 * The remote branch the copy's `main` follows (its upstream, else `origin/<main>`) and how far the
 * two are apart: `{ ref, ahead, behind }`, or null when there is none. Read from the refs as they
 * are (no fetch): a main behind it would replant a stale tree, which is what a checkout used only
 * for PRs usually has.
 */
function remoteOfMain(copy) {
  const up = git(copy.root, [
    'rev-parse',
    '--abbrev-ref',
    '--symbolic-full-name',
    `${copy.main}@{upstream}`,
  ])
  const ref = up.ok && up.out.trim() ? up.out.trim() : `origin/${copy.main}`
  if (!resolveCommit(copy.root, `refs/remotes/${ref}`)) return null
  const counts = git(copy.root, [
    'rev-list',
    '--left-right',
    '--count',
    `refs/heads/${copy.main}...refs/remotes/${ref}`,
  ])
  if (!counts.ok) return null
  const [ahead, behind] = counts.out.trim().split(/\s+/).map(Number)
  return { ref, ahead, behind }
}

/**
 * Every check, in order: `{ results: [{ id, ok, text, ways }], notes, copy, names, release, stage,
 * existing, worktree, examples }`. A failed result refuses. `stage` (the release written out and
 * verified) is kept for the caller, which must `dropStage(stage.dir)`; it is null when a check
 * failed first.
 */
export function runChecks(options) {
  const results = []
  const notes = []
  const pass = (id, text) => results.push({ id, ok: true, text, ways: [] })
  const fail = (id, text, ways = []) => results.push({ id, ok: false, text, ways })
  const out = { results, notes, copy: null, names: null, release: null, stage: null }
  const done = () => out

  if (!options.copy) {
    fail('repository', 'no copy named')
    return done()
  }
  const copy = readCopy(options.copy, { main: options.main })
  out.copy = copy
  if (copy.problem) {
    fail('repository', copy.problem, ['name the copy’s checkout, the top level of its repository'])
    return done()
  }
  pass(
    'repository',
    `${copy.root} is a git repository; ${copy.main} is at ${copy.tip.slice(0, 12)}`
  )
  const remote = remoteOfMain(copy)
  if (remote && remote.behind > 0 && remote.ahead === 0) {
    const n = remote.behind
    const slash = remote.ref.indexOf('/')
    fail('fresh', `${copy.main} is ${n} commit${n === 1 ? '' : 's'} behind ${remote.ref}`, [
      `the replant would start from the stale ${copy.main}: bring it up to date, then check again`,
      copy.head === copy.main
        ? `git -C ${copy.root} pull --ff-only`
        : `git -C ${copy.root} fetch ${remote.ref.slice(0, slash)} ${remote.ref.slice(slash + 1)}:${copy.main}   (moves only the branch; the checkout is untouched)`,
    ])
    return done()
  }
  if (remote && remote.ahead > 0) {
    notes.push(
      `${copy.main} and ${remote.ref} differ (${remote.ahead} ahead, ${remote.behind} behind): the replant starts from the local ${copy.main}`
    )
  }
  if (copy.head !== copy.main) {
    notes.push(
      `the checkout has ${copy.head ?? 'a detached HEAD'} out; the replant starts from ${copy.main}, and a 0.x branch not merged into it is not carried`
    )
  }
  const prov = copy.provenance
  if (!prov) {
    fail('provenance', `${copy.main} has no provenance file (a .<name>.json with a kit block)`, [
      'this is not a copy of the kit, or its provenance file was deleted: restore it from history',
    ])
    return done()
  }
  pass('provenance', `${prov.name} on ${copy.main}`)
  if (prov.isKit) {
    fail('copy', 'this is the kit itself (its provenance file has `app: null`): nothing to replant')
    return done()
  }
  if (prov.data.replanted) {
    fail(
      'copy',
      `this app was already replanted (from ${prov.data.replanted.from ?? '?'} on ${prov.data.replanted.at ?? '?'})`,
      ['it upgrades with `pnpm kit:upgrade` from here on']
    )
    return done()
  }
  if (prov.version && compareVersions(prov.version, '1.0.0') >= 0) {
    fail('copy', `this app is on ${prov.version}: it upgrades with \`pnpm kit:upgrade\``)
    return done()
  }
  pass('copy', `a 0.x copy, ${prov.data.app?.slug ?? '?'}`)
  if (!atLeast(prov.version, FIRST_PIN)) {
    fail('pin', `${copy.main} is on ${prov.version ?? 'an unknown release'}, below ${FIRST_PIN}`, [
      `upgrade within 0.x first with the app's own upgrader on ${copy.main}: \`pnpm kit:upgrade --apply\` aims a 0.x app at the newest 0.x release; then merge it`,
      `a replant starts from ${FIRST_PIN} or later, whose migrations are 1.x's`,
    ])
  } else pass('pin', `${copy.main} is on ${prov.version}`)
  const named = appNames(prov.data.app)
  if (named.problem) fail('names', named.problem, [`fix the \`app\` block in ${prov.name}`])
  else {
    out.names = named.names
    pass(
      'names',
      `slug ${named.names.slug}, display "${named.names.display}", domain ${named.names.domain}`
    )
  }
  const status = git(copy.root, ['status', '--porcelain', '--untracked-files=normal'])
  if (!status.ok || status.out.trim() !== '') {
    const lines = status.out.trim().split('\n').filter(Boolean)
    fail('clean', 'the checkout has uncommitted changes', [
      ...lines.slice(0, 8).map(l => `  ${l}`),
      'commit or stash them; the replant reads main, but a clean tree keeps its starting point plain',
    ])
  } else pass('clean', 'the checkout is clean')
  const inFlight = upgradeInFlight(copy.root, prov.version)
  const abandon =
    "abandon it by deleting those `.upgrade/work/<release>` folders (the upgrader's git-ignored scratch) and the branch it was on"
  if (inFlight.length && copy.head && copy.head !== copy.main) {
    // The plan is on the branch checked out, not on main: the replant reads main and never carries
    // that branch, so the upgrade is not lost by planting, only left out.
    notes.push(
      `a 0.x upgrade is not finished on ${copy.head} (${inFlight.join('; ')}); the replant starts from ${copy.main} and leaves it out: to keep it, finish it (\`pnpm kit:upgrade --continue\`) and merge it into ${copy.main} first, else ${abandon}`
    )
    pass('upgrade', `no 0.x upgrade in flight on ${copy.main}`)
  } else if (inFlight.length) {
    fail('upgrade', 'a 0.x upgrade is not finished', [
      ...inFlight.map(l => `  ${l}`),
      `finish it (\`pnpm kit:upgrade --continue\`) and merge it into ${copy.main}, or ${abandon}`,
    ])
  } else pass('upgrade', 'no 0.x upgrade in flight')
  const ident = git(copy.root, ['var', 'GIT_COMMITTER_IDENT'])
  if (!ident.ok) {
    fail('identity', 'git has no identity to commit with in this repository', [
      'git config user.name "…" && git config user.email "…"',
    ])
  } else pass('identity', 'git can commit here')

  // The replant branch and its worktree.
  const existing = existingReplant(copy, options.branch)
  out.existing = existing
  const wanted = realish(
    options.worktree ?? existing.registered?.path ?? defaultWorktree(copy.root)
  )
  out.worktree = existing.registered?.path ?? wanted
  if (existing.tip && !existing.ours) {
    fail('branch', `${options.branch} exists and is not a replant of this copy`, [
      'pick another name with --branch, or delete it if it is a leftover',
    ])
  } else if (existing.tip) {
    pass(
      'branch',
      `${options.branch} exists${existing.planted ? ` (planted in ${existing.history.plant.slice(0, 12)})` : ' (not planted yet)'}: \`plant\` resumes it, \`status\` shows where it stands`
    )
  } else pass('branch', `${options.branch} is free`)
  const where = out.worktree
  if (existing.registered && options.worktree && realish(options.worktree) !== where) {
    notes.push(`${options.branch} already has its worktree at ${where}; that one is used`)
  }
  if (isWithin(where, copy.root) || isWithin(copy.root, where)) {
    fail('worktree', `${where} is inside the copy's checkout, or holds it`, [
      'the replant worktree goes beside the copy: --worktree <copy>-replant',
    ])
  } else if (isWithin(where, WORKBENCH) || isWithin(WORKBENCH, where)) {
    fail('worktree', `${where} is inside the kit checkout, or holds it`, [
      'put the replant worktree beside the copy',
    ])
  } else if (
    !existing.registered &&
    existsSync(where) &&
    (() => {
      try {
        return readdirSync(where).length > 0
      } catch {
        return true
      }
    })()
  ) {
    fail('worktree', `${where} exists and is not empty`, [
      'name an empty or new folder with --worktree',
    ])
  } else if (existing.registered?.prunable) {
    pass('worktree', `${where} is registered but missing: \`plant\` adds it again`)
  } else pass('worktree', existing.registered ? `${where} (the replant's)` : `${where} is free`)

  // The release.
  const release = openRelease({
    kit: options.kit,
    version: options.to,
    workDir: options.workDir,
    fetch: options.fetch,
  })
  if (release.problem) {
    fail('release', release.problem, [
      `clone the kit at the release: git clone --branch ${options.to} <kit repository>, and run this from it or pass --kit`,
    ])
    return done()
  }
  out.release = release
  if (existing.history?.release.commit && existing.history.release.commit !== release.commit) {
    fail(
      'release',
      `release ${options.to} is ${release.commit.slice(0, 12)} in ${options.kit}, but the replant was planted from ${existing.history.release.commit.slice(0, 12)}: the tag moved`,
      [
        'a release tag never moves; ask the kit’s maintainers which commit is the release',
        `or start again: ${undoCommand({ copyRoot: copy.root, worktree: out.worktree, branch: options.branch })}`,
      ]
    )
    return done()
  }
  const stage = stageRelease(release)
  if (stage.problems.length) {
    fail('release', `release ${options.to} may not be planted`, stage.problems.slice(0, 20))
    return done()
  }
  out.stage = stage
  pass(
    'release',
    `${options.to} is ${release.commit.slice(0, 12)}: ${stage.files.length} files, every kit package as its release.json lists`
  )
  const nvmrc = path.join(stage.dir, '.nvmrc')
  if (existsSync(nvmrc)) {
    const want = Number(readFileSync(nvmrc, 'utf8').trim().replace(/^v/, '').split('.')[0])
    const have = Number(process.versions.node.split('.')[0])
    if (want && have !== want) {
      notes.push(
        `the release runs on Node ${want}; this is Node ${have} (install and gate with ${want})`
      )
    }
  }
  const examples = examplesToRemove(stage.kitManifest, copy, copy.tip)
  out.examples = examples
  if (examples.remove.length) {
    notes.push(
      `examples the copy does not have, removed after the install: ${examples.remove.join(', ')}`
    )
  }
  if (examples.add.length) {
    notes.push(
      `examples the copy kept, added after the install as its own domains: ${examples.add.join(', ')}`
    )
  }
  return done()
}

/** Print a run's results; returns true when none failed. */
export function printResults(run, io) {
  for (const r of run.results) {
    ;(r.ok ? io.log : io.warn)(`${r.ok ? '✔' : '✖'} ${r.id}: ${r.text}`)
    for (const w of r.ways) io.warn(`    ${w}`)
  }
  for (const n of run.notes) io.log(`note: ${n}`)
  return run.results.every(r => r.ok)
}

export function main(argv, io = consoleIo()) {
  const parsed = parseArgs(argv, COPY_OPTIONS)
  if (parsed.error) {
    io.warn(`replant check: ${parsed.error}\n\n${USAGE}`)
    return EXIT.usage
  }
  if (parsed.flags.help) {
    io.log(USAGE)
    return EXIT.ok
  }
  if (parsed.positional.length !== 1) {
    io.warn(`replant check: name one copy\n\n${USAGE}`)
    return EXIT.usage
  }
  const run = runChecks(copyOptions(parsed))
  try {
    const ok = printResults(run, io)
    io.log(ok ? '\nThe copy may be planted. Nothing was written.' : '\nNothing was written.')
    return ok ? EXIT.ok : EXIT.refused
  } finally {
    dropStage(run.stage?.dir)
  }
}
