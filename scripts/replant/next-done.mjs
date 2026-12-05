/**
 * `replant done <worktree> <id>`: close one item of the loop. A command of its own rather than a
 * flag of `next`, because closing is the one step that commits, and it runs checks `next` never
 * needs; `next` stays a read (it only marks an item doing).
 *
 *   done <wt> <id> --note "<one line>" [--rung <rung>] [--also <id>]… [--nothing]
 *                  [--tests-failing "<reason>"]
 *       commit the worktree's changes as this item, after the checks below. The note is the
 *       item's intent in one line; it goes into the commit and the report.
 *   done <wt> <id> --deferred "<reason>"   set it aside (nothing may be uncommitted)
 *   done <wt> <id> --owner "<question>"    it waits on the app's owner (the same)
 *
 * The checks, cheap and decisive, before the commit:
 * - something changed, or `--nothing` says nothing was needed (and nothing changed);
 * - an edit to sealed code names its rung; `patch` and `copy-out` show in `.rocketflare.json`'s
 *   ownership (and the patch file), and a scaffold, test, guidance or import item touched its own
 *   paths;
 * - `pnpm kit:verify` clean: a sealed package differs only through a saved patch;
 * - Biome passes on the files changed;
 * - the kit tests the change brings into the app's gate pass (`./item-tests.mjs` selects them: a
 *   package's tests on its first patch or eject or a change to its patch, the roles suites and
 *   role pins for a role cell, the route conformance suite and role pins for a scaffold route, the
 *   theme floors for a stylesheet). `--tests-failing "<reason>"` closes the item anyway, the
 *   reason (the item whose change the failure belongs to) recorded in the commit and the report;
 *   `finish`'s gate still runs them.
 *
 * Before the checks, the units' `public-functions.json` is regenerated (`unit-doors.mjs`), so
 * every item's commit leaves it matching the units' source (the conformance test that reads it
 * fails otherwise, and no other step writes it).
 *
 * The commit carries `Replant-Item: <id>` (and one per `--also` id), `Replant-Rung` when given; a
 * deferred or owner item is an empty commit with `Replant-Deferred` / `Replant-Owner` and the
 * reason in its body, so `status` and the report rebuild from the branch alone. Nothing is pushed.
 * Kit repository only.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { consoleIo, EXIT, git, gitOut, parseArgs, realish, TRAILER } from './common.mjs'
import { itemTests } from './item-tests.mjs'
import {
  changedPaths,
  groupOf,
  LOOP_TRAILER,
  linkedItems,
  loadLoop,
  orderedOpen,
  RUNGS,
} from './next-lib.mjs'
import { writeState } from './state.mjs'

export const USAGE = `usage: node scripts/replant.mjs done <worktree> <id> --note "<one line>" [--rung <rung>] [--also <id>]… [--nothing] [--tests-failing "<reason>"]
       node scripts/replant.mjs done <worktree> <id> --deferred "<reason>"
       node scripts/replant.mjs done <worktree> <id> --owner "<question>"

Close one item: commit the worktree's changes as that item, after kit:verify, Biome on what
changed, and the kit tests the change brings into the gate. Never pushes.

  --note "<…>"      what was done, in one line (the commit and the report keep it)
  --rung <rung>     for an edit to sealed code: ${RUNGS.join(', ')} (eject: --owner); scaffold
                    for a scaffold edit
  --also <id>       an item settled by the same change: linked (as next listed), sharing a file
                    with this one (one import line), or one whose files the change touches
  --nothing         nothing was needed (with --note saying why); nothing may be uncommitted
  --tests-failing "<…>"  close it although the kit tests it brings into the gate fail: why
                    (the open item whose change they wait on); the commit and the report say so
  --deferred "<…>"  set the item aside, with the reason
  --owner "<…>"     the item waits on the app's owner, with the question to ask`

const RUNG_VALUES = [...RUNGS, 'scaffold']

/** Run a command in the worktree: `{ ok, out }`. */
function run(wt, command, args) {
  const r = spawnSync(command, args, {
    cwd: wt,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, FORCE_COLOR: '0' },
  })
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() }
}

/** The units' public functions file, and the command that writes it, in the worktree. */
export const UNIT_DOORS = Object.freeze({
  file: 'apps/web/src/units/public-functions.json',
  bin: 'packages/kit-tools/bin/unit-doors.mjs',
})

/**
 * Write the units' public functions file again from the source (`unit-doors.mjs`), when the
 * worktree has the command: `{ changed, problem }`. A tree that does not parse yet (an item
 * half-done elsewhere) leaves the file as it is, said in `problem`; the gate's check names it.
 */
export function regenerateUnitDoors(wt) {
  if (!existsSync(path.join(wt, UNIT_DOORS.bin))) return { changed: false, problem: null }
  const before = existsSync(path.join(wt, UNIT_DOORS.file))
    ? readFileSync(path.join(wt, UNIT_DOORS.file), 'utf8')
    : null
  const r = run(wt, process.execPath, [UNIT_DOORS.bin])
  if (!r.ok) return { changed: false, problem: r.out.split('\n').slice(-3).join(' ') }
  const after = existsSync(path.join(wt, UNIT_DOORS.file))
    ? readFileSync(path.join(wt, UNIT_DOORS.file), 'utf8')
    : null
  return { changed: before !== after, problem: null }
}

/**
 * Run the kit tests an item brings into the gate (`itemTests`): `{ ran, failed, reasons }`, each
 * run `{ label, ok, out }`. Nothing to run: `ran` is empty.
 */
export function runItemTests(wt, changed) {
  const tests = itemTests(wt, changed)
  const ran = []
  if (tests.web.length) {
    // Absolute paths: `pnpm test` resolves a path against the caller's directory.
    const r = run(wt, 'pnpm', ['test', ...tests.web.map(p => path.join(wt, p))])
    ran.push({ label: `pnpm test ${tests.web.join(' ')}`, ...r })
  }
  for (const app of tests.apps) {
    ran.push({
      label: `pnpm --filter ./${app} test`,
      ...run(wt, 'pnpm', ['--filter', `./${app}`, 'test']),
    })
  }
  return { ran, failed: ran.filter(r => !r.ok), reasons: tests.reasons }
}

/** Biome over the changed files it reads (the app's own config decides what it skips). */
const LINTABLE = /\.(m?[jt]sx?|json|jsonc|css)$/

/** The paths an item's change may be expected to touch. */
function ownPaths(item) {
  const s = item.source ?? {}
  return new Set([...(item.paths ?? []), s.home?.path, s.moveTo, s.file, s.target].filter(Boolean))
}

/**
 * The files an import item's specifier resolves to from its importer: the change that makes the
 * import resolve may be a new file there (a helper the test kit no longer exports, written beside
 * the test) rather than an edit of the importer. Relative and `@/` specifiers only.
 */
export function importTargets(item) {
  const s = item.source ?? {}
  if (!item.kind?.startsWith('import-') || !s.file || !s.specifier) return []
  const spec = s.specifier.replace(/\?.*$/, '')
  const base = spec.startsWith('.')
    ? path.posix.normalize(path.posix.join(path.posix.dirname(s.file), spec))
    : spec.startsWith('@/')
      ? `apps/web/src/${spec.slice(2)}`
      : null
  if (!base || base.startsWith('..')) return []
  const stem = base.replace(/\.(?:[cm]?js|jsx)$/, '')
  const exts = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.d.ts']
  return [base, ...exts.map(e => `${stem}${e}`), ...exts.map(e => `${stem}/index${e}`)]
}

/**
 * Why `--also <other>` may not close with `item`, or null. It may when the same change settles it:
 * it is linked (a test or an import of the edit, as `next` listed), it shares a file with `item`
 * (two items on one import line, an edit and the leftover about the same file), or the change
 * touches one of its own files (an import that a sealed edit's change re-points).
 */
export function alsoProblem(item, other, { linked = [], changed = [] } = {}) {
  if (!other) return 'is not an item'
  if (other.state !== 'todo' && other.state !== 'doing') return `is not open (${other.state})`
  if (other.id === item.id) return 'is the item itself'
  if (linked.includes(other.id)) return null
  const mine = ownPaths(item)
  const theirs = ownPaths(other)
  if ([...theirs].some(p => mine.has(p))) return null
  if (changed.some(p => theirs.has(p))) return null
  return `is not settled by this change: not linked to ${item.id}, no file in common, and the change touches none of its files`
}

/** Why the close is refused, or null. */
export function closeProblem(item, { changed, nothing, rung, ownership, patchFiles }) {
  if (nothing && changed.length) {
    return `--nothing, but the worktree has changes: ${changed.slice(0, 5).join(', ')}`
  }
  if (!nothing && changed.length === 0) {
    return 'nothing changed: make the change, or close it with --nothing and a --note saying why nothing was needed'
  }
  const sealed = item.kind === 'edit-sealed' || item.kind === 'edit-gone'
  if (sealed && !rung) return `an edit to sealed code names its rung: --rung <${RUNGS.join('|')}>`
  if (rung === 'eject') return 'eject is the owner’s decision: close with --owner "<question>"'
  if (rung === 'obsolete' && !nothing) {
    return 'obsolete means 1.0 already does it: nothing to change (--nothing), or it is another rung'
  }
  const pkg = item.source?.home?.package
  if (rung === 'patch' && pkg) {
    if (ownership?.[pkg]?.mode !== 'patch') {
      return `rung patch, but .rocketflare.json records no patch of ${pkg}: pnpm kit:own ${pkg} patch --reason "…" --apply first`
    }
    if (!patchFiles.has(`patches/${pkg}.patch`)) {
      return `rung patch, but patches/${pkg}.patch is not changed: save the edit (pnpm kit:own ${pkg} patch --save --apply)`
    }
  }
  if (rung === 'copy-out' && pkg) {
    const piece = Object.entries(ownership ?? {}).find(
      ([k, v]) => v?.mode === 'copy-out' && k.startsWith(`${pkg}/`)
    )
    if (!piece) return `rung copy-out, but .rocketflare.json records no copy-out from ${pkg}`
  }
  // A seam or a move puts the change in another file by definition (the app's nav, a domain's
  // slot, the file the code moved to): only the other rungs must touch the item's own paths.
  const mustTouch =
    !nothing &&
    !sealed &&
    rung !== 'seam' &&
    rung !== 'move' &&
    ['scaffold', 'test', 'guidance', 'import'].includes(groupOf(item)) &&
    item.paths?.length
  if (mustTouch) {
    const own = new Set([...ownPaths(item), ...importTargets(item)])
    if (!changed.some(p => own.has(p))) {
      return `none of this item's paths changed (${[...own].join(', ')}): its change is elsewhere, so it is another item's`
    }
  }
  return null
}

export async function main(argv, io = consoleIo()) {
  const parsed = parseArgs(argv, {
    values: ['note', 'rung', 'deferred', 'owner', 'also', 'tests-failing'],
    flags: ['nothing'],
  })
  // `--also` repeats: parseArgs keeps the last, so collect them here.
  const also = []
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--also' && argv[i + 1]) also.push(argv[++i])
    else if (argv[i].startsWith('--also=')) also.push(argv[i].slice(7))
  }
  if (parsed.error) {
    io.warn(`replant done: ${parsed.error}\n\n${USAGE}`)
    return EXIT.usage
  }
  if (parsed.flags.help) {
    io.log(USAGE)
    return EXIT.ok
  }
  const [wtArg, id] = parsed.positional
  if (!wtArg || !id || parsed.positional.length !== 2) {
    io.warn(`replant done: name the worktree and the item\n\n${USAGE}`)
    return EXIT.usage
  }
  const { note, rung, deferred, owner } = parsed.values
  const testsFailing = parsed.values['tests-failing']
  const modes = [note !== undefined, deferred !== undefined, owner !== undefined].filter(Boolean)
  if (modes.length !== 1) {
    io.warn(`replant done: give exactly one of --note, --deferred, --owner\n\n${USAGE}`)
    return EXIT.usage
  }
  if (testsFailing !== undefined && note === undefined) {
    io.warn('replant done: --tests-failing goes with --note: an item set aside commits no change')
    return EXIT.usage
  }
  for (const [flag, v] of [
    ['note', note],
    ['deferred', deferred],
    ['owner', owner],
    ['tests-failing', testsFailing],
  ]) {
    if (v !== undefined && (v.trim().length < 8 || /[\r\n]/.test(v))) {
      io.warn(`replant done: --${flag} is one line of at least a few words`)
      return EXIT.usage
    }
  }
  if (rung && !RUNG_VALUES.includes(rung)) {
    io.warn(`replant done: --rung is one of ${RUNG_VALUES.join(', ')}`)
    return EXIT.usage
  }
  const loaded = loadLoop(realish(wtArg), { intake: false })
  if (loaded.problem) {
    io.warn(`replant done: ${loaded.problem}`)
    return EXIT.refused
  }
  const { state, wt } = loaded
  const item = state.items.find(i => i.id === id)
  if (!item) {
    io.warn(`replant done: no item ${id} (\`status\` lists them)`)
    return EXIT.refused
  }
  if (item.state === 'done') {
    io.warn(`replant done: ${id} is already done in ${item.commit?.slice(0, 12)}`)
    return EXIT.refused
  }
  let changed = changedPaths(wt)
  const linked = linkedItems(state, item).map(i => i.id)
  for (const a of also) {
    const problem = alsoProblem(item, state.items.find(i => i.id === a) ?? null, {
      linked,
      changed,
    })
    if (problem) {
      io.warn(
        `replant done: --also ${a} ${problem}${linked.length ? ` (linked: ${linked.join(', ')})` : ''}. An item another one settled closes on its own: \`done <wt> ${a} --nothing --note "settled by ${id}"\` after this one.`
      )
      return EXIT.refused
    }
  }
  // A file git ignores (the untracked `.dev.vars`) is never committed: placing it is the change.
  const ignoredPlaced = (item.paths ?? []).filter(
    p => existsSync(path.join(wt, p)) && git(wt, ['check-ignore', '-q', '--', p]).ok
  )

  if (deferred !== undefined || owner !== undefined) {
    if (changed.length) {
      io.warn(
        `replant done: the worktree has uncommitted changes (${changed.slice(0, 5).join(', ')}): an item set aside leaves none. Undo this item's changes (\`git checkout -- <path>\`, \`git clean -f <path>\`) first.`
      )
      return EXIT.refused
    }
    const [trailer, label, text] =
      deferred !== undefined
        ? [LOOP_TRAILER.deferred, 'Reason', deferred]
        : [LOOP_TRAILER.owner, 'Question', owner]
    const message = [
      `Replant ${state.release.version}: ${id} ${deferred !== undefined ? 'set aside' : 'waits on the owner'}`,
      '',
      `${label}: ${text.trim()}`,
      '',
      `${trailer}: ${id}`,
      '',
    ].join('\n')
    gitOut(wt, ['commit', '--no-verify', '-q', '--allow-empty', '-F', '-'], { input: message })
    const sha = gitOut(wt, ['rev-parse', 'HEAD']).trim()
    Object.assign(item, {
      state: deferred !== undefined ? 'deferred' : 'owner',
      reason: text.trim(),
      commit: sha,
    })
    state.head = sha
    writeState(state)
    io.log(
      `${id}: ${item.state} (${sha.slice(0, 12)}). ${orderedOpen(state.items).length} open item(s) left; \`next\` moves on.`
    )
    return EXIT.ok
  }

  let ownership = {}
  try {
    ownership = JSON.parse(readFileSync(path.join(wt, '.rocketflare.json'), 'utf8')).ownership ?? {}
  } catch {}
  const problem = closeProblem(item, {
    // A git-ignored file placed (the untracked `.dev.vars`) is the change of a plain close; with
    // --nothing it is no change either way: it is never committed.
    changed: changed.length || parsed.flags.nothing ? changed : ignoredPlaced,
    nothing: Boolean(parsed.flags.nothing),
    rung,
    ownership,
    patchFiles: new Set(changed.filter(p => p.startsWith('patches/'))),
  })
  if (problem) {
    io.warn(`replant done: ${id}: ${problem}`)
    return EXIT.refused
  }
  // The units' public functions follow the source the item changed (an own domain's `public.ts`,
  // an import of one, a carried unit): written here so no item leaves the file behind.
  const doors = regenerateUnitDoors(wt)
  if (doors.problem) {
    io.warn(
      `replant done: ${id}: ${UNIT_DOORS.file} not regenerated (the source does not read yet: ${doors.problem}); a later item's close writes it`
    )
  }
  if (doors.changed) changed = changedPaths(wt)
  const verify = run(wt, process.execPath, ['packages/kit-tools/bin/verify.mjs'])
  if (!verify.ok) {
    io.warn(
      `replant done: ${id}: \`pnpm kit:verify\` is not clean: a sealed package differs without a saved patch. Undo the edit, or make it through \`pnpm kit:own\`:`,
      verify.out.split('\n').slice(-25).join('\n')
    )
    return EXIT.refused
  }
  const lintable = changed.filter(p => LINTABLE.test(p) && existsSync(path.join(wt, p)))
  if (lintable.length) {
    const biome = path.join(wt, 'node_modules', '.bin', 'biome')
    const lint = existsSync(biome)
      ? run(wt, biome, [
          'check',
          '--no-errors-on-unmatched',
          '--files-ignore-unknown=true',
          ...lintable,
        ])
      : { ok: false, out: 'no Biome in the worktree: run `pnpm install` there' }
    if (!lint.ok) {
      io.warn(
        `replant done: ${id}: Biome finds problems in the changed files (\`pnpm exec biome check --write ${lintable.join(' ')}\` fixes the formatting):`,
        lint.out.split('\n').slice(-30).join('\n')
      )
      return EXIT.refused
    }
  }
  // The kit tests this change brings into the app's gate: run now, not found by `finish`.
  const tests = runItemTests(wt, changed)
  if (tests.ran.length) {
    io.log(
      `${id}: the kit tests this change brings into the gate:`,
      ...tests.reasons.map(r => `  ${r}`),
      ...tests.ran.map(r => `  ${r.ok ? 'passed' : 'FAILED'}: ${r.label}`)
    )
  }
  if (tests.failed.length && testsFailing === undefined) {
    io.warn(
      `replant done: ${id}: kit tests this change brings into the gate fail. Carry each failure's intent (into this package's patch, a waiver the suite allows, the regenerated roles table), or, when a failure waits on another open item's change, close with --tests-failing "<that item and why>". The api suites need the test database up (\`pnpm test:db:up\`).`,
      ...tests.failed.map(r => `${r.label}:\n${r.out.split('\n').slice(-40).join('\n')}`)
    )
    return EXIT.refused
  }
  const failingNote =
    tests.failed.length && testsFailing !== undefined
      ? [
          `Kit tests left failing (${tests.failed.map(r => r.label).join('; ')}): ${testsFailing.trim()}`,
          '',
        ]
      : []
  const ids = [id, ...also]
  const message = [
    `Replant ${state.release.version}: ${note.trim()}`,
    '',
    `${item.kind} ${id}${rung ? `, rung ${rung}` : ''}${parsed.flags.nothing ? ', nothing needed' : ''}.`,
    ...(also.length ? [`Settled with it: ${also.join(', ')}.`] : []),
    ...(doors.changed ? [`${UNIT_DOORS.file} regenerated.`] : []),
    '',
    ...failingNote,
    ...ids.map(i => `${TRAILER.item}: ${i}`),
    ...(rung ? [`${LOOP_TRAILER.rung}: ${rung}`] : []),
    ...(failingNote.length ? [`${LOOP_TRAILER.testsFailing}: ${testsFailing.trim()}`] : []),
    '',
  ].join('\n')
  if (changed.length) gitOut(wt, ['add', '-A'])
  gitOut(
    wt,
    ['commit', '--no-verify', '-q', ...(changed.length ? [] : ['--allow-empty']), '-F', '-'],
    {
      input: message,
    }
  )
  const sha = gitOut(wt, ['rev-parse', 'HEAD']).trim()
  for (const i of ids) {
    const it = state.items.find(x => x.id === i)
    Object.assign(it, { state: 'done', commit: sha, note: note.trim(), ...(rung ? { rung } : {}) })
    if (failingNote.length) it.testsFailing = testsFailing.trim()
    else delete it.testsFailing
    delete it.reason
  }
  state.head = sha
  writeState(state)
  io.log(
    `${ids.join(', ')}: done in ${sha.slice(0, 12)}${changed.length ? ` (${changed.length} file(s))` : ignoredPlaced.length ? ` (${ignoredPlaced.join(', ')}: ignored by git, never committed)` : ' (nothing changed)'}. ${orderedOpen(state.items).length} open item(s) left: \`next\`.`
  )
  return EXIT.ok
}
