/**
 * `pnpm kit:upgrade` from start to end: the preconditions, the fetch, the hand-over to the target
 * release's own upgrader, the plan, and (with `--apply`) the writes and the commands after them.
 *
 * **Atomicity.** The upgrade needs a clean git tree, and every check comes before the first write:
 * both releases fetched and verified, every package file merged in memory, every scaffold file
 * decided, every path checked. Then it writes the planned files (each one whole: written beside
 * itself and renamed into place, so a file is never half written), the lock last of all, and only
 * then runs commands.
 * It writes nothing outside the work tree except under the git-ignored `.upgrade/`, and commits
 * nothing, so `git checkout -- . && git clean -fd` is always a complete undo of the files, at any
 * point, a crash between two writes included. A command that fails stops the run; the report says
 * which, what is left to run, and how to undo. The upgrade's own commands touch no database
 * (`drizzle-kit generate` reads the schema and writes a migration file); the gate's tests migrate
 * this checkout's test database, which git does not undo, and the undo line says so. Before the
 * first write, every path is checked as the plan will leave the disk (its deletions come first),
 * every folder it writes into must be writable, and none may be one the app's .gitignore hides.
 *
 * **The hand-over.** Only the target release's upgrader plans and writes, so a release can change
 * how it is applied. The upgrader that runs first checks the preconditions, fetches and verifies
 * the target, then runs `node .upgrade/<version>/tree/packages/kit-tools/bin/upgrade.mjs` with the
 * same arguments plus `--no-fetch`, with `KIT_UPGRADE_ROOT` set to the app's root, and exits with
 * its code. When the app patched kit-tools, the target's kit-tools is first copied to
 * `.upgrade/<version>/handover/packages/kit-tools` and patched there (a patch that does not apply
 * is said, and the release's upgrader runs as released); when the app ejected it, the upgrade
 * refuses. An app's direct edits to kit-tools never run: the release's upgrader is the mirror's. A run that was handed over never hands
 * over again, and refuses unless its own release is the target. The upgrader imports nothing but
 * `node:` modules and its own relative files, so it runs from the mirror with no `node_modules`.
 */
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { formatJson } from '../repository/json-format.mjs'
import { destructiveStatements, reviewStatements } from './destructive-sql.mjs'
import { compareVersions, UPGRADE_ROOT_ENV, VERSION_RE } from './internal/upgrade-lib.mjs'
import { readOwnership } from './ownership.mjs'
import {
  byteOrder,
  formatLock,
  hashBytes,
  KIT_MANIFEST,
  kitManifestProblem,
  LOCK_FILE,
  PATCHES_DIR,
  RELEASE_MANIFEST,
  readKitManifest,
  readLock,
  readReleaseManifest,
  scaffoldHash,
  sealedPackageOf,
  sortedHashes,
} from './release-manifest.mjs'
import {
  extractTree,
  FIRST_UPGRADABLE,
  listTree,
  manifestHash,
  mirrorVersions,
  openKitMirror,
  prefetchReleases,
  recutTreeDirOf,
  repoMirrorOf,
  tagCommit,
  treeDirOf,
  UPGRADE_DIR,
  upgradeDirIgnored,
  verifyReleaseTree,
  workDirOf,
} from './release-tree.mjs'
import { applyFilePatchAcross, parsePatch } from './unified-diff.mjs'
import { MIGRATIONS_DIR, planItems, planUpgrade, writeProblem } from './upgrade-plan.mjs'
import {
  RUNS_CODE_HEADING,
  RUNS_CODE_INTRO,
  runsCodeLines,
  UNDO,
  writeReport,
} from './upgrade-report.mjs'

export { UPGRADE_ROOT_ENV }

/** Said at the hand-over: what was checked about the code that is about to run, and what was not. */
export const UNSIGNED =
  'The release was checked whole against its own release.json; releases are not signed (signing is planned with the long-term-support versions), so that commit is the one thing that says whose code this is.'

/** Exit codes: 0 planned, applied, or already there · 1 refused or failed · 2 usage. */
export const EXIT = Object.freeze({ ok: 0, refused: 1, usage: 2 })

export const USAGE = `usage: pnpm kit:upgrade [--to X.Y.Z] [--apply] [--repo <path|url>] [--no-gate] [--no-fetch]

  pnpm kit:upgrade                 the plan for the newest release: what would change, and why
  pnpm kit:upgrade --to 1.2.0      the plan for that release
  pnpm kit:upgrade --apply         write it, then install and regenerate (the gate is yours to run)
  --repo <path|url>                take the release from this repository, for this run only (a
                                   local release, a mirror): .rocketflare.json kit.repo is not
                                   changed, and the report names the source
  --no-gate                        accepted for older callers; the upgrade never runs the gate
  --no-fetch                       use the mirror in .upgrade/kit.git as it is

The plan and the report: .upgrade/<version>/report.md (and report.json, whose \`items\` list what
is left: held package files first, then plugins, then scaffold diffs).
Undo an applied upgrade: ${UNDO}

exit: 0 planned, applied or already there · 1 refused or failed · 2 usage`

/**
 * The arguments. **The hand-over contract** (fixed in 1.0.0): the upgrader that runs first is the
 * app's installed one, which may be older than the release it takes, so it reads only the flags
 * that pick and fetch the target (`--to`, `--repo`, `--no-fetch`) and the few it acts on itself
 * (`--apply`, `--no-gate`, `--help`), and with `passThrough` it keeps every other argument, in
 * order, in `passThrough`: the argv handed over carries them to the target release's upgrader,
 * which reads them strictly and refuses one it does not know. So a flag a later release adds works
 * on the first upgrade to that release. A handed-over run, or one that will not hand over, is
 * strict.
 */
export function parseArgs(argv, { passThrough = false } = {}) {
  const args = { to: null, apply: false, gate: true, fetch: true, repo: null, passThrough: [] }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '--help' || a === '-h') return { help: true }
    if (a === '--apply') args.apply = true
    else if (a === '--no-gate') args.gate = false
    else if (a === '--no-fetch') args.fetch = false
    else if (a === '--to' && argv[i + 1]) {
      args.to = argv[i + 1]
      i += 1
    } else if (a.startsWith('--to=')) args.to = a.slice('--to='.length)
    else if (a === '--repo' && argv[i + 1]) {
      args.repo = argv[i + 1]
      i += 1
    } else if (a.startsWith('--repo=')) args.repo = a.slice('--repo='.length)
    else if (passThrough) args.passThrough.push(a)
    else return { error: `unknown argument '${a}'` }
  }
  if (args.repo === '') return { error: '--repo takes a path or a URL' }
  if (args.to !== null && !VERSION_RE.test(args.to)) {
    return {
      error: `--to takes a release, X.Y.Z (a branch or a commit is not a release): '${args.to}'`,
    }
  }
  return args
}

/** How long a captured command (`drizzle-kit generate`) may run before it is taken as stuck. */
export const CAPTURE_TIMEOUT_MS = 180_000

/**
 * What runs a captured command: the command in a process group of its own, so a stop at the time
 * limit kills it and everything it started (a `pnpm exec` child that still holds the output pipes
 * would otherwise keep the upgrade waiting), and whatever it leaves running when it exits too. Its
 * exit code is passed on; a stop is said by `TIMED_OUT` on stderr and exit 124.
 */
const TIMED_OUT = '[kit:upgrade: stopped at the time limit]'
const SUPERVISOR = `
const { spawn } = require('node:child_process')
const [cmd, args, ms, marker] = JSON.parse(process.argv[1])
const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], detached: true })
child.stdout.pipe(process.stdout)
child.stderr.pipe(process.stderr)
let timedOut = false
let code = 1
const group = () => { try { process.kill(-child.pid, 'SIGKILL') } catch {} }
const timer = setTimeout(() => { timedOut = true; group() }, ms)
child.on('error', e => { clearTimeout(timer); process.stderr.write(e.message + '\\n'); process.exit(127) })
child.on('exit', c => { clearTimeout(timer); code = c ?? 1; group() })
child.on('close', () => {
  if (timedOut) { process.stderr.write('\\n' + marker + '\\n'); process.exit(124) }
  process.exit(code)
})
`

/**
 * The default runner: one command in `root`, its output shown. `{ status }`. With `capture`, the
 * command has no terminal (stdin closed, `CI=1`), its output is shown and returned (`output`),
 * and one that runs past `timeoutMs` (`CAPTURE_TIMEOUT_MS`) is stopped with every process it
 * started (`timedOut`): a command that would ask a question cannot hang the upgrade.
 */
export function spawnRunner(root, { timeoutMs = CAPTURE_TIMEOUT_MS } = {}) {
  return (cmd, args, options = {}) => {
    if (!options.capture) {
      const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit', env: process.env })
      return { status: r.status ?? 1, error: r.error?.message ?? null }
    }
    const r = spawnSync(
      process.execPath,
      ['-e', SUPERVISOR, JSON.stringify([cmd, args, timeoutMs, TIMED_OUT])],
      {
        cwd: root,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, CI: '1' },
        encoding: 'utf8',
        // The supervisor stops the command itself; this only guards the supervisor.
        timeout: timeoutMs + 30_000,
        maxBuffer: 64 * 1024 * 1024,
      }
    )
    const stderr = r.stderr ?? ''
    const timedOut =
      stderr.includes(TIMED_OUT) || r.error?.code === 'ETIMEDOUT' || r.signal === 'SIGTERM'
    const output = `${r.stdout ?? ''}${stderr.replace(`\n${TIMED_OUT}\n`, '')}`
    if (output) process.stdout.write(output.endsWith('\n') ? output : `${output}\n`)
    return { status: r.status ?? 1, error: r.error?.message ?? null, output, timedOut }
  }
}

/**
 * The default in-place formatter (the `format` step): the app's Biome, as the install left it,
 * over `files` with the app's `biome.json`, as the rename's `biome check --write` formats a copy
 * at birth. `{ status, error? }`. Biome exits 1 both for a lint finding it cannot fix (the files
 * were still formatted; the gate shows it) and for a run that formatted nothing (a broken
 * `biome.json`, a file it cannot parse, a crash), so its JSON report is read: only `lint/` and
 * `assist/` errors pass. Output that is not that report is a failure.
 */
export function biomeInPlace(root) {
  return files => {
    const bin = path.join(root, 'node_modules', '.bin', 'biome')
    if (!existsSync(bin)) return { status: 1, error: 'node_modules/.bin/biome is not installed' }
    const r = spawnSync(
      bin,
      [
        'check',
        '--write',
        '--vcs-enabled=false',
        '--no-errors-on-unmatched',
        '--reporter=json',
        '--max-diagnostics=none',
        ...files,
      ],
      { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
    )
    return biomeOutcome(r)
  }
}

/** What a `biome check --write --reporter=json` run (`spawnSync`'s result) means: `{ status, error? }`. */
export function biomeOutcome(r) {
  if (r.status === null) return { status: 1, error: r.error?.message ?? 'biome did not run' }
  if (r.status === 0) return { status: 0 }
  const firstLine = text =>
    (text ?? '')
      .split('\n')
      .map(l => l.trim())
      .find(Boolean) ?? ''
  let report = null
  try {
    const json = (r.stdout ?? '').split('\n').find(l => l.trimStart().startsWith('{'))
    report = json ? JSON.parse(json) : null
  } catch {}
  if (!report?.summary || !Array.isArray(report.diagnostics)) {
    const said = firstLine(r.stderr) || firstLine(r.stdout)
    return { status: 1, error: `biome exited ${r.status}${said ? `: ${said}` : ''}` }
  }
  const blocking = report.diagnostics.filter(
    d => d?.severity === 'error' && !/^(?:lint|assist)\//.test(d.category ?? '')
  )
  if (blocking.length === 0) return { status: 0 }
  const d = blocking[0]
  const where = d.location?.path ? ` (${d.location.path})` : ''
  return {
    status: 1,
    error: `biome: ${d.category ?? 'error'}: ${d.message ?? ''}${where}${blocking.length > 1 ? ` and ${blocking.length - 1} more` : ''}`,
  }
}

/** A question `drizzle-kit generate` asks (a table or column it cannot tell created from renamed). */
const DRIZZLE_PROMPT = /created or renamed|\? .*(?:rename|create)|prompts? require a TTY/i
/**
 * An error line. drizzle-kit 0.31 with no terminal prints `Error: Interactive prompts require a
 * TTY terminal …`, writes no migration and exits 0; any `Error:` line in a run that exited 0 is
 * taken the same way: not done.
 */
const ERROR_LINE = /^\s*(?:\w*Error|error):/

/**
 * The whole upgrade. `self` names this upgrader: `{ version, binDir }` (its release and its
 * `bin/` folder); `handedOver` is true when another upgrader ran this one.
 *
 * @param {{
 *   root: string,
 *   argv: string[],
 *   self: { version: string | null, toolsDir: string },
 *   handedOver?: boolean,
 *   run?: (cmd: string, args: string[]) => { status: number, error?: string | null },
 *   format?: (files: Map<string, string>, label: string) => Map<string, string>,
 *   handover?: boolean,
 *   log?: (line: string) => void,
 *   warn?: (line: string) => void,
 *   afterWrite?: (index: number, rel: string) => void,
 *   today?: string,
 *   comparePlugin?: import('./plugin-compat.mjs').comparePluginWithKit,
 * }} options `comparePlugin` judges each installed plugin against the target (tests inject one)
 * @returns {{ exitCode: number, plan?: any, report?: { md: string, json: string } }}
 */
export function runUpgrade(options) {
  const { root } = options
  const log = options.log ?? (l => console.log(l))
  const warn = options.warn ?? (l => console.error(l))
  // The installed upgrader passes what it does not know to the release's (the hand-over contract).
  const args = parseArgs(options.argv, {
    passThrough: !options.handedOver && options.handover !== false,
  })
  if ('help' in args) {
    log(USAGE)
    return { exitCode: EXIT.ok }
  }
  if ('error' in args) {
    warn(`kit:upgrade: ${args.error}\n\n${USAGE}`)
    return { exitCode: EXIT.usage }
  }
  const refuse = (reason, ways = []) => {
    warn(`kit:upgrade: refused: ${reason}`)
    for (const w of ways) warn(`  ${w}`)
    if (ways.length) warn('')
    warn('Nothing was written.')
    return { exitCode: EXIT.refused }
  }

  // 1. Preconditions.
  const kitManifest = readKitManifest(root)
  if (!kitManifest) return refuse(`${KIT_MANIFEST} is missing or unreadable at ${root}`)
  const unreadable = kitManifestProblem(kitManifest)
  if (unreadable) return refuse(unreadable)
  if (kitManifest.app == null) {
    return refuse(
      'this is the kit repository (`.rocketflare.json` `app` is null): it has no release to upgrade from'
    )
  }
  const current = kitManifest.kit?.version
  if (typeof current !== 'string' || !VERSION_RE.test(current)) {
    return refuse(`${KIT_MANIFEST} \`kit.version\` is not a release: ${JSON.stringify(current)}`)
  }
  if (compareVersions(current, FIRST_UPGRADABLE) < 0) {
    return refuse(
      `this app is on ${current}; an app below ${FIRST_UPGRADABLE} replants (docs/upgrades/README.md)`
    )
  }
  const lock = readLock(root)
  if ('error' in lock) {
    return refuse(
      lock.error === 'missing'
        ? '.rocketflare.lock.json is missing, so a scaffold file the app changed cannot be told from one it did not'
        : lock.message
    )
  }
  const status = spawnSync('git', ['status', '--porcelain', '--untracked-files=all'], {
    cwd: root,
    encoding: 'utf8',
  })
  if (status.status !== 0)
    return refuse(`${root} is not a git checkout: the undo of an upgrade is git`)
  if (status.stdout.trim() !== '') {
    const lines = status.stdout.trim().split('\n')
    return refuse('the git tree is not clean, so git could not undo the upgrade', [
      ...lines.slice(0, 10),
      ...(lines.length > 10 ? [`… and ${lines.length - 10} more`] : []),
      'Commit or stash these first (git stash -u), then run it again.',
    ])
  }
  if (!upgradeDirIgnored(root)) {
    return refuse(
      `${UPGRADE_DIR}/ is not ignored by git: add it to .gitignore, commit, and run it again`
    )
  }
  const ownership = readOwnership(kitManifest)
  if (ownership.problems.length) {
    return refuse('`.rocketflare.json` `ownership` or `overrides` is malformed', ownership.problems)
  }
  if (ownership.packages['kit-tools']?.mode === 'eject') {
    return refuse(
      'kit-tools is ejected: the app owns its upgrader, so a release cannot be applied by the kit’s',
      [
        'pnpm kit:own kit-tools release --apply   (give it back; the release’s kit-tools then runs the upgrade)',
        'or upgrade by hand from the release’s porting notes',
      ]
    )
  }
  // 2. Fetch, and verify both releases. `--repo` names the source for this run only: it is
  // never written to `.rocketflare.json`, and has a mirror of its own.
  const recordedRepo = kitManifest.kit?.repo
  const repo = args.repo !== null ? repoArg(args.repo) : recordedRepo
  if (typeof repo !== 'string' || repo === '')
    return refuse(`${KIT_MANIFEST} \`kit.repo\` is not set (or pass --repo <path|url>)`)
  const mirrorRel =
    args.repo !== null && repo !== recordedRepo ? repoMirrorOf(repo) : KIT_MIRROR_REL
  if (args.repo !== null) {
    log(
      `Reading the kit's releases from ${repo} (--repo, this run only; ${KIT_MANIFEST} \`kit.repo\` stays ${recordedRepo ?? 'unset'}).`
    )
  }
  let mirror
  try {
    mirror = openKitMirror(root, repo, { fetch: args.fetch, warn, dir: mirrorRel })
  } catch (err) {
    return refuse(`cannot read the kit's repository ${repo}: ${err.message}`)
  }
  const versions = mirrorVersions(mirror)
  const target = args.to ?? versions.at(-1)
  if (!target) return refuse(`${repo} has no release tags`)
  if (!versions.includes(target))
    return refuse(`${repo} has no release ${target} (newest: ${versions.at(-1) ?? 'none'})`)
  if (compareVersions(target, current) < 0)
    return refuse(`${target} is older than this app's ${current}`)
  // A release tag that moved is refused before anything else is decided, the same version as the
  // app's included: "already there" is a claim about a commit, not a number. So is the release a
  // held file is merged from (`lock.held`): a moved one would offer the file another base.
  const heldBases = Object.values(lock.lock.held ?? {})
    .map(r => r?.base)
    .filter(v => typeof v === 'string' && versions.includes(v))
  if (args.fetch && !options.handedOver) {
    for (const version of [...new Set([target, current, ...heldBases.sort(compareVersions)])]) {
      const moved = movedTag(mirror, version)
      const clobbered = mirror.fetchFailure?.clobberedTags.includes(version) ?? false
      if (!moved && !clobbered) continue
      return refuse(
        `release ${version}'s tag moved: ${
          moved
            ? `this app's mirror of ${repo} holds it at ${moved.held.slice(0, 12)}, and ${repo} now names ${moved.now.slice(0, 12)}`
            : `the fetch from ${repo} would have moved it in this app's mirror, and git refused (${mirror.fetchFailure.lines.find(l => l.includes(version)) ?? 'would clobber existing tag'})`
        }. A release tag never moves; one that has may not be the kit's release${version !== target && version !== current ? ` (a file of this app is held at ${version}, and is merged from it)` : ''}`,
        [
          `ask the kit's maintainers which commit ${version} is; if the move is theirs and meant (a release cut again before it shipped), delete ${mirrorRel} and run the upgrade again${version === current ? `, with --to ${current}` : ''}`,
        ]
      )
    }
  }
  const recorded = typeof kitManifest.kit?.commit === 'string' ? kitManifest.kit.commit : null
  const tagAt = tagCommit(mirror, target)
  const sameCommit = (a, b) => a.startsWith(b) || b.startsWith(a)
  // The same version at another commit: the release was cut again after this app took it. Taken
  // only when asked for by name (`--to`), into a base folder of its own.
  let recut = false
  if (target === current) {
    if (!recorded || !tagAt || sameCommit(recorded, tagAt)) {
      log(`Already on ${current}${args.to ? '' : `, the newest release`}. Nothing to do.`)
      return { exitCode: EXIT.ok }
    }
    const take = `pnpm kit:upgrade --to ${current}${args.repo !== null ? ` --repo ${repo}` : ''}`
    if (args.to === null) {
      return refuse(
        `release ${current}'s tag names commit ${tagAt.slice(0, 12)}, and this app records ${recorded.slice(0, 12)}: ${current} was cut again after this app took it`,
        [
          `if the kit's maintainers cut ${current} again on purpose (before it shipped; a released tag never moves), take it: ${take}`,
          `otherwise stay where you are, and ask them which commit ${current} is`,
        ]
      )
    }
    if (!mirror.resolves(recorded)) {
      return refuse(
        `${repo} does not hold the commit this app records (${recorded.slice(0, 12)}), the ${current} it took, so the ${current} cut again cannot be compared with it`,
        [
          `fetch from a repository that still holds ${recorded.slice(0, 12)} (a branch on it): ${take.replace(/ --repo .*$/, '')} --repo <that repository>`,
        ]
      )
    }
    recut = true
  }
  if (options.handedOver && options.self.version !== target) {
    return refuse(
      `this upgrader is release ${options.self.version ?? 'unknown'}'s, and was handed release ${target}`
    )
  }
  const baseRef = recorded && mirror.resolves(recorded) ? recorded : tagCommit(mirror, current)
  if (!baseRef)
    return refuse(`${repo} has neither the commit this app records nor the tag ${current}`)
  const fetched = {}
  if (!options.handedOver) prefetchReleases(mirror.dir, [baseRef, `refs/tags/${target}`])
  for (const [name, version, ref] of [
    ['base', current, baseRef],
    ['target', target, `refs/tags/${target}`],
  ]) {
    const dir =
      recut && name === 'base' ? recutTreeDirOf(root, version, baseRef) : treeDirOf(root, version)
    // A run that was handed over reads the trees the first run wrote (its own files among them).
    const out =
      options.handedOver && existsSync(dir)
        ? listedTree(mirror.dir, ref)
        : extractTree(mirror.dir, ref, dir, { fetch: false })
    if ('problems' in out) {
      return refuse(`release ${version}'s tree has paths that may not be written`, out.problems)
    }
    // Before the hand-over, a target whose manifest is of a newer format than this upgrader reads
    // is not checked here: its own upgrader, which reads that format, checks it after the
    // hand-over. So a release may change the manifest's format without stranding an app on an
    // older one.
    const newer =
      name === 'target' && !options.handedOver && readReleaseManifest(dir).error === 'format'
    const check = newer
      ? { problems: [], text: null }
      : verifyReleaseTree(dir, out.files, { version })
    if (check.problems.length) {
      return refuse(`release ${version} does not match its own ${RELEASE_MANIFEST}`, check.problems)
    }
    if (name === 'base' && manifestHash(check.text) !== lock.lock.manifest) {
      return refuse(
        `release ${version} as fetched is not the release this app's lock records: its ${RELEASE_MANIFEST} hashes differently from what .rocketflare.lock.json holds`,
        [
          `either this app's ${RELEASE_MANIFEST} and lock were edited together (compare them with git log), or the release's tag moved in ${repo}`,
        ]
      )
    }
    fetched[name] = { dir, files: out.files, modes: out.modes, version, commit: out.commit }
  }

  // 3. The hand-over.
  if (!options.handedOver && options.handover !== false) {
    return handOver({
      root,
      argv: args.repo !== null ? withRepoArg(options.argv, repo) : options.argv,
      repo,
      base: fetched.base,
      target: fetched.target,
      ownership,
      log,
      warn,
      refuse,
    })
  }

  // 4–5. The plan: every decision, before any write.
  const workDir = workDirOf(root, target)
  const plan = planUpgrade({
    root,
    base: fetched.base,
    target: fetched.target,
    source: { repo, override: args.repo !== null },
    workDir,
    format: options.format,
    today: options.today,
    comparePlugin: options.comparePlugin,
    heldBase: heldBaseReader(mirror.dir),
  })
  const rootRel = `${UPGRADE_DIR}/${target}`
  if (plan.status === 'refused') {
    const report = writeReport(workDir, plan, { rootRel })
    for (const r of plan.refusals) {
      warn(`kit:upgrade: refused: ${r.reason}`)
      for (const d of r.details) warn(`  ${d}`)
      if (r.ways.length) warn('Ways out:')
      for (const w of r.ways) warn(`  ${w}`)
    }
    warn(`Nothing in the app was written. The report: ${path.relative(root, report.md)}`)
    return { exitCode: EXIT.refused, plan, report }
  }
  if (!args.apply) {
    const report = writeReport(workDir, plan, { rootRel })
    log(summaryLines(plan).join('\n'))
    for (const line of runsCodeOutput(plan, rootRel)) log(line)
    for (const line of heldOutput(plan, rootRel)) log(line)
    log(
      `\nThe plan: ${path.relative(root, report.md)}. Nothing was written; \`--apply\` writes it.`
    )
    log(itemsLine(plan, { applied: false }))
    return { exitCode: EXIT.ok, plan, report }
  }
  // An installed plugin this release could not be compared with, or does not fit: said first.
  for (const line of pluginWarnings(plan)) warn(line)
  return applyPlan({
    root,
    plan,
    workDir,
    rootRel,
    run: options.run ?? spawnRunner(root),
    formatWritten: options.formatWritten ?? biomeInPlace(root),
    log,
    warn,
    afterWrite: options.afterWrite,
  })
}

/**
 * The "Files that run code" section as the plan prints it, the diffs' paths under `rootRel`; no
 * lines when the list is empty.
 */
export function runsCodeOutput(plan, rootRel) {
  const lines = runsCodeLines(plan.runsCode ?? [], p => `${rootRel}/${p}`)
  if (lines.length === 0) return []
  return ['', `${RUNS_CODE_HEADING} (${plan.runsCode.length}):`, RUNS_CODE_INTRO, ...lines]
}

/**
 * The tool's last line: how many items the report leaves, and that the gate has not run (an
 * upgrade is done when its items are settled and the gate passes: `/rf-upgrade` says how).
 */
export function itemsLine(plan, { applied }) {
  const n = (plan.items ?? []).length
  const held = (plan.packages?.held ?? []).length
  return `${n} item${n === 1 ? '' : 's'} left${held ? ` (${held} held package file${held === 1 ? '' : 's'} first)` : ''} in report.json \`items\`${applied ? '' : ' once applied'}; the gate has not run.`
}

/** The package files the plan holds against a conflict, as the plan prints them. */
export function heldOutput(plan, rootRel) {
  const held = plan.packages?.held ?? []
  if (held.length === 0) return []
  return [
    '',
    `Held package files (${held.length}): both the app and the release changed the same lines, so the app's file is kept as it is and recorded in .rocketflare.lock.json \`held\`:`,
    ...held.map(
      h =>
        `  - ${h.path} (merged from ${h.base}): ${h.conflict ? `the merge is ${rootRel}/${h.conflict}, ` : ''}the kit's diff ${rootRel}/${h.diff}`
    ),
  ]
}

/**
 * One `warning:` line per installed plugin the target could not be compared with, and one line per
 * plugin that does not fit it (an item in the report: the upgrade goes ahead).
 */
function pluginWarnings(plan) {
  return (plan.plugins ?? []).flatMap(x =>
    x.status === 'cannot-compare'
      ? [`  warning: ${x.id}: ${x.reason}`]
      : x.status === 'incompatible'
        ? [
            `  plugin ${x.id} does not fit ${plan.to}: ${(x.members ?? []).map(m => `${m.member} (${m.change})`).join(', ') || x.reason || 'see the report'}`,
          ]
        : []
  )
}

/** A few lines a person reads first. */
export function summaryLines(plan) {
  const s = plan.scaffold
  const p = plan.packages
  const n = (xs, word) => `${xs.length} ${word}`
  return [
    plan.from === plan.to && plan.fromCommit
      ? `Upgrade ${plan.from} (commit ${plan.fromCommit.slice(0, 12)}) → ${plan.to} cut again (commit ${plan.commit.slice(0, 12)})`
      : `Upgrade ${plan.from} → ${plan.to} (commit ${plan.commit.slice(0, 12)})`,
    ...(plan.source?.override ? [`  source: ${plan.source.repo} (--repo, this run only)`] : []),
    `  packages: ${n(p.swapped, 'changed')}, ${n(p.added, 'added')}, ${n(p.removed, 'removed')}, ${n(p.patched, 'patched')} (merged), ${n(p.ejected, 'ejected')} (left alone); files: ${n(p.merged ?? [], 'merged with the app’s edits')}, ${n(p.held ?? [], 'held (conflict)')}`,
    `  copied-out originals changed: ${plan.copyOuts.length}`,
    `  scaffold: ${n(s.replaced, 'replaced')}, ${n(s.added, 'added')}, ${n(s.removed, 'removed')}; left alone: ${n(s.changedByApp, 'changed by the app')}, ${n(s.ownSinceBirth, "the app's own since birth")}, ${n(s.deletedByApp, 'deleted by the app')}, ${n(s.appFileThere, 'new where the app has a file')}, ${n(s.skippedSurface, 'of removed parts')}`,
    `  porting notes: ${plan.notes.length}${plan.notes.some(x => x.manual) ? ' (steps for a person)' : ''}; files to write: ${plan.writes.length}`,
    ...((plan.plugins ?? []).length
      ? [
          `  plugins (never written): ${(plan.plugins ?? []).map(x => `${x.id} ${x.status}`).join(', ')}`,
          ...pluginWarnings(plan),
        ]
      : []),
  ]
}

// ------------------------------------------------------------------ the hand-over

const KIT_MIRROR_REL = `${UPGRADE_DIR}/kit.git`

/** `--repo`'s value as the mirror records it: a local folder made absolute, a URL as given. */
function repoArg(value) {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value) || /^[^/\\]+@[^:]+:/.test(value)) return value
  const abs = path.resolve(value)
  return existsSync(abs) ? abs : value
}

/** `argv` with `--repo` set to `repo` (made absolute), for the upgrader handed over to. */
function withRepoArg(argv, repo) {
  const out = []
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--repo') {
      i += 1
      continue
    }
    if (argv[i].startsWith('--repo=')) continue
    out.push(argv[i])
  }
  return [...out, '--repo', repo]
}

/**
 * `{ held, now }` when `kit.repo` names a different commit for the tag `version` than the mirror
 * holds (a fetch does not move a tag it already has), or null: the same, or `kit.repo` unreachable.
 */
function movedTag(mirror, version) {
  const held = tagCommit(mirror, version)
  const r = mirror.quiet(
    ['ls-remote', '--tags', 'origin', `refs/tags/${version}`, `refs/tags/${version}^{}`],
    { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }
  )
  if (!r.ok || !held) return null
  const lines = r.out
    .split('\n')
    .filter(Boolean)
    .map(l => l.split('\t'))
  const peeled = lines.find(([, ref]) => ref.endsWith('^{}')) ?? lines[0]
  if (!peeled) return null
  return peeled[0] === held ? null : { held, now: peeled[0] }
}

/** What `extractTree` returns, from the mirror alone, for a tree already written. */
function listedTree(gitDir, ref) {
  const listed = listTree(gitDir, ref)
  if ('problems' in listed) return listed
  const r = spawnSync('git', ['rev-parse', `${ref}^{commit}`], { cwd: gitDir, encoding: 'utf8' })
  return {
    commit: r.stdout.trim(),
    files: listed.entries.map(e => e.path).sort(byteOrder),
    modes: Object.fromEntries(listed.entries.map(e => [e.path, e.kind])),
  }
}

function handOver({ root, argv, repo, base, target, ownership, log, warn, refuse }) {
  let toolsDir = path.join(target.dir, 'packages', 'kit-tools')
  if (
    ownership.packages['kit-tools']?.mode === 'patch' &&
    existsSync(path.join(root, PATCHES_DIR, 'kit-tools.patch'))
  ) {
    const dest = path.join(workDirOf(root, target.version), 'handover', 'packages', 'kit-tools')
    rmSync(dest, { recursive: true, force: true })
    mkdirSync(path.dirname(dest), { recursive: true })
    cpSync(toolsDir, dest, { recursive: true, verbatimSymlinks: true })
    const patched = applyToolsPatch(root, dest, path.join(base.dir, 'packages', 'kit-tools'))
    if (patched.problems.length) {
      // The release's own upgrader runs as released; the app's kit-tools files are merged like
      // any other package's.
      warn(
        'kit:upgrade: the app’s patch to kit-tools does not apply to the release’s kit-tools, so the release’s upgrader runs as released:'
      )
      for (const p of patched.problems) warn(`  ${p}`)
    } else toolsDir = dest
  }
  const bin = path.join(toolsDir, 'bin', 'upgrade.mjs')
  if (!existsSync(bin))
    return refuse(`release ${target.version} has no packages/kit-tools/bin/upgrade.mjs`)
  log(
    `Handing over to release ${target.version}'s own upgrader, commit ${target.commit.slice(0, 12)} of ${repo} (${path.relative(root, bin)}): from here the release's code runs on this machine and plans${argv.includes('--apply') ? ' and writes' : ''}. ${UNSIGNED}`
  )
  const r = spawnSync(
    process.execPath,
    [bin, ...argv.filter(a => a !== '--no-fetch'), '--no-fetch'],
    {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, [UPGRADE_ROOT_ENV]: root },
    }
  )
  if (r.status === null) {
    warn(
      `kit:upgrade: release ${target.version}'s upgrader did not run: ${r.error?.message ?? r.signal}`
    )
    return { exitCode: EXIT.refused }
  }
  return { exitCode: r.status }
}

/**
 * Carry `patches/kit-tools.patch` from the base release's kit-tools (`baseTools`) to the target's
 * copy at `dest`. `{ problems }`.
 */
function applyToolsPatch(root, dest, baseTools) {
  const prefix = 'packages/kit-tools/'
  const parsed = parsePatch(readFileSync(path.join(root, PATCHES_DIR, 'kit-tools.patch'), 'latin1'))
  if ('error' in parsed) return { problems: [parsed.error] }
  const problems = []
  const writes = []
  for (const part of parsed.files) {
    const rel = part.newPath ?? part.oldPath
    if (!rel.startsWith(prefix)) {
      problems.push(`${rel}: outside ${prefix}`)
      continue
    }
    const file = rel.slice(prefix.length)
    const abs = path.join(dest, file)
    const problem = writeProblem(dest, file)
    if (problem) {
      problems.push(`${rel} ${problem}`)
      continue
    }
    const text = part.oldPath === null ? '' : existsSync(abs) ? readFileSync(abs, 'latin1') : null
    if (text === null) {
      problems.push(`${rel}: the release does not ship it`)
      continue
    }
    const baseAbs = path.join(baseTools, file)
    const baseText =
      part.oldPath !== null && existsSync(baseAbs) ? readFileSync(baseAbs, 'latin1') : text
    const out = applyFilePatchAcross(baseText, text, part)
    if ('error' in out) problems.push(`${rel}: ${out.error}`)
    else writes.push([abs, part.newPath === null ? null : out.text])
  }
  if (problems.length) return { problems }
  for (const [abs, text] of writes) {
    if (text === null) rmSync(abs, { force: true })
    else {
      mkdirSync(path.dirname(abs), { recursive: true })
      writeFileSync(abs, Buffer.from(text, 'latin1'))
    }
  }
  return { problems: [] }
}

// ------------------------------------------------------------------ held files

/**
 * A reader of a held package file at the release it was held at, from the kit's mirror (`gitDir`):
 * `(version, rel) => { entry }` (null when that release did not ship the file) or `{ error }`. The
 * file must hash as that release's own `release.json` lists it.
 */
export function heldBaseReader(gitDir) {
  const git = args =>
    spawnSync('git', args, { cwd: gitDir, maxBuffer: 256 * 1024 * 1024, encoding: 'buffer' })
  const manifests = new Map()
  return (version, rel) => {
    if (!VERSION_RE.test(version)) return { error: `${JSON.stringify(version)} is not a release` }
    const ref = `refs/tags/${version}`
    if (!manifests.has(version)) {
      const r = git(['cat-file', 'blob', `${ref}:${RELEASE_MANIFEST}`])
      let m = null
      try {
        m = r.status === 0 ? JSON.parse(r.stdout.toString('utf8')) : null
      } catch {}
      manifests.set(version, m)
    }
    const manifest = manifests.get(version)
    if (!manifest?.packages) return { error: `the kit's mirror has no release ${version}` }
    const placed = sealedPackageOf(rel)
    const listed = placed ? (manifest.packages[placed.id]?.files?.[placed.file] ?? null) : null
    if (listed === null) return { entry: null }
    const tree = git(['ls-tree', ref, '--', rel])
    const mode = tree.status === 0 ? tree.stdout.toString('utf8').split(' ')[0] : ''
    const blob = git(['cat-file', 'blob', `${ref}:${rel}`])
    if (blob.status !== 0) return { error: `release ${version} has no ${rel}` }
    const bytes =
      mode === '120000' ? Buffer.from(blob.stdout.toString('utf8'), 'utf8') : blob.stdout
    if (hashBytes(bytes) !== listed)
      return { error: `release ${version}'s ${rel} does not hash as its release.json lists` }
    const kind = mode === '100755' ? 'exec' : mode === '120000' ? 'symlink' : 'file'
    return { entry: { kind, bytes } }
  }
}

// ------------------------------------------------------------------ applying

function writeState(workDir, state) {
  writeFileSync(path.join(workDir, 'state.json'), formatJson(state))
}

/** True when a file (or link) remains anywhere under the folder `abs`. */
function hasFiles(abs) {
  for (const e of readdirSync(abs, { withFileTypes: true })) {
    if (!e.isDirectory() || hasFiles(path.join(abs, e.name))) return true
  }
  return false
}

function isLink(abs) {
  try {
    return lstatSync(abs).isSymbolicLink()
  } catch {
    return false
  }
}

/** Remove the folders a delete left empty, up to (not including) the root. */
function pruneEmpty(root, rel) {
  let dir = path.dirname(rel)
  while (dir !== '.' && dir !== '') {
    const abs = path.join(root, dir)
    try {
      if (readdirSync(abs).length > 0) return
      rmdirSync(abs)
    } catch {
      return
    }
    dir = path.dirname(dir)
  }
}

/**
 * Write one planned entry. A file or link already there is removed first, so a write never follows
 * a link; a folder there is removed only when no file is left in it (the plan's deletions, which
 * come first, emptied it).
 */
export function writeEntry(root, w) {
  const problem = writeProblem(root, w.path)
  if (problem && !(problem === 'is a folder in the app' && w.kind !== 'delete')) {
    throw new Error(`refusing to write ${w.path}: it ${problem}`)
  }
  const abs = path.join(root, w.path)
  let st = null
  try {
    st = lstatSync(abs)
  } catch {}
  if (st?.isDirectory()) {
    if (w.kind === 'delete' || hasFiles(abs))
      throw new Error(`refusing to write ${w.path}: it is a folder in the app`)
    rmSync(abs, { recursive: true, force: true })
  } else if (st) {
    rmSync(abs, { force: true })
    if (existsSync(abs) || isLink(abs)) throw new Error(`cannot remove ${w.path} before writing it`)
  }
  if (w.kind === 'delete') {
    pruneEmpty(root, w.path)
    return
  }
  mkdirSync(path.dirname(abs), { recursive: true })
  // Written beside itself and renamed into place: a run killed mid-write leaves the old file or
  // the new one, never part of one (and a stray `.rf-upgrade-<pid>` that `git clean` removes).
  const temp = `${abs}.rf-upgrade-${process.pid}`
  rmSync(temp, { force: true })
  if (w.kind === 'symlink') symlinkSync(w.bytes.toString('utf8'), temp)
  else {
    writeFileSync(temp, w.bytes)
    if (w.kind === 'exec') chmodSync(temp, 0o755)
  }
  renameSync(temp, abs)
}

/** The `.sql` files under the migrations folder, sorted. */
function migrationFiles(root) {
  try {
    return readdirSync(path.join(root, MIGRATIONS_DIR))
      .filter(f => f.endsWith('.sql'))
      .sort(byteOrder)
  } catch {
    return []
  }
}

/**
 * After `drizzle-kit generate`: a question it stopped on (or a run stopped as stuck) is recorded
 * in `plan.database.prompts`, and every destructive statement of each migration it wrote in
 * `plan.database.destructive` (`./destructive-sql.mjs`). Each becomes an item. `{ failed }`: true
 * only when it failed for another reason.
 */
function readGenerated(root, plan, r, before) {
  const output = r.output ?? ''
  const lines = output.split('\n')
  const asked = lines.find(l => DRIZZLE_PROMPT.test(l))
  const errored = r.status === 0 ? lines.find(l => ERROR_LINE.test(l)) : undefined
  if (asked || errored || r.timedOut) {
    plan.database.prompts.push(
      asked
        ? `drizzle-kit generate stopped to ask: ${asked.trim()} Run \`pnpm db:generate\` in a terminal and answer it`
        : errored
          ? `drizzle-kit generate exited 0 but printed an error, so no migration may have been written: ${errored.trim()} Run \`pnpm db:generate\` in a terminal`
          : `drizzle-kit generate ran past ${CAPTURE_TIMEOUT_MS / 1000} s and was stopped (most likely waiting on a question). Run \`pnpm db:generate\` in a terminal`
    )
    return { failed: false }
  }
  if (r.status !== 0) return { failed: true }
  for (const file of migrationFiles(root).filter(f => !before.includes(f))) {
    const rel = `${MIGRATIONS_DIR}/${file}`
    plan.database.generated.push({ path: rel })
    let flagged
    let review = []
    try {
      const sql = readFileSync(path.join(root, rel), 'utf8')
      flagged = destructiveStatements(sql)
      review = reviewStatements(sql)
    } catch (err) {
      flagged = [
        {
          index: 0,
          line: 1,
          text: '',
          kind: 'unreadable',
          why: `cannot be read as SQL: ${err.message}`,
        },
      ]
    }
    for (const f of flagged) {
      plan.database.destructive.push({
        path: rel,
        line: f.line,
        text: f.text,
        kind: f.kind,
        why: f.why,
      })
    }
    for (const f of review) {
      plan.database.review.push({ path: rel, line: f.line, text: f.text, kind: f.kind, why: f.why })
    }
  }
  return { failed: false }
}

/**
 * The `format` step: the scaffold files the upgrade wrote, formatted in place by the release's
 * Biome, then their lock hashes taken again, so the next upgrade finds them untouched. The lock is
 * written whole, beside itself, last. A formatter that fails re-hashes nothing. Also run on its own
 * by `node packages/kit-tools/bin/upgrade.mjs --format-written <files…>`, the step's resume line.
 */
export function formatAndRelock(root, files, formatWritten) {
  const r = formatWritten(files)
  if (r.status !== 0) return r
  const read = readLock(root)
  if ('error' in read) return { status: 1, error: read.message }
  const scaffold = { ...(read.lock.scaffold ?? {}) }
  for (const rel of files) {
    if (!(rel in scaffold) || !existsSync(path.join(root, rel))) continue
    scaffold[rel] = scaffoldHash(rel, readFileSync(path.join(root, rel)))
  }
  const text = formatLock({ ...read.lock, scaffold: sortedHashes(scaffold) })
  if (text !== read.text) {
    writeEntry(root, { path: LOCK_FILE, kind: 'file', bytes: Buffer.from(text, 'utf8') })
  }
  return { status: 0 }
}

function applyPlan({ root, plan, workDir, rootRel, run, formatWritten, log, warn, afterWrite }) {
  // The tree is checked once more: nothing may have changed since the plan read it.
  const status = spawnSync('git', ['status', '--porcelain', '--untracked-files=all'], {
    cwd: root,
    encoding: 'utf8',
  })
  if (status.status !== 0 || status.stdout.trim() !== '') {
    warn(
      'kit:upgrade: refused: the git tree changed while the upgrade was planning. Nothing was written.'
    )
    return { exitCode: EXIT.refused, plan }
  }
  mkdirSync(workDir, { recursive: true })
  // Said before the first write too, for a run that went straight to `--apply`.
  for (const line of runsCodeOutput(plan, rootRel)) log(line)
  const commands = plan.commands.map(c => ({
    id: c.id,
    command: [c.cmd, ...c.args].join(' '),
    status: 'not run',
  }))
  const state = {
    format: 1,
    from: plan.from,
    to: plan.to,
    phase: 'writing',
    written: 0,
    of: plan.writes.length,
    commands,
    undo: UNDO,
  }
  writeState(workDir, state)
  plan.status = 'writing'
  writeReport(workDir, plan, {
    rootRel,
    run: {
      summary:
        'The upgrade was writing files when this report was written; if it is still this, it stopped part way. Undo with git, below, and run it again.',
      commands,
      installed: false,
    },
  })
  for (const [i, w] of plan.writes.entries()) {
    writeEntry(root, w)
    state.written = i + 1
    // Recorded after each write, so a run killed between two writes says how far it got.
    writeState(workDir, state)
    afterWrite?.(i, w.path)
  }
  state.phase = 'commands'
  writeState(workDir, state)
  log(`Wrote ${plan.writes.length} file${plan.writes.length === 1 ? '' : 's'}.`)

  let failed = null
  let installed = false
  for (const [i, c] of plan.commands.entries()) {
    log(`\n▸ ${commands[i].command}`)
    // Recorded before and after each command, so a run killed mid-command says which.
    commands[i].status = 'running'
    writeState(workDir, state)
    const migrationsBefore = c.id === 'db-generate' ? migrationFiles(root) : []
    const r = c.internal
      ? formatAndRelock(root, c.files ?? [], formatWritten)
      : c.capture
        ? run(c.cmd, c.args, { capture: true })
        : run(c.cmd, c.args)
    if (c.id === 'install') installed = true
    if (c.id === 'db-generate') {
      const { failed } = readGenerated(root, plan, r, migrationsBefore)
      if (!failed) {
        commands[i].status = plan.database.prompts.length > 0 ? 'stopped to ask (an item)' : 'done'
        writeState(workDir, state)
        continue
      }
    }
    if (r.status !== 0) {
      commands[i].status = `failed (exit ${r.status}${r.error ? `: ${r.error}` : ''})`
      // The files stay as the upgrade wrote them, their lock hashes too; the item says how to
      // format and re-hash them once Biome runs.
      if (c.id === 'format')
        plan.formatFailed = {
          files: c.files ?? [],
          command: commands[i].command,
          error: r.error ?? null,
        }
      failed = i
      break
    }
    commands[i].status = 'done'
    writeState(workDir, state)
  }
  const rest = failed === null ? [] : commands.slice(failed)
  const resume = rest.length ? rest.map(c => c.command).join(' && ') : null
  state.phase = failed === null ? 'done' : 'failed'
  writeState(workDir, state)
  plan.status = failed === null ? 'applied' : 'failed'
  // What the commands found (a destructive migration, a question) joins the items.
  plan.items = planItems(plan)
  for (const d of plan.database.destructive) {
    warn(`  migration ${d.path}:${d.line}: ${d.kind}: ${d.why}`)
  }
  for (const d of plan.database.review ?? []) {
    warn(`  migration ${d.path}:${d.line}: to read: ${d.kind}: ${d.why}`)
  }
  for (const q of plan.database.prompts) warn(`  ${q}`)
  const runInfo = {
    summary:
      failed === null
        ? `Applied: ${plan.writes.length} files written, every command passed. Nothing was committed and the gate has not run: settle the report's items, run \`pnpm gate\`, then commit.`
        : `Stopped: ${commands[failed].command} ${commands[failed].status}. Every planned file was written; the commands after it did not run.`,
    resume,
    commands,
    installed,
  }
  const report = writeReport(workDir, plan, { rootRel, run: runInfo })
  log(`\n${runInfo.summary}`)
  if (resume) log(`To finish, fix what failed, then:\n  ${resume}`)
  log(`To undo: ${UNDO}${installed ? ' && pnpm install' : ''}`)
  for (const line of heldOutput(plan, rootRel)) log(line)
  log(`The report: ${path.relative(root, report.md)}`)
  log(itemsLine(plan, { applied: true }))
  return { exitCode: failed === null ? EXIT.ok : EXIT.refused, plan, report }
}
