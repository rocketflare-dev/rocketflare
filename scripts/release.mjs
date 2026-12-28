#!/usr/bin/env node
/**
 * Cut a release — the mechanical half, so `packages/kit-tools/bin/release-check.mjs` passes by construction.
 *
 *   node scripts/release.mjs <X.Y.Z> [--date YYYY-MM-DD] [--dry-run] [--skip-plugin-check]
 *                            [--skip-plugins-gate <reason>] [--skip-divergent <reason>]
 *
 * WHICH repository it releases is `resolveRepoRoot` (`release-check.mjs`): `--repo-root <path>`,
 * else the git toplevel of the working directory, else the directory this script lives in.
 *
 * Folds every pending fragment (`docs/upgrades/unreleased/<slug>.md`, one per pull request) and
 * `docs/upgrades/unreleased.md`, when it has entries, into `docs/upgrades/X.Y.Z.md` (`mergeNotes`),
 * fills its `version`, `previous` and `date`, bumps every version file, prepends a `CHANGELOG.md`
 * section, deletes the fragments and writes a fresh empty `unreleased.md`. With no fragment the
 * legacy file is the note, byte for byte, as before fragments existed.
 *
 * Then: commit, `git tag -m "Release X.Y.Z" X.Y.Z && git push origin main X.Y.Z` (SETUP.md 3.7,
 * "The release dance"); for the kit, also the site's changelog (CONTRIBUTING.md, "Cutting a release").
 *
 * **Two kinds of repository run this** (D31). The kit stamps the root `package.json`,
 * `.rocketflare.json`'s `kit.version` and every sealed package's `package.json` (and the vendored
 * example plugin's `plugin.json`); a PLUGIN repository — a checkout with a
 * `rocketflare-plugin.json` and no `.rocketflare.json` — stamps every plugin manifest in it and its
 * `package.json` if it has one. Everything else is identical, because a plugin's releases are read
 * by exactly the same machinery: `previous` chains, the four headings, and `pnpm plugin upgrade`
 * walking the notes between two commits. `releaseContext()` is the whole of the difference.
 *
 * `--plugin <subdir>` (repeatable) resolves that context INSIDE a subdirectory, which is the whole
 * of what a plugin MONOREPO needs: `rocketflare-plugins` holds `plugins/<id>/rocketflare-plugin.json`
 * and nothing at the root, so without it `releaseContext()` answers `unknown` and this exits 1.
 * Every plugin in such a repository ships at ONE version and is tagged plain `X.Y.Z`, with no
 * prefix and no per-plugin namespacing — a tag has to stay resolvable by `ls-remote <repo> <ref>`,
 * which cannot resolve a bare SHA. The accepted cost of that lockstep: a fix to one plugin bumps
 * every plugin's version. Per-plugin tags (`<id>-vX.Y.Z`, #181) are the way off it: `pnpm plugin`,
 * the CI-plugin check below and the plugin matrix already read either form, a plugin's newest
 * release being whichever of its own tag and the lockstep tag is the higher version.
 *
 * In the KIT it additionally refuses a version its CI plugins (`defaultPlugins` plus
 * `.github/ci-plugins.json`) are not ready for (D31, decision 5): every entry must still resolve
 * at the ref the kit pins, and the version being cut must be inside the `kit` range that entry declares. `--skip-plugin-check` is the escape
 * hatch, and it says so loudly.
 *
 * In the KIT it runs kit.yml's `plugins` and `exit` jobs locally (`pnpm ci:local plugins exit`,
 * `runPluginsGate`) after every check and before anything is written, on every release, patches
 * included: CI skips each when a change reaches none of its paths (scripts/lib/job-paths.mjs), so
 * the release is where both are always proven on the tree being tagged. A failure stops the
 * release; `--skip-plugins-gate <reason>` is the escape (an upgrade rehearsal's scratch release,
 * `scripts/rehearse-upgrade.mjs`), printed loudly, as `--skip-divergent` is.
 *
 * In the KIT it then runs `pnpm kit:divergent` (`runDivergentGate`): a copy that takes every
 * legitimate app choice in `scripts/lib/divergent-recipe.mjs` must gate green, and no CI job runs
 * it. A failure stops the release; `--skip-divergent <reason>` is the escape, printed loudly, as
 * `--skip-plugin-check` is.
 *
 * In the KIT every published plugin must work on it: each one's `kit` range must admit the version
 * (`kitRangeProblems`), and the plugin matrix (`.github/workflows/plugin-matrix.yml`, #180) must
 * pass on `main`. It is dispatched first, so it overlaps the local gates, and waited for before
 * anything is written (`--matrix-wait`, 10 minutes). A release run again on the same `main` reads
 * the run it has rather than dispatching another. A red plugin, no verdict, or no `gh` stops the
 * release: nothing tests the tag afterwards. `--skip-matrix <reason>` is the escape, printed loudly.
 *
 * In the KIT, when the tree has a ledger (`packages/kit-tools/ledger`), it refuses a STALE one (the tag's files
 * are the released ledger, the baseline the next release is held to) and then holds every public
 * export changed since the previous release to the fragments' `exports` and the deprecation age,
 * with this version (`scripts/lib/ledger-diff.mjs`); the note gains an `exports` front-matter
 * list and a table in "What changed". A previous release with no ledger (every release before
 * 1.0.0) is no baseline: nothing to hold, and this release's ledger becomes the first.
 *
 * In the KIT the REPLANT release (`REPLANT_RELEASE`,
 * `packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs`) is marked by a fragment saying
 * `replant: true`: the note gains `replant: true` and opens with the notice that a copy below it
 * replants rather than ports, and the field is refused on any other version.
 *
 * In the KIT it also WARNS, never fails, when the changes since the previous tag touch the paths
 * a security audit should see first (`AUDIT_CADENCE_GLOBS`, `.claude/skills/rf-security/guide.md` "Cadence").
 *
 * Exit 0 ok · 1 error · 2 usage.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  findPluginManifests,
  fragmentCheckOptions,
  listFragments,
  releaseNotes,
  resolveRepoRoot,
} from '../packages/kit-tools/bin/release-check.mjs'
import { globToRegExp } from '../packages/kit-tools/src/gate/gate-changed.mjs'
import {
  kitRangeAdmits,
  PLUGIN_MANIFEST_FILE,
} from '../packages/kit-tools/src/plugins/internal/plugin-lib.mjs'
import { PACKAGE_PLUGIN_MANIFEST } from '../packages/kit-tools/src/plugins/package/plugin-package.mjs'
import {
  ensureMirror,
  mirrorDirFor,
  PLUGIN_MIRROR_ROOT,
} from '../packages/kit-tools/src/repository/git-lib.mjs'
import {
  MANIFEST_FILE,
  readManifest,
} from '../packages/kit-tools/src/repository/internal/manifest.mjs'
import {
  kitDir,
  kitFile,
  kitFiles,
  kitKeyOf,
} from '../packages/kit-tools/src/repository/kit-files.mjs'
import { isKitRepository } from '../packages/kit-tools/src/repository/kit-repository.mjs'
import { isEntry } from '../packages/kit-tools/src/repository/repo-paths.mjs'
import {
  changelogSection,
  defaultPluginProblems,
  exportDeclarations,
  fragmentProblems,
  fragmentRank,
  fragmentsDir,
  isReplantNote,
  matchesAny,
  NOTE_HEADINGS,
  noteLengthWarning,
  parseNote,
  prependChangelogSection,
  preReplantLine,
  REPLANT_RELEASE,
  replantNotice,
  sectionOf,
  VERSION_RE,
} from '../packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs'
import { kitPackageIds } from '../packages/kit-tools/src/upgrade/release-manifest.mjs'
import { caseOnlyRenames } from '../packages/kit-tools/src/upgrade/upgrade-plan.mjs'
import { ciPluginEntries, readCiPlugins } from './default-plugins.mjs'
import { writeReleaseManifest } from './kit-manifest.mjs'
import { changedFiles, jobVerdict, kitOnlyGlobs } from './lib/job-paths.mjs'
import { LEDGER_DIR, ledgerGate, noteExports, withExports } from './lib/ledger-diff.mjs'
import { jobVerdicts, publishedPlugins } from './plugin-matrix.mjs'

/** Where this SCRIPT lives — the last resort, and what the exported seams default to. */
const SCRIPT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const abs = (root, p) => path.join(root, p)
const read = (root, p) => readFileSync(abs(root, p), 'utf8')
const out = (...lines) => {
  for (const l of lines) process.stdout.write(`${l}\n`)
}
const warn = (...lines) => {
  for (const l of lines) process.stderr.write(`${l}\n`)
}

export const USAGE = [
  'usage: node scripts/release.mjs <X.Y.Z> [--plugin <subdir>]... [--date YYYY-MM-DD]',
  '                                [--dry-run] [--skip-plugin-check] [--repo-root <path>]',
  '                                [--skip-matrix <reason>] [--matrix-wait <minutes>]',
  '                                [--skip-plugins-gate <reason>] [--skip-divergent <reason>]',
].join('\n')

/** Match `"version": "x"` at the top level of a JSON file (two-space indent, so exactly one). */
const TOP_LEVEL_VERSION = /^( {2}"version":\s*)"[^"]+"/m

/**
 * Which repository is this, and what does a release stamp here?
 *
 * `kit` — `.rocketflare.json` with no `app` block. `app` — somebody's product, whose release
 * discipline is its own. `plugin` — a `rocketflare-plugin.json` at the root (D31), which is the
 * whole of what makes a repository a plugin.
 */
export function releaseContext(root = SCRIPT_ROOT, { repoRoot = root } = {}) {
  const at = p => path.join(root, p)
  // Every path in a context is relative to the REPOSITORY root, because that is what each consumer
  // joins against. For the kit and a single-plugin repository `root` IS the repository
  // root and this is the identity; only a monorepo's `--plugin plugins/<id>` makes it move.
  const rel = p => path.relative(repoRoot, path.join(root, p)).split(path.sep).join('/')

  if (existsSync(at(MANIFEST_FILE))) {
    const manifest = JSON.parse(readFileSync(at(MANIFEST_FILE), 'utf8'))
    if (!isKitRepository(manifest)) return { kind: 'app' }
    return {
      kind: 'kit',
      notesDir: rel('docs/upgrades'),
      changelog: 'CHANGELOG.md',
      versionFiles: [
        { file: 'package.json', pattern: TOP_LEVEL_VERSION, label: 'version' },
        {
          file: MANIFEST_FILE,
          pattern: /("kit":\s*\{[^}]*?"version":\s*)"[^"]+"/,
          label: 'kit.version',
        },
        // Every package the kit's release manifest lists ships at the kit's version: the kit
        // packages, and the vendored
        // example plugin's package, its plugin manifest and its surface's recorded version, since
        // it upgrades with the kit.
        ...kitPackageIds(repoRoot).flatMap(id => [
          { file: `packages/${id}/package.json`, pattern: TOP_LEVEL_VERSION, label: 'version' },
          ...(id.startsWith('plugin-')
            ? [{ file: `packages/${id}/plugin.json`, pattern: TOP_LEVEL_VERSION, label: 'version' }]
            : []),
        ]),
        ...kitPackageIds(repoRoot)
          .filter(id => id.startsWith('plugin-'))
          .map(id => ({
            file: MANIFEST_FILE,
            pattern: new RegExp(
              `("id":\\s*"${id.slice('plugin-'.length)}",[\\s\\S]*?"source":\\s*\\{[^}]*?"version":\\s*)"[^"]+"`
            ),
            label: `surfaces.${id.slice('plugin-'.length)}.source.version`,
          })),
      ],
    }
  }
  // A plugin: a tree plugin's `rocketflare-plugin.json` (0.x), or a plugin package's `plugin.json`
  // beside its `package.json` (1.0).
  const pluginManifest = existsSync(at(PLUGIN_MANIFEST_FILE))
    ? PLUGIN_MANIFEST_FILE
    : existsSync(at(PACKAGE_PLUGIN_MANIFEST)) && existsSync(at('package.json'))
      ? PACKAGE_PLUGIN_MANIFEST
      : null
  if (pluginManifest) {
    let id = null
    try {
      id = JSON.parse(readFileSync(at(pluginManifest), 'utf8')).id ?? null
    } catch {
      // A manifest that will not parse is still a plugin directory; `release-check --tag` is what
      // reports it. Falling back to the directory name keeps the changelog label readable.
      id = path.basename(root)
    }
    // EVERY plugin manifest in the repository, not only this one, plus the root `package.json`.
    // Lockstep: one release, one version, one tag — and a manifest left at the old number is not
    // cosmetic, because it is what a host records as the installed version.
    //
    // The ANCHOR (`apps/web/src/plugins/<id>/plugin.json`) is deliberately NOT stamped, though a
    // release briefly did. It carried the version a second time, by hand, and a stale one failed
    // every install; it is a COPY written by `pnpm plugin add` now, so the duplicate it was
    // compensating for is gone. Stamping a generated file only invites the two to disagree again.
    // `requires.pluginApi` is untouched for a different reason: which kit contract a plugin
    // compiles against is a different question from which release shipped it, and it is nested, so
    // the two-space `TOP_LEVEL_VERSION` anchor cannot reach it.
    const manifests = [...new Set([...findPluginManifests(repoRoot), rel(pluginManifest)])]
    return {
      kind: 'plugin',
      id,
      notesDir: rel('docs/upgrades'),
      // The CHANGELOG is the REPOSITORY's, never a plugin's: a monorepo keeps one index for one
      // lockstep version, and in a single-plugin repository this is the same path it always was.
      changelog: 'CHANGELOG.md',
      versionFiles: [
        ...manifests
          .sort()
          .flatMap(file =>
            path.posix.basename(file) === PACKAGE_PLUGIN_MANIFEST
              ? [file, `${path.posix.dirname(file)}/package.json`]
              : [file]
          )
          .map(file => ({ file, pattern: TOP_LEVEL_VERSION, label: 'version' })),
        { file: 'package.json', pattern: TOP_LEVEL_VERSION, label: 'version' },
      ],
    }
  }
  return { kind: 'unknown' }
}

/**
 * The paths where a change deserves a security audit before it ships (`.claude/skills/rf-security/guide.md`,
 * "Cadence"): authentication, tenant scoping and row-level security, the identity and plugin
 * seams, and how the model is handed tools. A release touching one prints a WARNING, never a
 * failure, recommending a diff-scoped `standard` audit (`/rf-security standard <prev>..HEAD`).
 *
 * A kit package's files are named by package and subpath (`kit-core/identity/**`,
 * `./lib/kit-files.mjs`), so the list follows the packages when they move; the app's own by path.
 */
export const AUDIT_CADENCE_GLOBS = Object.freeze([
  // Authentication: sign-in, sessions, keys, magic links, OAuth/OIDC providers, IdP-managed
  // tenancy and admission, the auth routes
  'kit-core/identity/**',
  'apps/web/src/api/routes/auth/**',
  'apps/web/src/units/sso.ts',
  'kit-core/http/middleware/auth',
  'kit-core/http/middleware/csrf',
  'kit-core/http/middleware/internal/permissions',
  'kit-core/http/middleware/public-mounts',
  // Tenancy, roles, row visibility and row-level security
  'kit-core/permissions/**',
  'kit-core/features/internal/resolve',
  'packages/shared/src/permissions.ts',
  'kit-core/db/internal/tenant-scope',
  'kit-core/db/internal/rls',
  // The identity and plugin seams
  'kit-sdk/identity*',
  'kit-sdk/auth',
  'kit-sdk/access',
  'kit-sdk/secrets',
  'kit-sdk/types',
  'kit-sdk/plugin-types',
  'kit-contracts/plugins/types',
  // AI tool binding and the agent loop
  'kit-ai/tool-loop/**',
  'kit-ai/knowledge/tools/**',
  'kit-agents/runtime/internal/runtime',
  'kit-ai/chat/chat-turn',
])

/**
 * A cadence entry as repo-path globs: a kit key's file, or a glob over keys (the part before the
 * first segment with a `*` is the key of a folder) as the folder where the package is now with the
 * rest of the glob; or an app path as written. A folder the layout gathers from several today
 * (`kit-core/identity`, before kit-core moves) is not one folder: its files whose keys match are
 * listed instead.
 */
export function cadenceGlobs(entry, { repoRoot } = {}) {
  if (!/^kit-[a-z-]+(?:\/|$)/.test(entry)) return [entry]
  const segments = entry.split('/')
  const wild = segments.findIndex(s => s.includes('*'))
  if (wild === -1) return [kitFile(entry, { repoRoot })]
  const head = segments.slice(0, wild).join('/')
  try {
    return [`${kitDir(head, { repoRoot })}/${segments.slice(wild).join('/')}`]
  } catch {
    const pattern = globToRegExp(entry)
    return kitFiles(head, { repoRoot }).filter(f => pattern.test(kitKeyOf(f, { repoRoot }) ?? ''))
  }
}

/** `AUDIT_CADENCE_GLOBS` as repo-path globs over the checkout at `repoRoot` (this one by default). */
export function auditCadenceGlobs({ repoRoot } = {}) {
  return AUDIT_CADENCE_GLOBS.flatMap(e => cadenceGlobs(e, { repoRoot }))
}

/** The changed paths a security audit should look at before the release, in input order. */
export function auditCadencePaths(changed, globs) {
  const list = changed ?? []
  if (list.length === 0) return []
  const patterns = globs ?? auditCadenceGlobs()
  return list.filter(f => matchesAny(f, patterns))
}

/** The warning `pnpm kit:release` prints for those paths, or [] when there are none. */
export function auditCadenceWarning(paths, previous) {
  if (paths.length === 0) return []
  const shown = paths.slice(0, 8).map(p => `    ${p}`)
  if (paths.length > shown.length) shown.push(`    … and ${paths.length - shown.length} more`)
  return [
    `⚠ WARNING: ${paths.length} change(s) since ${previous} touch auth, tenancy/RLS, the identity or`,
    '  plugin seams, or AI tool binding:',
    ...shown,
    `  Run a diff-scoped standard audit first: /rf-security standard ${previous}..HEAD`,
    '  (.claude/skills/rf-security/guide.md, "Cadence"). This is a reminder, not a gate.',
  ]
}

/** Paths changed between `ref` and HEAD, or null when git cannot say (no such tag, no git). */
function changedSince(ref, root) {
  try {
    return execFileSync('git', ['diff', '--name-only', `${ref}..HEAD`], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .split('\n')
      .filter(Boolean)
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- the plugins gate

/** What runs kit.yml's jobs locally: `pnpm ci:local`. */
export const PLUGINS_GATE_SCRIPT = 'scripts/ci-local.mjs'
/** The jobs CI runs only for some paths, and a release runs whatever changed. */
const RELEASE_JOBS = ['plugins', 'exit']

/**
 * kit.yml's `plugins` job (the gate with every CI plugin installed) and its `exit` job (every
 * package's tests in a copy with an edited package), run by `pnpm ci:local plugins exit` in the
 * checkout being released — every kit release, patches included, because CI skips each on a
 * change that reaches none of its paths. `{ ok, lines }`; a failure stops the
 * release before anything is written. A checkout with no `scripts/ci-local.mjs` (a fixture, an
 * old maintenance line) says it was not run. `skip` is the reason given with
 * `--skip-plugins-gate`, printed loudly. `run` and `say` are injected by the tests.
 * The release holds no test-server lock itself: `ci:local` takes it for the run (waiting on another
 * checkout's), and the child inherits the environment, so under a holder its
 * `RF_TEST_LOCK_TOKEN` passes it through rather than waiting on its own ancestor.
 */
export function runPluginsGate({ root, dryRun = false, skip = null, run = spawnSync, say = out }) {
  if (skip) {
    return {
      ok: true,
      lines: [
        `⚠ --skip-plugins-gate: the CI plugins and the edited-package copy were NOT proven on this tree (${skip}).`,
        '  An app with one of those plugins, or with an edited package, may fail its gate on this release.',
      ],
    }
  }
  const script = path.join(root, PLUGINS_GATE_SCRIPT)
  if (!existsSync(script)) {
    return { ok: true, lines: [`⚠ plugins gate not run: ${root} has no ${PLUGINS_GATE_SCRIPT}`] }
  }
  if (dryRun) {
    return {
      ok: true,
      lines: ['… plugins gate: a release runs `pnpm ci:local plugins exit` here first'],
    }
  }
  say(
    '… plugins gate: `pnpm ci:local plugins exit` (every CI plugin installed; an edited package) …'
  )
  const r = run(process.execPath, [script, ...RELEASE_JOBS], { cwd: root, stdio: 'inherit' })
  if (r.status === 0) return { ok: true, lines: ['✔ plugins gate              passed'] }
  return {
    ok: false,
    lines: [
      `error: the plugins gate failed (\`pnpm ci:local plugins exit\` exited ${r.status ?? r.signal ?? 'abnormally'}): nothing was written.`,
      '  The CI plugins, or a copy with an edited package, do not pass on this tree. Fix it (the',
      '  summary above names the job, the step and its log), then run kit:release again.',
    ],
  }
}

// ---------------------------------------------------------------- the divergent copy

/** What proves a legitimately divergent app's gate green: `pnpm kit:divergent`. */
export const DIVERGENT_SCRIPT = 'scripts/divergent.mjs'

/**
 * `pnpm kit:divergent` (the divergent copy, `scripts/lib/divergent-recipe.mjs`, and its whole
 * gate), run in the checkout being released — every kit release, because no CI job runs it. `{ ok,
 * lines }`; a failure stops the release before anything is written. `skip` is the reason given
 * with `--skip-divergent`, printed loudly. A checkout with no `scripts/divergent.mjs` says it was
 * not run. `run` and `say` are injected by the tests.
 */
export function runDivergentGate({
  root,
  dryRun = false,
  skip = null,
  run = spawnSync,
  say = out,
}) {
  if (skip) {
    return {
      ok: true,
      lines: [
        `⚠ --skip-divergent: the divergent copy was NOT proven on this tree (${skip}). An app that`,
        '  made a legitimate choice the recipe holds may fail its gate on this release.',
      ],
    }
  }
  const script = path.join(root, DIVERGENT_SCRIPT)
  if (!existsSync(script)) {
    return { ok: true, lines: [`⚠ divergent copy not run: ${root} has no ${DIVERGENT_SCRIPT}`] }
  }
  if (dryRun) {
    return { ok: true, lines: ['… divergent copy: a release runs `pnpm kit:divergent` here first'] }
  }
  say(
    '… divergent copy: `pnpm kit:divergent` (a copy taking every choice in the recipe, its gate) …'
  )
  const r = run(process.execPath, [script], { cwd: root, stdio: 'inherit' })
  if (r.status === 0) return { ok: true, lines: ['✔ divergent copy            passed'] }
  return {
    ok: false,
    lines: [
      `error: the divergent copy failed (\`pnpm kit:divergent\` exited ${r.status ?? r.signal ?? 'abnormally'}): nothing was written.`,
      '  A legitimate app choice in the recipe fails its gate on this tree: a kit defect. Fix the',
      '  kit (the summary above names the divergence and the log), then run kit:release again.',
    ],
  }
}

// ---------------------------------------------------------------- the plugin matrix (#180)

export const MATRIX_WORKFLOW = 'plugin-matrix.yml'
export const MATRIX_WAIT_MINUTES = 10
const MATRIX_ESCAPE =
  '  Nothing was written. Fix it and run kit:release again, or pass --skip-matrix "<reason>".'

/** `gh` (or `git`) as `{ status, stdout, stderr }`, never a throw: a missing binary is status -1. */
export function runTool(cmd, args, { cwd } = {}) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  if (r.error) return { status: -1, stdout: '', stderr: r.error.message }
  return { status: r.status ?? -1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' }
}

/** A green matrix on the same commit older than this is asked again: a plugin may have released. */
const MATRIX_REUSE_MS = 24 * 60 * 60_000

/** The matrix runs GitHub lists, newest first, or [] when it cannot say. */
function matrixRuns(gh) {
  const list = gh(
    'run',
    'list',
    '--workflow',
    MATRIX_WORKFLOW,
    '--event',
    'workflow_dispatch',
    '--limit',
    '20',
    '--json',
    'databaseId,displayTitle,status,conclusion,url,createdAt'
  )
  if (list.status !== 0) return []
  try {
    return JSON.parse(list.stdout)
  } catch {
    return []
  }
}

/**
 * The request id of a release's own matrix run on `sha` that passed or is still going, or null. Only
 * a release's run (`release-…`): one dispatched by hand may have tested a few plugins.
 */
function reusableRequest(sha, gh, now) {
  for (const r of matrixRuns(gh)) {
    const id = String(r.displayTitle).match(/^Plugin matrix ([0-9a-f]{40}) \[(release-[^\]]+)\]$/)
    if (!id || id[1] !== sha) continue
    if (now() - Date.parse(r.createdAt) > MATRIX_REUSE_MS) continue
    if (r.status !== 'completed' || r.conclusion === 'success') return id[2]
  }
  return null
}

/**
 * Dispatch the plugin matrix against `main` as GitHub has it — the commit this release is cut
 * from — before the local gates, so its ~10 minutes overlap them; or take the run an earlier
 * attempt at this release dispatched on the same commit. Any failure (no `gh`, not logged in, no
 * network, a dispatch refused) returns `{ skipped }` with the reason, and so do local commits the
 * run would not prove: ones on a path a plugin reaches (`JOB_PATHS.plugins`).
 *
 * `run` is the tool runner (`runTool` by default) and `changed` lists the files between two
 * commits, injected so the tests drive them.
 */
export function dispatchPluginMatrix({
  version,
  root,
  run = runTool,
  now = Date.now,
  changed = (from, to) => changedFiles(from, to, { cwd: root }),
}) {
  const gh = (...a) => run('gh', a, { cwd: root })
  if (gh('--version').status !== 0) return { skipped: 'gh is not installed' }
  const remote = run('git', ['ls-remote', 'origin', 'refs/heads/main'], { cwd: root })
  const sha = remote.status === 0 ? remote.stdout.split(/\s/)[0] : ''
  if (!/^[0-9a-f]{40}$/.test(sha)) return { skipped: 'cannot read origin/main' }
  const head = run('git', ['rev-parse', 'HEAD'], { cwd: root }).stdout.trim()
  const unpushed = head !== sha
  if (unpushed) {
    const reach = jobVerdict('plugins', changed(sha, head), { kitOnly: kitOnlyGlobs(root) })
    if (reach.run) {
      return {
        skipped: `HEAD is not origin/main, and a plugin can reach the difference (${reach.reason}): push or pull first`,
      }
    }
  }
  const earlier = reusableRequest(sha, gh, now)
  if (earlier) return { requestId: earlier, sha, unpushed, reused: true }
  const requestId = `release-${version}-${now()}`
  const dispatched = gh(
    'workflow',
    'run',
    MATRIX_WORKFLOW,
    '--ref',
    'main',
    '-f',
    `kit_ref=${sha}`,
    '-f',
    `request_id=${requestId}`
  )
  if (dispatched.status !== 0) {
    return {
      skipped: `gh workflow run failed: ${dispatched.stderr.trim().split('\n')[0] || 'no output'}`,
    }
  }
  return { requestId, sha, unpushed, reused: false }
}

/** The dispatched run, found by the request id `plugin-matrix.yml` puts in its run name. */
const findMatrixRun = (requestId, gh) =>
  matrixRuns(gh).find(r => String(r.displayTitle).includes(requestId)) ?? null

const sleepSync = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

/**
 * Wait (up to `timeoutMs`) for the run and return `{ ok, lines }`: ok only when every plugin job
 * passed. Otherwise the lines name each red plugin with its step, or say why there is no verdict
 * (not dispatched, still running, run not found, gh failing) with the run to watch.
 */
export function awaitPluginMatrix(
  handle,
  { root, run = runTool, sleep = sleepSync, now = Date.now, timeoutMs, pollMs = 20_000 } = {}
) {
  const none = why => ({ ok: false, lines: [`error: no plugin matrix verdict: ${why}`] })
  if (handle.skipped) return none(handle.skipped)
  const gh = (...a) => run('gh', a, { cwd: root })
  const deadline = now() + (timeoutMs ?? MATRIX_WAIT_MINUTES * 60_000)
  let found = null
  for (;;) {
    found = findMatrixRun(handle.requestId, gh) ?? found
    if (found?.status === 'completed' || now() >= deadline) break
    sleep(pollMs)
  }
  if (!found) return none(`its run was not found (gh run list --workflow ${MATRIX_WORKFLOW})`)
  if (found.status !== 'completed') {
    return none(`still running: ${found.url} — gh run watch ${found.databaseId}`)
  }
  const view = gh('run', 'view', String(found.databaseId), '--json', 'jobs')
  let jobs = []
  try {
    jobs = JSON.parse(view.stdout).jobs ?? []
  } catch {}
  return pluginMatrixVerdict(jobVerdicts(jobs), found)
}

/** The verdict of one finished run: `{ ok, lines }`. A run that is red outside a plugin job is red. */
export function pluginMatrixVerdict(verdicts, { url, conclusion = 'success' }) {
  const red = verdicts.filter(v => !v.ok)
  if (red.length > 0) {
    return {
      ok: false,
      lines: red.map(
        v => `error: ${v.plugin} fails on main: ${v.step ?? v.conclusion}, ${v.url ?? url}`
      ),
    }
  }
  if (verdicts.length === 0 || conclusion !== 'success') {
    return { ok: false, lines: [`error: the plugin matrix did not pass (${conclusion}): ${url}`] }
  }
  return {
    ok: true,
    lines: [`✔ plugin matrix              ${verdicts.map(v => v.plugin).join(', ')} pass on main`],
  }
}

/** The published plugins whose own `kit` range does not admit `version`, one line each. */
export function kitRangeProblems(version, plugins) {
  return plugins
    .filter(p => p.kit && !kitRangeAdmits(p.kit, version))
    .map(p => `${p.id} ${p.version} supports kit ${p.kit}`)
}

/** `git ls-remote` as a boolean: does `ref` exist on that remote? The offline-ish fallback. */
function lsRemoteResolves(repo, ref, root = SCRIPT_ROOT) {
  try {
    execFileSync('git', ['ls-remote', '--exit-code', repo, ref], {
      cwd: root,
      stdio: ['ignore', 'ignore', 'pipe'],
      timeout: 30_000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    })
    return true
  } catch {
    return false
  }
}

/** The blobless bare mirror `packages/kit-tools/bin/plugin.mjs` would use for the same repository. */
function openPluginMirror(repo, root = SCRIPT_ROOT) {
  return ensureMirror(repo, mirrorDirFor(repo, abs(root, PLUGIN_MIRROR_ROOT)), {
    cwd: root,
    warn: () => {},
  })
}

/**
 * Resolve one `defaultPlugins` entry: is it still fetchable at the ref the kit pins, and what
 * `kit` range does it declare? The I/O half of `defaultPluginProblems` (D31, decision 5).
 *
 * **The MIRROR is what answers the second half**, and it has to: `git ls-remote` proves a ref
 * exists but cannot read a file out of it, so before this the floor came only from an INSTALLED
 * surface — and the kit does not install its own default plugins. `pnpm kit:release 0.7.0` was
 * therefore refused every single time with "cannot read its declaration", making
 * `--skip-plugin-check` mandatory rather than the loud escape hatch it was written as, which is
 * the same as having no check at all.
 *
 * So: fetch the plugin at its pinned ref into the same blobless mirror `pnpm plugin` already keeps
 * (one clone, cached under `.upgrade/plugins/`), and read `plugin.json` out of it. That
 * is the plugin's own statement AT THE PIN, which is strictly better than an installed surface's
 * record of whatever was true when somebody last installed it.
 *
 * **`kit` is read from the TOP LEVEL only**, exactly as `plugin-lib.mjs`'s `kitRangeOf` and
 * `.github/workflows/plugin-ci.yml` read it. A manifest still carrying the `minKit` floor a kit
 * before 1.0 read is carried out as `minKit`, so the caller can name the field and its
 * replacement.
 *
 * Three fallbacks, each deliberate:
 *
 *   - the mirror cannot be opened (offline, no access) → `ls-remote` proves the ref, and the floor
 *     falls back to the installed surface, or to null, which the caller still reports;
 *   - the ref resolves but carries no manifest → the surface's record, rather than a refusal: an
 *     older plugin release may predate the file;
 *   - the manifest is there but is not JSON → a refusal, because that is a broken plugin rather
 *     than a missing answer.
 *
 * `openMirror` and `lsRemote` are injected so the test can drive every branch without a network.
 */
export function resolveDefaultPlugin(
  entry,
  { manifest = null, openMirror = openPluginMirror, lsRemote = lsRemoteResolves } = {}
) {
  const surface = (manifest?.surfaces ?? []).find(s => s.kind === 'plugin' && s.id === entry.id)
  const recorded = {
    kit: surface?.kit ?? null,
    minKit: surface?.minKit ?? null,
    version: surface?.source?.version ?? null,
  }
  const missingRef = () => ({
    ok: false,
    reason: entry.ref
      ? `no '${entry.ref}' in that repository — release the plugin, or repin the ref`
      : 'the repository is unreachable',
  })

  let mirror = null
  try {
    mirror = openMirror(entry.repo)
  } catch {
    mirror = null
  }
  if (!mirror) {
    if (!lsRemote(entry.repo, entry.ref ?? 'HEAD')) return missingRef()
    return { ok: true, ...recorded }
  }

  // A plugin package's manifest is `plugin.json`; a plugin built for a kit before 1.0 kept it in
  // `rocketflare-plugin.json`, read only to name the field it must change.
  const dir = entry.subdir ? `${entry.subdir.replace(/\/+$/, '')}/` : ''
  // Either tag form (#181), as `plugin add` reads it: a pinned bare `X.Y.Z` is the plugin's own
  // `<id>-vX.Y.Z` when that exists, and no pin is the plugin's newest release of either form.
  const ref =
    mirror.releaseRef(entry.id, entry.ref) ??
    mirror.latestTagFor(entry.id, { manifest: `${dir}${PACKAGE_PLUGIN_MANIFEST}` }) ??
    mirror.latestTagFor(entry.id, { manifest: `${dir}${PLUGIN_MANIFEST_FILE}` }) ??
    'HEAD'
  if (!mirror.resolves(ref)) return missingRef()
  let file = `${dir}${PACKAGE_PLUGIN_MANIFEST}`
  let shown = mirror.tryShow(ref, file)
  if (!shown.ok) {
    file = `${dir}${PLUGIN_MANIFEST_FILE}`
    shown = mirror.tryShow(ref, file)
  }
  if (!shown.ok) return { ok: true, ...recorded }
  try {
    const declared = JSON.parse(shown.out)
    return {
      ok: true,
      kit: typeof declared.kit === 'string' ? declared.kit : recorded.kit,
      minKit: declared.minKit ?? recorded.minKit,
      version: declared.version ?? recorded.version,
    }
  } catch {
    return { ok: false, reason: `${file} at ${ref} is not valid JSON` }
  }
}

/**
 * The stop decision 5 asks for: do not cut `version` while a default plugin cannot be fetched at
 * its pin or declares a `kit` range that does not admit it. Returns a problem list; empty means go.
 */
function checkDefaultPlugins(version, root) {
  const { manifest } = readManifest(root)
  // The CI canaries too: a release whose CI plugin cannot install is one kit.yml goes red on.
  const entries = ciPluginEntries(manifest, readCiPlugins(root))
  if (entries.length === 0) return { entries, problems: [] }
  return {
    entries,
    problems: defaultPluginProblems(
      entries,
      version,
      entry =>
        resolveDefaultPlugin(entry, {
          manifest,
          openMirror: repo => openPluginMirror(repo, root),
          lsRemote: (repo, ref) => lsRemoteResolves(repo, ref, root),
        }),
      { kitRepo: manifest?.kit?.repo, admits: kitRangeAdmits }
    ),
  }
}

/**
 * The first PARAGRAPH of "What changed", rewrapped onto one line — not the first LINE. Notes are
 * written to the repo's 100-column convention, so a summary sentence almost always spans several
 * physical lines and taking the first one truncates it mid-clause, in the file adopters read to
 * decide whether a release concerns them.
 */
function summaryOf(parsed) {
  return (
    (parsed.body.split('## What changed')[1] ?? '')
      .split(/\n## /)[0]
      .trim()
      .split(/\n\s*\n/)
      .map(block => block.trim())
      .find(block => block !== '')
      ?.split('\n')
      .map(line => line.trim())
      .join(' ') ?? 'See the porting note.'
  )
}

// ---------------------------------------------------------------- folding fragments

/** A list item's marker at column 0: `- `, `* `, `1. ` or `1) `. The number is ignored. */
const ITEM_MARKER = /^(?:\d+[.)]|[-*])\s+/
/** The one Verify step every change ends with, kept once, last. */
const GATE_STEP = /^`pnpm gate` passes\.?$/

/**
 * A section's list items. A line opening with a marker starts an item; every line until the next
 * marker (blank lines inside included) continues it, dedented by up to the marker's width so it
 * can be re-indented under a new number. Prose before any marker is one item. A fragment writes
 * its steps unnumbered; whatever numbers a step carries are dropped here.
 */
export function listItems(content) {
  const items = []
  let current = null
  let blanks = 0
  for (const line of (content ?? '').split('\n')) {
    const marker = line.match(ITEM_MARKER)
    if (marker) {
      current = { first: line.slice(marker[0].length), rest: [], width: marker[0].length }
      items.push(current)
      blanks = 0
    } else if (line.trim() === '') {
      if (current) blanks++
    } else if (!current) {
      current = { first: line.trim(), rest: [], width: 0 }
      items.push(current)
    } else {
      for (; blanks > 0; blanks--) current.rest.push('')
      const indent = line.length - line.trimStart().length
      current.rest.push(line.slice(Math.min(indent, current.width)))
    }
  }
  return items.map(({ first, rest }) => ({ first, rest }))
}

/** Items as a numbered list, each continuation indented under its own number. */
function numbered(items) {
  return items
    .map((item, i) => {
      const marker = `${i + 1}. `
      const pad = ' '.repeat(marker.length)
      return [marker + item.first, ...item.rest.map(l => (l === '' ? '' : pad + l))].join('\n')
    })
    .join('\n')
}

/** `[a, b]`, quoting an item a reader would split or misread. */
const inlineList = items =>
  `[${items.map(i => (/[,[\]"']/.test(i) ? JSON.stringify(i) : i)).join(', ')}]`

/** A block sequence for the human sentences `migrations` holds, or `[]`. */
const blockList = items =>
  items.length === 0 ? ' []' : `\n${items.map(i => `  - ${JSON.stringify(i)}`).join('\n')}`

const union = lists => [...new Set(lists.flat().filter(v => typeof v === 'string' && v !== ''))]

/**
 * Fold the pending parts of a release (the legacy `unreleased.md`, when it has entries, and every
 * fragment) into one porting note's text. A part is `{ name, text, legacy? }`.
 *
 * ORDER, the same in every section: a fragment's `order` first (`first`, then integers low to
 * high, absent = 0, then `last`), the legacy file ahead of fragments at the same rank, then
 * fragments by filename.
 *
 * FRONTMATTER: `breaking` and `manual` are true if any part's is; the four lists are unioned in
 * that order and de-duplicated;
 * `replant: true` when any part says it, and then "What changed" opens with `replantNotice`, above
 * every summary; `version`, `previous` and `date` are the release's.
 *
 * BODY: "What changed" opens with every part's summary sentence in one paragraph (the CHANGELOG
 * line, so tighten it by hand when it runs long), then every part's bullets. "How to apply" and
 * "Verify" are renumbered from 1; Verify's "`pnpm gate` passes." is dropped from every part and
 * written once, last, when any part had it. "Conflicts to expect" concatenates, and is `None.`
 * only when every part says none.
 */
export function mergeNotes(parts, { version, previous, date }) {
  const parsed = parts
    .map((part, index) => {
      const note = parseNote(part.text)
      if (!note) throw new Error(`${part.name}: no YAML frontmatter`)
      const rank = part.legacy ? 0 : fragmentRank(note.data.order)
      if (rank === null) throw new Error(`${part.name}: order is '${note.data.order}'`)
      for (const heading of note.body.split('\n').filter(l => /^## /.test(l))) {
        if (!NOTE_HEADINGS.includes(heading)) {
          throw new Error(`${part.name}: '${heading}' is not one of the four headings`)
        }
      }
      return { ...part, ...note, rank, index }
    })
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        Number(Boolean(b.legacy)) - Number(Boolean(a.legacy)) ||
        (a.name < b.name ? -1 : a.name > b.name ? 1 : a.index - b.index)
    )

  const summaries = []
  const changes = []
  const steps = []
  const conflicts = []
  const checks = []
  let gate = false
  for (const part of parsed) {
    // The summary is the opening paragraph: up to the first blank line or list item.
    const lines = (sectionOf(part.body, '## What changed') ?? '').split('\n')
    const cut = lines.findIndex(l => l.trim() === '' || ITEM_MARKER.test(l))
    const summary = (cut === -1 ? lines : lines.slice(0, cut)).join('\n').trim()
    const rest = cut === -1 ? '' : lines.slice(cut).join('\n').trim()
    if (summary) summaries.push(summary)
    if (rest) changes.push(rest)
    steps.push(...listItems(sectionOf(part.body, '## How to apply')))
    const conflict = sectionOf(part.body, '## Conflicts to expect') ?? ''
    if (conflict !== '' && !/^None\b/i.test(conflict)) conflicts.push(conflict)
    for (const item of listItems(sectionOf(part.body, '## Verify'))) {
      if (item.rest.length === 0 && GATE_STEP.test(item.first.trim())) gate = true
      else checks.push(item)
    }
  }
  if (gate) checks.push({ first: '`pnpm gate` passes.', rest: [] })

  const data = parsed.map(p => p.data)
  // The replant release: its note opens with what a copy below it does instead of porting it.
  const replant = data.some(d => d.replant === true)
  const list = key => union(data.map(d => (Array.isArray(d[key]) ? d[key] : [])))
  return [
    '---',
    `version: ${version}`,
    `previous: ${previous ?? 'null'}`,
    `date: ${date}`,
    `breaking: ${data.some(d => d.breaking === true)}`,
    `migrations:${blockList(list('migrations'))}`,
    `areas: ${inlineList(list('areas'))}`,
    `touches_surfaces: ${inlineList(list('touches_surfaces'))}`,
    `requires_surfaces: ${inlineList(list('requires_surfaces'))}`,
    `manual: ${data.some(d => d.manual === true)}`,
    ...(replant ? ['replant: true'] : []),
    '---',
    '',
    '## What changed',
    '',
    [replant ? replantNotice(version) : '', summaries.join('\n'), changes.join('\n')]
      .filter(Boolean)
      .join('\n\n'),
    '',
    '## How to apply',
    '',
    numbered(steps),
    '',
    '## Conflicts to expect',
    '',
    conflicts.length > 0 ? conflicts.join('\n') : 'None.',
    '',
    '## Verify',
    '',
    numbered(checks),
    '',
  ].join('\n')
}

const freshUnreleased = version => `---
version: unreleased
previous: ${version}
date: null
breaking: false
migrations: []
areas: []
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

_Nothing yet. A change adds a fragment, \`unreleased/<slug>.md\` beside this file, rather than
editing this one: parallel pull requests then never conflict here (\`README.md\` beside this file
has the shape). \`pnpm kit:release\` folds both forms into the release note._

## How to apply

_Numbered, imperative, each step self-contained — no "these", "them" or "the above" reaching
outside its own step._

## Conflicts to expect

_One line each: \`path → what changed → what to do\`. Or exactly \`None.\`_

## Verify

_Numbered checkable commands and assertions only._
`

/**
 * The ledger half of a kit release: the ledger must be fresh (`stale()` lists the files that are
 * not), and every public change since `previous` must be declared and old enough
 * (`ledgerGate`). `{ problems, lines, exports }`; `exports` is what `withExports` writes into
 * the note. Seams injected by the tests: `stale`, `gate`.
 */
export async function releaseLedger({
  repoRoot,
  version,
  previous,
  parts,
  stale,
  gate = ledgerGate,
}) {
  const declarations = exportDeclarations(parts)
  const stalePaths = await stale()
  if (stalePaths.length > 0) {
    return {
      problems: [
        `the ledger is out of date (${stalePaths.join(', ')}): run \`pnpm kit:ledger\` and commit what it writes — the tag's files ARE the released ledger`,
      ],
      lines: [],
      exports: noteExports({ diff: null, declarations }),
    }
  }
  const result = await gate({ root: repoRoot, ref: previous, nextVersion: version, declarations })
  const lines = result.notes.map(n => `  exports: ${n}`)
  if (result.status === 'no-baseline') {
    lines.push(`  exports: ${version}'s ledger is the baseline the next release is held to`)
  }
  return {
    problems: result.problems,
    lines,
    exports: noteExports({ diff: result.diff, declarations }),
  }
}

/** The ledger files a fresh generation would change, from this checkout's own generator. */
async function staleLedgerFiles(repoRoot) {
  const { generate, render } = await import(
    pathToFileURL(path.join(repoRoot, 'scripts/kit-ledger.mjs')).href
  )
  const { staleOutputs } = await import(
    pathToFileURL(path.join(repoRoot, 'scripts/lib/ledger-hash.mjs')).href
  )
  return staleOutputs(render(generate()), file =>
    existsSync(abs(repoRoot, file)) ? read(repoRoot, file) : null
  ).map(([file]) => file)
}

/**
 * Files git would track under a sealed package folder (`packages/kit-*`, and a vendored
 * `packages/plugin-*`) that are not committed: none may be at a release.
 */
export function untrackedPackageFiles(repoRoot) {
  // Not a git checkout (a test's scratch tree): nothing can be tagged, so nothing to hold back.
  if (!existsSync(path.join(repoRoot, '.git'))) return []
  const out = execFileSync(
    'git',
    [
      'ls-files',
      '--others',
      '--exclude-standard',
      '-z',
      '--',
      'packages/kit-*',
      'packages/plugin-*',
    ],
    { cwd: repoRoot, encoding: 'utf8' }
  )
  return out.split('\0').filter(Boolean).sort()
}

/** `[from, to]` for each file renamed by case only between the tag `previous` and the index. */
export function renamedByCaseSince(previous, repoRoot) {
  const list = args =>
    execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
      cwd: repoRoot,
      encoding: 'utf8',
    })
      .split('\0')
      .filter(Boolean)
  try {
    return caseOnlyRenames(
      list(['ls-tree', '-r', '-z', '--name-only', previous]),
      list(['ls-files', '-z'])
    )
  } catch {
    return [] // no such tag here (a test's scratch tree): nothing to compare
  }
}

async function main(argv) {
  const { root: repoRoot, rest, error } = resolveRepoRoot(argv)
  if (error) {
    warn(`error: ${error}`, '', USAGE)
    return 2
  }
  let version = null
  let date = new Date().toISOString().slice(0, 10)
  let dryRun = false
  let skipPluginCheck = false
  let skipDivergent = null
  let skipPluginsGate = null
  let skipMatrix = null
  let matrixWait = MATRIX_WAIT_MINUTES
  const pluginDirs = []
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--date') date = rest[++i]
    else if (rest[i] === '--dry-run') dryRun = true
    else if (rest[i] === '--skip-plugin-check') skipPluginCheck = true
    else if (rest[i] === '--skip-matrix') {
      skipMatrix = rest[++i]
      if (!skipMatrix || skipMatrix.startsWith('-')) {
        warn(
          'error: --skip-matrix needs the reason, e.g. --skip-matrix "security fix, m365 follows"',
          '',
          USAGE
        )
        return 2
      }
    } else if (rest[i] === '--skip-plugins-gate') {
      skipPluginsGate = rest[++i]
      if (!skipPluginsGate || skipPluginsGate.startsWith('-')) {
        warn(
          'error: --skip-plugins-gate needs the reason, e.g. --skip-plugins-gate "upgrade rehearsal"',
          '',
          USAGE
        )
        return 2
      }
    } else if (rest[i] === '--skip-divergent') {
      skipDivergent = rest[++i]
      if (!skipDivergent || skipDivergent.startsWith('-')) {
        warn(
          'error: --skip-divergent needs the reason, e.g. --skip-divergent "Docker is down"',
          '',
          USAGE
        )
        return 2
      }
    } else if (rest[i] === '--matrix-wait') {
      matrixWait = Number(rest[++i])
      if (!Number.isFinite(matrixWait) || matrixWait <= 0) {
        warn('error: --matrix-wait needs a number of minutes above 0', '', USAGE)
        return 2
      }
    } else if (rest[i] === '--plugin') {
      // REPEATABLE rather than comma-separated, because the value is a PATH: splitting a
      // path-valued option on a comma invents an escaping rule for a character a path may legally
      // contain, and this flag is read by people typing it once per plugin anyway.
      const sub = rest[++i]
      if (!sub || sub.startsWith('-')) {
        warn('error: --plugin needs a subdirectory, e.g. --plugin plugins/analytics', '', USAGE)
        return 2
      }
      pluginDirs.push(sub.replace(/\/+$/, ''))
    } else if (rest[i] === '-h' || rest[i] === '--help') {
      out(USAGE)
      return 0
    } else if (!version) version = rest[i]
    else {
      warn(`error: unexpected argument '${rest[i]}'`, '', USAGE)
      return 2
    }
  }
  if (!version || !VERSION_RE.test(version)) {
    warn('error: a version like 0.2.0 is required', '', USAGE)
    return 2
  }
  if (new Set(pluginDirs).size !== pluginDirs.length) {
    warn('error: --plugin names the same subdirectory twice', '', USAGE)
    return 2
  }

  // With no `--plugin` this is exactly what it always was: one context, resolved at the root.
  const targets =
    pluginDirs.length === 0
      ? [{ subdir: '', ctx: releaseContext(repoRoot) }]
      : pluginDirs.map(subdir => ({
          subdir,
          ctx: releaseContext(path.join(repoRoot, subdir), { repoRoot }),
        }))

  for (const { subdir, ctx } of targets) {
    if (ctx.kind === 'app') {
      warn('error: this is an app, not the kit — `pnpm kit:release` cuts KIT releases.')
      return 1
    }
    if (ctx.kind === 'unknown') {
      if (subdir) {
        warn(
          `error: no ${PLUGIN_MANIFEST_FILE} in ${subdir} — --plugin names the directory that holds`,
          'one, e.g. --plugin plugins/analytics.'
        )
      } else {
        warn(
          `error: no ${MANIFEST_FILE} and no ${PLUGIN_MANIFEST_FILE} — this is neither the kit nor a`,
          'plugin repository, so there is nothing whose release this would be.',
          '',
          `If this is a plugin MONOREPO, name the plugin: --plugin plugins/<id>.`
        )
      }
      return 1
    }
    if (subdir && ctx.kind !== 'plugin') {
      warn(`error: ${subdir} is not a plugin — --plugin is only for a plugin repository.`)
      return 1
    }
  }
  const ctx = targets[0].ctx

  // A kit release ships a `defaultPlugins` set (what a fresh clone installs) and a CI set
  // (`.github/ci-plugins.json`, what kit.yml installs): a version one of them cannot be fetched at
  // its pin for — or that falls below a floor one declares — is a version that does not bootstrap,
  // or whose CI is red. What this can and cannot prove is written out on `defaultPluginProblems`;
  // the CI job is what proves them GREEN.
  if (ctx.kind === 'kit' && !skipPluginCheck) {
    const { entries, problems } = checkDefaultPlugins(version, repoRoot)
    if (problems.length > 0) {
      warn(
        `error: ${version} cannot be released — its default / CI plugins are not ready:`,
        ...problems.map(p => `  ${p}`),
        '',
        'Fix the pin (or the plugin), or pass --skip-plugin-check if you know why this is fine.'
      )
      return 1
    }
    if (entries.length > 0) {
      out(`✔ default + CI plugins       ${entries.map(e => e.id).join(', ')} resolve at ${version}`)
    }
  } else if (skipPluginCheck) {
    warn(
      '⚠ --skip-plugin-check: the default plugins were NOT checked against this version. A fresh',
      '  clone installs them, so if one of them does not support it, that breaks on somebody else.'
    )
  }

  // Every published plugin, on `main` and at this version. The matrix is dispatched NOW, so it runs
  // beside the local gates below; its verdict is waited for before anything is written. A dry run
  // asks neither.
  let matrixRun = null
  if (ctx.kind === 'kit' && skipMatrix) {
    warn(
      `⚠ --skip-matrix: the published plugins were NOT proven on this release (${skipMatrix}), and`,
      '  nothing tests the tag afterwards. An app with one of them installed may not take it.'
    )
  } else if (ctx.kind === 'kit' && dryRun) {
    out('… plugin matrix: a release waits here for every published plugin to pass on main')
  } else if (ctx.kind === 'kit') {
    const { plugins } = publishedPlugins()
    const problems = kitRangeProblems(version, plugins)
    if (problems.length > 0) {
      warn(
        `error: ${version} cannot be released — published plugins do not support it:`,
        ...problems.map(p => `  ${p}`),
        '',
        'Release each plugin with a wider `kit` range first, or pass --skip-matrix "<reason>".'
      )
      return 1
    }
    matrixRun = dispatchPluginMatrix({ version, root: repoRoot })
    if (matrixRun.skipped) {
      warn(...awaitPluginMatrix(matrixRun).lines, MATRIX_ESCAPE)
      return 1
    }
    out(
      `… plugin matrix ${matrixRun.reused ? 'already run' : 'dispatched'} against main ${matrixRun.sha.slice(0, 12)} (${matrixRun.requestId})`
    )
    if (matrixRun.unpushed) {
      warn('  note: HEAD is not origin/main; no plugin reaches a path your local commits change.')
    }
  }

  // One JOB per plugin being released. In the kit and in a single-plugin repository there is
  // exactly one, and everything below reads the same as it always did.
  const jobs = []
  for (const { ctx: target } of targets) {
    const notePath = `${target.notesDir}/${version}.md`
    if (existsSync(abs(repoRoot, notePath))) {
      warn(`error: ${notePath} already exists`)
      return 1
    }
    const unreleasedPath = `${target.notesDir}/unreleased.md`
    const fragments = listFragments(target.notesDir, { root: repoRoot })
    const hasLegacy = existsSync(abs(repoRoot, unreleasedPath))
    if (!hasLegacy && fragments.length === 0) {
      warn(`error: ${unreleasedPath} does not exist`)
      return 1
    }
    const unreleased = hasLegacy ? read(repoRoot, unreleasedPath) : null
    if (unreleased !== null && !parseNote(unreleased)) {
      warn(`error: ${unreleasedPath} has no frontmatter`)
      return 1
    }
    // A fragment is checked by `release-check --unreleased` in its own pull request; checked again
    // here, because a fragment that slipped past it would be folded into a note that cannot change.
    const checkOptions = fragmentCheckOptions(repoRoot)
    const fragmentErrors = fragments.flatMap(f =>
      fragmentProblems(f.text, { ...checkOptions, file: f.file })
    )
    if (fragmentErrors.length > 0) {
      warn('error: fix these fragments first:', ...fragmentErrors.map(p => `  ${p}`))
      return 1
    }
    const legacyHasEntries = unreleased !== null && !/_Nothing yet\./.test(unreleased)
    // The replant release (`REPLANT_RELEASE`): a copy below it does not port it, it replants.
    // Recorded by a fragment's `replant: true`, and
    // accepted only on that version, only in the kit, and only from a fragment (the fold writes the
    // notice that opens the note; the legacy file is released byte for byte).
    const replantParts = [
      ...(legacyHasEntries ? [{ name: unreleasedPath, text: unreleased }] : []),
      ...fragments.map(f => ({ name: f.file, text: f.text })),
    ].filter(p => isReplantNote(p.text))
    const replant = replantParts.length > 0
    if (replant) {
      const why =
        target.kind !== 'kit'
          ? "replanting is the kit's: a plugin release is never one"
          : version !== REPLANT_RELEASE
            ? `the replant release is ${REPLANT_RELEASE} (REPLANT_RELEASE in packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs), not ${version}`
            : replantParts.some(p => p.name === unreleasedPath)
              ? `say it in a fragment, not ${unreleasedPath}`
              : null
      if (why) {
        warn(
          `error: ${version} cannot be released — ${replantParts.map(p => p.name).join(', ')} says replant: true, and ${why}.`
        )
        return 1
      }
      out(
        `note: ${version} is the replant release — a ${preReplantLine()} copy replants onto it and never ports`,
        '  its notes.'
      )
    }
    if (!legacyHasEntries && fragments.length === 0) {
      warn(
        `error: ${unreleasedPath} is empty and ${fragmentsDir(target.notesDir)}/ has no fragment —`,
        'a release with nothing to port is a gap every adopter has to step over. Write what changed',
        'first (docs/upgrades/README.md).'
      )
      return 1
    }
    const notes = releaseNotes(target.notesDir, { root: repoRoot })
    const previous = notes.length > 0 ? notes[notes.length - 1].version : null
    // The export rule: only the kit, and only once the tree has a ledger (never the 0.51 line).
    let ledger = null
    if (target.kind === 'kit' && existsSync(abs(repoRoot, LEDGER_DIR))) {
      ledger = await releaseLedger({
        repoRoot,
        version,
        previous,
        parts: [
          ...(legacyHasEntries ? [{ name: unreleasedPath, text: unreleased }] : []),
          ...fragments.map(f => ({ name: f.file, text: f.text })),
        ],
        stale: () => staleLedgerFiles(repoRoot),
      })
      if (ledger.problems.length > 0) {
        warn(
          `error: ${version} cannot be released — its exports break the deprecation rule:`,
          ...ledger.problems.map(p => `  ${p}`),
          '',
          'Declare each change in a fragment (`exports:`, docs/upgrades/unreleased/README.md), or',
          'deprecate the export first and remove it at least one minor later.'
        )
        return 1
      }
      out(...ledger.lines)
    }
    // No fragment: the legacy file IS the note, byte for byte, as it always was.
    const merged =
      fragments.length === 0
        ? unreleased
            .replace(/^version: .*$/m, `version: ${version}`)
            .replace(/^previous: .*$/m, `previous: ${previous ?? 'null'}`)
            .replace(/^date: .*$/m, `date: ${date}`)
        : mergeNotes(
            [
              ...(legacyHasEntries
                ? [{ name: 'unreleased.md', text: unreleased, legacy: true }]
                : []),
              ...fragments.map(f => ({ name: f.name, text: f.text })),
            ],
            { version, previous, date }
          )
    // With no ledger the fragments' own `exports` (if any) are carried as written; with no entry
    // at all the note is byte for byte what it was before the rule.
    const note = withExports(
      merged,
      ledger?.exports ??
        noteExports({
          diff: null,
          declarations: exportDeclarations([
            ...(legacyHasEntries ? [{ name: unreleasedPath, text: unreleased }] : []),
            ...fragments.map(f => ({ name: f.file, text: f.text })),
          ]),
        })
    )
    // Released anyway — a guide, not a gate — but said, so the next one is cut sooner.
    const tooLong = noteLengthWarning(note, notePath)
    if (tooLong) out(tooLong)
    const folded = fragments.length + (legacyHasEntries ? 1 : 0)
    if (folded > 1) {
      out(
        `note: ${notePath} opens "What changed" with ${folded} summary sentences, one per part —`,
        '  CHANGELOG.md lifts that paragraph verbatim, so tighten it in both before you commit.'
      )
    }
    jobs.push({
      id: target.id ?? null,
      notePath,
      unreleasedPath,
      legacyHasEntries,
      fragments: fragments.map(f => f.file),
      previous,
      summary: summaryOf(parseNote(note)),
      note,
    })
  }

  // A reminder, not a gate: the audit costs model budget and needs Docker, so it is never forced.
  if (ctx.kind === 'kit' && jobs[0]?.previous) {
    const changed = changedSince(jobs[0].previous, repoRoot)
    if (changed) warn(...auditCadenceWarning(auditCadencePaths(changed), jobs[0].previous))
  }

  const changelog = existsSync(abs(repoRoot, ctx.changelog))
    ? read(repoRoot, ctx.changelog)
    : '# Changelog\n'
  const nextChangelog = prependChangelogSection(
    changelog,
    changelogSection(
      version,
      date,
      jobs.map(j => ({ id: j.id, summary: j.summary, note: j.notePath }))
    )
  )

  // Patch each version in place rather than re-serialising the JSON: `JSON.stringify` loses the
  // formatting Biome wants (short arrays on one line), so a re-serialised file fails the repo's own
  // `pnpm lint` and the release cannot produce a commit that passes the gate. Same byte-preserving
  // discipline as `packages/kit-tools/src/provision/patch-toml.ts`.
  //
  // The list is deduplicated across targets because a monorepo's contexts each name EVERY manifest
  // in the repository — releasing two plugins must stamp each file once, not twice.
  const versionFiles = []
  const seen = new Set()
  for (const { ctx: target } of targets) {
    for (const vf of target.versionFiles) {
      const key = `${vf.file}\0${vf.label}`
      if (seen.has(key)) continue
      seen.add(key)
      versionFiles.push(vf)
    }
  }
  // One file may carry more than one version (`.rocketflare.json`: the kit's and the vendored
  // plugin's), so each stamp applies to the text the one before left.
  const stamped = []
  for (const { file, pattern, label } of versionFiles) {
    if (!existsSync(abs(repoRoot, file))) continue
    const prior = stamped.find(s => s.file === file)
    const text = prior ? prior.text : read(repoRoot, file)
    const next = text.replace(pattern, `$1"${version}"`)
    if (next === text) {
      warn(`error: could not find the version to stamp in ${file}`)
      return 1
    }
    if (prior) {
      prior.text = next
      prior.label = `${prior.label}, ${label}`
    } else stamped.push({ file, text: next, label })
  }
  if (stamped.length === 0) {
    warn(`error: none of ${versionFiles.map(v => v.file).join(', ')} exists`)
    return 1
  }
  // `release.json` lists every file git would track under a sealed package, untracked ones too;
  // the tag holds only what is committed. An untracked file there would make the release fail its
  // own manifest, and every upgrade to it refuse.
  const untracked = ctx.kind === 'kit' ? untrackedPackageFiles(repoRoot) : []
  // A file renamed by case only is no change to git on macOS or Windows, so an app there cannot
  // take it: every upgrade to the release would refuse.
  const renamedByCase =
    ctx.kind === 'kit' && jobs[0]?.previous ? renamedByCaseSince(jobs[0].previous, repoRoot) : []
  if (renamedByCase.length > 0) {
    warn(
      `error: files renamed by case only since ${jobs[0].previous}, which an upgrade on a case-insensitive disk refuses. Give each a new name:`,
      ...renamedByCase.map(([from, to]) => `  ${from} → ${to}`)
    )
    return 1
  }
  if (untracked.length > 0) {
    warn(
      'error: untracked files under packages/kit-* or packages/plugin-*: release.json would list them and the tag would not hold them. Commit or delete them first:',
      ...untracked.map(f => `  ${f}`)
    )
    return 1
  }

  // The column is as wide as the widest path, floored at 32 so the kit's own output is byte for
  // byte what it always was (its longest path, `docs/upgrades/unreleased.md`, is 27). A monorepo's
  // `plugins/<id>/docs/upgrades/<version>.md` is far longer, and a fixed 32 ran the two columns
  // together into one unreadable word.
  const width = Math.max(
    32,
    1 +
      Math.max(
        ...jobs.flatMap(j => [j.notePath.length, j.unreleasedPath.length]),
        ...jobs.flatMap(j => j.fragments.map(f => f.length))
      ),
    1 + ctx.changelog.length,
    1 + Math.max(...stamped.map(s => s.file.length))
  )
  const pad = value => value.padEnd(width)
  // With no fragment the lines read exactly as they always did.
  const source = j => {
    if (j.fragments.length === 0) return 'unreleased.md'
    const frags = `${j.fragments.length} fragment(s)`
    return j.legacyHasEntries ? `unreleased.md + ${frags}` : frags
  }

  // kit.yml skips its `plugins` and `exit` jobs when a change reaches none of their paths
  // (scripts/lib/job-paths.mjs); a release runs both whatever changed, here, before anything is
  // written, so no tag goes out with either unproven on its tree.
  if (ctx.kind === 'kit') {
    const gate = runPluginsGate({ root: repoRoot, dryRun, skip: skipPluginsGate })
    for (const line of gate.lines) (line.startsWith('✔') || line.startsWith('…') ? out : warn)(line)
    if (!gate.ok) return 1
    const divergent = runDivergentGate({ root: repoRoot, dryRun, skip: skipDivergent })
    for (const line of divergent.lines)
      (line.startsWith('✔') || line.startsWith('…') ? out : warn)(line)
    if (!divergent.ok) return 1
    if (matrixRun) {
      out(`… waiting up to ${matrixWait} min for the plugin matrix …`)
      const verdict = awaitPluginMatrix(matrixRun, {
        root: repoRoot,
        timeoutMs: matrixWait * 60_000,
      })
      if (!verdict.ok) {
        warn(...verdict.lines, MATRIX_ESCAPE)
        return 1
      }
      out(...verdict.lines)
    }
  }

  if (dryRun) {
    out(
      `dry run — would write:`,
      ...jobs.flatMap(j => [
        `  ${pad(j.notePath)}from ${source(j)} (previous: ${j.previous ?? 'null'})`,
        `  ${pad(j.unreleasedPath)}reset`,
        ...j.fragments.map(f => `  ${pad(f)}folded, deleted`),
      ]),
      `  ${pad(ctx.changelog)}new '## ${version}' section`,
      ...stamped.map(s => `  ${pad(s.file)}${s.label} ${version}`)
    )
    return 0
  }

  for (const j of jobs) {
    writeFileSync(abs(repoRoot, j.notePath), j.note)
    writeFileSync(abs(repoRoot, j.unreleasedPath), freshUnreleased(version))
    for (const f of j.fragments) rmSync(abs(repoRoot, f))
  }
  writeFileSync(abs(repoRoot, ctx.changelog), nextChangelog)
  for (const s of stamped) writeFileSync(abs(repoRoot, s.file), s.text)
  // The release manifest names the kit version just stamped, so it is written after it: a copy
  // cut from this tag verifies its packages against it.
  let manifestWritten = false
  if (ctx.kind === 'kit' && existsSync(abs(repoRoot, 'packages/kit-tools'))) {
    manifestWritten = writeReleaseManifest(repoRoot).written
  }

  out(
    ...jobs.flatMap(j => [
      `✔ ${pad(j.notePath)}folded from ${source(j)} (previous: ${j.previous ?? 'null'})`,
      `✔ ${pad(j.unreleasedPath)}reset`,
      ...j.fragments.map(f => `✔ ${pad(f)}folded, deleted`),
    ]),
    `✔ ${pad(ctx.changelog)}'## ${version}' prepended`,
    ...stamped.map(s => `✔ ${pad(s.file)}${s.label} ${version}`),
    ...(manifestWritten ? [`✔ ${pad('packages/kit-tools/release.json')}written`] : []),
    '',
    'Verify:',
    `  node packages/kit-tools/bin/release-check.mjs --tag ${version}`,
    `  pnpm gate`,
    '',
    // `-a` stages tracked files only: without the `git add`, the new note was left out of the tag.
    // The committed tree is checked against its own release.json before it is tagged, as every
    // upgrade to it will check what it fetched.
    `Then: git add ${jobs.map(j => j.notePath).join(' ')} && git commit -am "Release ${version}"${ctx.kind === 'kit' ? ' && node packages/kit-tools/bin/upgrade.mjs --verify-release .' : ''} && git tag -m "Release ${version}" ${version} && git push origin main ${version}`,
    // The site mirrors the kit's notes as committed data and nothing triggers it (CONTRIBUTING.md).
    ...(ctx.kind === 'kit'
      ? [
          `And:  rocketflare-www — on a branch, \`npm run sync:releases\`, write the ${version} summary,`,
          '      `npm run check:releases && npm run build`, open a PR (merging deploys rocketflare.dev)',
        ]
      : [])
  )
  return 0
}

if (isEntry(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2))
  } catch (err) {
    warn(`error: ${err instanceof Error ? err.message : String(err)}`)
    process.exitCode = 1
  }
}
