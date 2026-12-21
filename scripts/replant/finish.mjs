/**
 * `replant finish <worktree> [--apply]`: the end of the item loop. Without `--apply`, what it
 * would do. With it:
 *
 * 1. Refuse while any item is `todo` or `doing`, a deterministic step is not done, or the worktree
 *    has uncommitted changes.
 * 2. The acceptance a script can run, in the worktree: `pnpm install --frozen-lockfile`, the
 *    units' `public-functions.json` regenerated (committed on its own when it changed),
 *    `pnpm kit:verify`, and `pnpm gate` (`--no-gate` skips it and the report says so). The gate
 *    uses the worktree's own test database; its name is printed so it can be dropped by name.
 *    Before anything runs, the test database's host and port are printed, and a port `.env.test`
 *    takes from a variable the shell does not set refuses the run (`test-port.mjs`;
 *    `--allow-default-port` takes the default on purpose).
 *    The database step itself is never run: it needs a copy of production data, which is the
 *    person's.
 * 3. Write the replant report, `docs/app/replant-<version>.md` (`finish-lib.mjs`), and commit it as
 *    the `Replant-Phase: finish` commit.
 * 4. Remove the temporary skill and its `info/exclude` line, and print what the person does next:
 *    the review, the database step on a branch of production, staging, and the hand-over
 *    (`git merge -s ours`, printed, never run). Nothing is pushed.
 *
 * Kit repository only.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { otherTreeEnv } from '../lib/scratch-checkout.mjs'
import { commitCarrying, pendingCommit, readClosed } from './closed.mjs'
import { consoleIo, EXIT, git, gitOut, parseArgs, realish, TRAILER } from './common.mjs'
import { databaseSteps, handOverSteps, itemCommits, renderReport } from './finish-lib.mjs'
import { regenerateUnitDoors, UNIT_DOORS } from './next-done.mjs'
import { changedPaths, loadLoop, orderedOpen, pendingPhases, readInventory } from './next-lib.mjs'
import { removeSkill } from './next-skill.mjs'
import { STEP_SUBJECT } from './sort-context.mjs'
import { replantHistory, writeState } from './state.mjs'
import { ALLOW_DEFAULT_PORT, testPortCheck } from './test-port.mjs'

export const USAGE = `usage: node scripts/replant.mjs finish <worktree> [--apply] [--no-gate] [--allow-default-port]

The end of the item loop: refuses while an item is open; runs install, kit:verify and the gate in
the worktree; writes and commits the replant report (docs/app/replant-<version>.md); removes the
temporary skill; prints what the person does next. Never pushes, never touches a real database.

  --apply     run the checks, write the report, remove the skill (without: what it would do)
  --no-gate   skip \`pnpm gate\` (the report says it was not run)
  --allow-default-port  run the gate although apps/web/.env.test takes the test database's
              port from a variable (\${TEST_DB_PORT:-<port>}) this shell does not set: its
              default is meant. Without it, finish names the host and port first and refuses
              that case before it changes anything`

/** The worktree's root `package.json` `version`, or null when it cannot be read. */
function rootVersionOf(wt) {
  try {
    const v = JSON.parse(readFileSync(path.join(wt, 'package.json'), 'utf8')).version
    return typeof v === 'string' ? v : null
  } catch {
    return null
  }
}

/** The report's path in the worktree. */
export const reportPathOf = version => `docs/app/replant-${version}.md`

function run(wt, command, args) {
  const started = Date.now()
  const r = spawnSync(command, args, {
    cwd: wt,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    env: { ...otherTreeEnv(), FORCE_COLOR: '0' },
  })
  return {
    ok: r.status === 0,
    out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim(),
    seconds: Math.round((Date.now() - started) / 1000),
  }
}

/** The worktree's own test database name, as its gate derives it, or null. */
async function testDatabaseOf(wt) {
  const lib = path.join(wt, 'packages/kit-tools/src/gate/test-db.mjs')
  const envTest = path.join(wt, 'apps/web/.env.test')
  if (!existsSync(lib) || !existsSync(envTest)) return null
  try {
    const m = await import(pathToFileURL(lib).href)
    const base = m.envTestDatabaseName(readFileSync(envTest, 'utf8'))
    return base ? m.checkoutDatabaseName(base, realish(wt)) : null
  } catch {
    return null
  }
}

/** Why `finish` cannot run yet, or null. */
export async function finishProblem(state, wt) {
  const phases = await pendingPhases(state, wt, {
    planHasWrites: async () => false,
  })
  if (phases.length) return `the step ${phases[0].id} is not done: \`next\` shows it`
  const open = orderedOpen(state.items)
  if (open.length) {
    return `${open.length} item(s) still open (${open
      .slice(0, 6)
      .map(i => `${i.id} ${i.state}`)
      .join(
        ', '
      )}${open.length > 6 ? ', …' : ''}): close each with \`done\`, set it aside with \`done … --deferred\`, or leave it for the owner with \`done … --owner\``
  }
  const dirty = changedPaths(wt)
  if (dirty.length) return `uncommitted changes: ${dirty.slice(0, 6).join(', ')}`
  return null
}

export async function main(argv, io = consoleIo()) {
  const parsed = parseArgs(argv, { flags: ['apply', 'no-gate', ALLOW_DEFAULT_PORT] })
  if (parsed.error) {
    io.warn(`replant finish: ${parsed.error}\n\n${USAGE}`)
    return EXIT.usage
  }
  if (parsed.flags.help) {
    io.log(USAGE)
    return EXIT.ok
  }
  if (parsed.positional.length !== 1) {
    io.warn(`replant finish: name the replant worktree\n\n${USAGE}`)
    return EXIT.usage
  }
  const loaded = loadLoop(realish(parsed.positional[0]))
  if (loaded.problem) {
    io.warn(`replant finish: ${loaded.problem}`)
    return EXIT.refused
  }
  const { state, wt } = loaded
  const problem = await finishProblem(state, wt)
  writeState(state)
  if (problem) {
    io.warn(`replant finish: ${problem}`)
    return EXIT.refused
  }
  const version = state.release.version
  const report = reportPathOf(version)
  const gate = !parsed.flags['no-gate']
  // The gate's test database, named before anything runs; an unset port variable refuses here,
  // before the install, so a refusal leaves the worktree as it was.
  const port = gate
    ? testPortCheck(wt, {
        command: 'finish',
        allowDefault: Boolean(parsed.flags[ALLOW_DEFAULT_PORT]),
      })
    : { line: null, problem: null }
  if (port.line) io.log(port.line)
  if (port.problem && parsed.flags.apply) {
    io.warn(port.problem)
    return EXIT.refused
  }
  if (port.problem) io.warn(`\`finish --apply\` will refuse: ${port.problem}`)
  if (!parsed.flags.apply) {
    io.log(
      `Every item is closed. \`finish --apply\` will, in ${wt}:`,
      '  1. pnpm install --frozen-lockfile',
      `  2. regenerate ${UNIT_DOORS.file} (its own commit, if it changed), then pnpm kit:verify`,
      gate ? '  3. pnpm gate (its own test database)' : '  3. not the gate (--no-gate)',
      `  4. write and commit ${report}`,
      '  5. remove the temporary rf-replant skill and its info/exclude line',
      'It pushes nothing and runs nothing against a real database.'
    )
    return EXIT.ok
  }

  const checks = []
  const step = (label, command, args) => {
    io.log(`… ${label}`)
    const r = run(wt, command, args)
    checks.push({
      command: label,
      result: r.ok ? `passed (${r.seconds} s)` : `FAILED (${r.seconds} s)`,
    })
    if (!r.ok) io.warn(r.out.split('\n').slice(-40).join('\n'))
    return r.ok
  }
  if (!step('pnpm install --frozen-lockfile', 'pnpm', ['install', '--frozen-lockfile'])) {
    io.warn(
      'replant finish: the install failed: settle it as an item (`git status`), then finish again'
    )
    return EXIT.refused
  }
  const afterInstall = changedPaths(wt)
  if (afterInstall.length) {
    io.warn(
      `replant finish: the install changed ${afterInstall.join(', ')}: the branch's lockfile is not the one it installs. Settle it (commit it on its own, with what changed in the subject), then finish again.`
    )
    return EXIT.refused
  }
  // The units' public functions, from the source as the loop left it (`done` writes it at every
  // close; a commit by hand after the last one may have left it behind). Its own commit.
  const doors = regenerateUnitDoors(wt)
  if (doors.problem) {
    io.warn(`replant finish: ${UNIT_DOORS.file} cannot be regenerated: ${doors.problem}`)
    return EXIT.refused
  }
  if (doors.changed) {
    git(wt, ['add', '--', UNIT_DOORS.file])
    gitOut(wt, ['commit', '--no-verify', '-q', '-F', '-'], {
      input: `Replant ${state.release.version}: the units' public functions regenerated\n\n${UNIT_DOORS.file}, from the units' source as the loop left it.\n\n${TRAILER.phase}: finish-units\n`,
    })
    io.log(`… ${UNIT_DOORS.file} regenerated and committed`)
  }
  if (!step('pnpm kit:verify', process.execPath, ['packages/kit-tools/bin/verify.mjs'])) {
    io.warn('replant finish: kit:verify cannot verify the tree (its output is above)')
    return EXIT.refused
  }
  const testDb = await testDatabaseOf(wt)
  if (gate) {
    if (!step('pnpm gate', 'pnpm', ['gate'])) {
      io.warn(
        `replant finish: the gate failed: fix it in the worktree, commit the fix on its own (what it fixes in the subject), then finish again.${testDb ? ` Its test database: ${testDb}.` : ''}`
      )
      return EXIT.refused
    }
  } else
    checks.push({
      command: 'pnpm gate',
      result: 'not run (--no-gate): run it before the hand-over',
    })

  const inv = readInventory(state)
  let dropped = []
  try {
    const out = []
    const mod = await import('./tests-sort.mjs')
    const code = await mod.main([wt, '--json'], { log: (...l) => out.push(...l), warn: () => {} })
    if (code === EXIT.ok) dropped = JSON.parse(out.join('\n')).dropped ?? []
  } catch {}
  const rf = JSON.parse(readFileSync(path.join(wt, '.rocketflare.json'), 'utf8'))
  const legacyRole = rf.replanted?.legacyRole ?? `${state.copy.app.slug.replaceAll('-', '_')}_app`
  const rootVersion = rootVersionOf(wt)
  // The closes no commit carries yet (`closed.mjs`) read after the branch's; the report's own
  // commit carries them.
  const pending = pendingCommit(readClosed(wt, version))
  const commits = [...replantHistory(wt, 'HEAD').commits, ...(pending ? [pending] : [])]
  const subjects = new Map(
    gitOut(wt, ['log', '--format=%H%x1f%s', 'HEAD'])
      .split('\n')
      .filter(Boolean)
      .map(l => l.split('\x1f'))
  )
  const withSubjects = commits.map(c => ({ ...c, subject: subjects.get(c.sha) ?? '' }))
  const text = renderReport({
    state,
    inventory: inv.report ?? null,
    items: state.items,
    commits: itemCommits(withSubjects),
    dropped,
    checks,
    others: withSubjects.filter(
      c =>
        !Object.keys(c.trailers).some(k => k.startsWith('Replant-')) &&
        !STEP_SUBJECT.test(c.subject)
    ),
    rootVersion,
    legacyRole,
  })
  const file = path.join(wt, report)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, text)
  git(wt, ['add', '--', report])
  commitCarrying(
    wt,
    version,
    `Replant ${version}: the report\n\n${report}: what was carried, re-made, dropped and left.\n\n${TRAILER.phase}: finish\n`,
    message => gitOut(wt, ['commit', '--no-verify', '-q', '-F', '-'], { input: message })
  )
  const sha = gitOut(wt, ['rev-parse', 'HEAD']).trim()
  state.head = sha
  state.loop = { ...(state.loop ?? {}), finished: sha }
  writeState(state)
  removeSkill(wt)

  const waiting = state.items.filter(i => i.state === 'owner' || i.state === 'deferred')
  io.log(
    '',
    `The replant is finished: ${report} (${sha.slice(0, 12)}). The temporary skill is removed. Nothing was pushed.`,
    ...checks.map(c => `  ${c.command}: ${c.result}`),
    ...(testDb ? [`  the gate's test database: ${testDb} (drop it by that name when done)`] : []),
    ...(waiting.length
      ? [
          '',
          'Left for the owner or set aside:',
          ...waiting.map(i => `  ${i.id} (${i.state}): ${i.reason ?? ''}`),
        ]
      : []),
    '',
    'What the person does next:',
    `  1. Review the branch and ${report}.`,
    '  2. The database step, on a branch of production data, never production itself:',
    ...databaseSteps({
      workbench: state.workbench,
      legacyRole,
      version,
      replantMigration: replantMigrationOf(wt),
    }).map(l => `     ${l}`),
    '  3. A staging deploy of the branch, with the owner’s go-ahead.',
    '  4. The hand-over, after the owner signs off (printed, never run here):',
    ...handOverSteps({
      workbench: state.workbench,
      wt,
      copyRoot: state.copy.root,
      branch: state.branch,
      main: state.copy.main,
      legacyRole,
      version,
    }).map(l => `     ${l}`)
  )
  return EXIT.ok
}

/** The replant's own migration in the worktree (`<n>_replant.sql`), or the placeholder. */
function replantMigrationOf(wt) {
  const dir = path.join(wt, 'apps/web/migrations')
  try {
    const found = readdirSync(dir)
      .filter(f => /^\d+_replant\.sql$/.test(f))
      .sort()
      .pop()
    if (found) return `apps/web/migrations/${found}`
  } catch {}
  return 'apps/web/migrations/<n>_replant.sql'
}
