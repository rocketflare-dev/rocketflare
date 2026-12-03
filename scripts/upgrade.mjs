#!/usr/bin/env node
/**
 * Port later kit improvements into this app — the other half of `docs/ADAPTING.md` §0.
 *
 *   node scripts/upgrade.mjs [--to <ref>] [--from <ref>] [--no-fetch] [--apply]
 *                            [--apply-deletes] [--include-kit-tooling] [--adopt <ref>]
 *                            [--dry-run] [--force] [--json]
 *
 * A copy of the kit is detached and renamed, so it can never merge from upstream. What it CAN do
 * is replay a kit diff that has been translated into its own names and filtered down to the parts
 * it still has. That is all this script does:
 *
 *   1. fetch the kit into a git-ignored bare mirror (`.upgrade/kit.git`) — never a remote on this
 *      repo, whose tags would collide with the kit's and whose objects the adopter would push;
 *   2. read `.rocketflare.json` for the commit this app came from and the manifest of replaceable
 *      surfaces, and work out which of those surfaces still exist here (the anchor file decides);
 *   3. classify every changed path, dropping anything belonging to a surface that is gone;
 *   4. translate the survivors through `scripts/lib/rename-lib.mjs` — the same token map the
 *      rename used — and write a patch, the whole text of every added file, and a plan;
 *   5. with `--apply`, write the added files and `git apply` the patch, falling back per file to a
 *      3-way merge (base = the old kit file, theirs = the new one, both translated; most rejects
 *      are only hunk context the copy's own formatting moved) and then to `--reject` — or, with
 *      `--3way`, conflict markers — so one stale file cannot block the rest; with `--apply-deletes`
 *      also `git rm` the files the kit deleted; then `git add` exactly what it wrote, so the gate
 *      run next (whose source scanners read `git ls-files`) sees the new files and
 *      `git diff --cached` is the upgrade. Only `--apply` needs a clean tree; a plan run works on
 *      a dirty one. When the TARGET release's `upgrade.mjs` differs from this one, that one runs
 *      instead (`handOver`), so upgrader fixes inside the range apply to this jump.
 *
 * It never applies a kit migration (port the schema, then `pnpm db:generate` — the kit's snapshot
 * chain would tell drizzle your own tables do not exist), never writes a resource id into a
 * wrangler toml, and never deletes a file without `--apply-deletes`. Resolving rejects and making
 * the judgement calls is the agent's job: `.claude/skills/rf-upgrade/`.
 *
 * Installed plugins (D31) are reported but never touched: `classifyPath` drops every file a
 * `kind: 'plugin'` surface owns as `skipped-plugin-owned`, because the plugin has its own
 * repository and its own release chain (`pnpm plugin upgrade <id>`, run AFTER this). A VENDORED
 * plugin (the kit's own repository, no subdirectory — `example-feature`) is the exception: it has no
 * chain of its own, so its files are ported here as core, and `plugin upgrade` points here. Two things it
 * does say out loud: a kit change to a file listed in a plugin's `registries[]` — the five barrels
 * are shared, so the kit CAN move ground under a plugin — and a target kit version that leaves an
 * installed plugin's `minKit` floor, which is exit 6.
 *
 * It never crosses the REPLANT release (`REPLANT_RELEASE`, 1.0.0): a copy below it replants onto
 * it instead, so a jump across it is refused (no `--force`), and with no `--to` such a copy's
 * target is the newest release below it. An older copy's own upgrader cannot say this, but it
 * hands the run to this script, the target release's, which does (`handOver`).
 *
 * Exit 0 ok · 1 error · 2 usage · 3 kit unreachable with no cached mirror · 4 applied with
 * rejects (work remains, not a failure) · 5 `.rocketflare.json` missing · 6 an installed plugin
 * does not support the target kit version (`--force` to proceed). Zero dependencies, Node ≥ 24.
 */
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { BIOME_FILE_RE, formatText, formatWritten } from './lib/biome-run.mjs'
import {
  describeProposal,
  EGRESS_DECISION_FILE,
  EGRESS_DECISION_ID,
  EGRESS_DECISION_QUESTION,
  egressDecisionLines,
  pluginEgressLines,
  unansweredAppTools,
  writeEgressAnswers,
} from './lib/egress-decision.mjs'
import {
  collectChanges,
  collectRenames,
  dirtyTree,
  ensureMirror,
  makeGit,
  makeWriter,
  mirror,
  notesBetween,
} from './lib/git-lib.mjs'
import {
  appendSeparated,
  appFileFor,
  frontmatterOf,
  guidanceOwner,
  importsKit,
  separate,
} from './lib/guidance-split.mjs'
import { formatJson } from './lib/json-format.mjs'
import { MANIFEST_FILE, pluginSurfaces, readManifest } from './lib/manifest.mjs'
import { isVendored, unsupportedForKit } from './lib/plugin-lib.mjs'
import { applyReplacements, deriveNames, isExcluded } from './lib/rename-lib.mjs'
import { containedPath, repoPathProblem, writePathProblem } from './lib/repo-paths.mjs'
import {
  absentSurfaces,
  appStepsOf,
  arrivingExamples,
  classifyPath,
  compareVersions,
  countLines,
  crossesReplant,
  dropAppliedRemovals,
  exampleRecipes,
  keepOwnLookTokens,
  kitOnlyGlobs,
  kitSiteRepairs,
  LOOK_FILES,
  localEditFor,
  lookDivergence,
  lookManualReason,
  manifestDefaults,
  matchesAny,
  matchingRelease,
  missingAppLists,
  NOTES_SUBDIR,
  newestBeforeReplant,
  notePath,
  noteReportLines,
  ownLookForAddedFile,
  parseNote,
  preReplantLine,
  REPLANT_GUIDE,
  replantRefusal,
  retiredManual,
  splitDiff,
  stopBefore,
  stripIndexLines,
  stripKitOnlyHooks,
  stripKitOnlyWiring,
  translateBlock,
  UPGRADE_DELEGATED_ENV,
  UPGRADE_ROOT_ENV,
  UPGRADER_FILES,
  upgraderHandoff,
  upgraderLeftBehind,
  withOwnLook,
} from './lib/upgrade-lib.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
// A handed-over run (`handOver` below) lives under `.upgrade/tool/`, so its own location is not
// the checkout: the copy's script that started it says where the checkout is.
const REPO_ROOT = process.env[UPGRADE_ROOT_ENV]
  ? path.resolve(process.env[UPGRADE_ROOT_ENV])
  : path.resolve(HERE, '..')
// Re-exported rather than restated: `manifest.mjs` is the one place the provenance file is named,
// and it builds the name from `KIT.slug` so a rename cannot rewrite it.
const MANIFEST = MANIFEST_FILE
const WORK_DIR = '.upgrade'

/** `formatText` with one cache per run: the same kit text is often compared more than once. */
const formatCache = new Map()
const formatted = (relPath, text) => formatText(REPO_ROOT, relPath, text, formatCache)

const out = (...lines) => {
  for (const l of lines) process.stdout.write(`${l}\n`)
}
const warn = (...lines) => {
  for (const l of lines) process.stderr.write(`${l}\n`)
}

export const USAGE = `usage: node scripts/upgrade.mjs [--to <ref>] [--from <ref>] [--no-fetch]
                                [--apply] [--apply-deletes] [--include-kit-tooling]
                                [--adopt <ref>] [--dry-run] [--force] [--json] [--continue]
                                [--3way] [--decide <id> [--plugin <id>]... [--apply]]

  --to <ref>             kit tag or commit to move to (default: newest release tag in the mirror)
  --from <ref>           override the adopted ref (default: kit.commit, else the kit.version tag)
  --no-fetch             use the cached mirror as-is (offline)
  --apply                write the added files, apply the patch and stage what it wrote (needs a
                         clean tree; never records the version — --continue does); without it
                         the run is a plan, which a dirty tree allows
  --apply-deletes        with --apply, also \`git rm\` the files the kit deleted (off by default
                         — you may have built on one)
  --include-kit-tooling  port scripts/rename.mjs and its lib, untranslated
  --adopt <ref>          one-off: stamp this ref into .rocketflare.json and exit (for a copy made
                         before the manifest existed)
  --dry-run              resolve and classify, write nothing at all
  --force                --apply on a dirty git tree, and run past an installed plugin that does
                         not support the target kit version
  --json                 print the plan as JSON on stdout (what /rf-upgrade reads)
  --3way                 with --apply, a file whose patch does not apply and whose 3-way merge
                         conflicts gets conflict markers in place instead of a *.rej (a clean
                         3-way merge is always taken, with or without this flag)
  --continue             the last step of every --apply: once every *.rej is resolved and
                         deleted, no conflict marker remains and the manual files are done,
                         record the upgrade (version, commit, history)
  --decide <id>          walk a manual decision a release names (\`tool-egress\`): on a terminal
                         it asks one question per item, then writes every answer on one
                         confirmation; otherwise it writes the proposals to .upgrade/decisions/
                         and --decide <id> --apply writes the answers confirmed there
  --plugin <id>          with --decide tool-egress, also ask about this plugin's tools though it
                         has a repository of its own (yours, with no release that answers them)
  -h, --help`

export function parseArgs(argv) {
  const args = {
    to: null,
    from: null,
    fetch: true,
    apply: false,
    applyDeletes: false,
    includeKitTooling: false,
    adopt: null,
    dryRun: false,
    force: false,
    json: false,
    continue: false,
    threeWay: false,
    decide: null,
    plugins: [],
  }
  const takesValue = { '--to': 'to', '--from': 'from', '--adopt': 'adopt', '--decide': 'decide' }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '-h' || a === '--help') return { help: true }
    if (a === '--plugin') {
      const v = argv[++i]
      if (!v || v.startsWith('-')) return { error: `${a} needs a value` }
      args.plugins.push(v)
      continue
    }
    if (a in takesValue) {
      const v = argv[++i]
      if (!v || v.startsWith('-')) return { error: `${a} needs a value` }
      args[takesValue[a]] = v
      continue
    }
    if (a === '--no-fetch') args.fetch = false
    else if (a === '--apply') args.apply = true
    else if (a === '--apply-deletes') args.applyDeletes = true
    else if (a === '--include-kit-tooling') args.includeKitTooling = true
    else if (a === '--dry-run') args.dryRun = true
    else if (a === '--force') args.force = true
    else if (a === '--json') args.json = true
    else if (a === '--continue') args.continue = true
    else if (a === '--3way') args.threeWay = true
    else return { error: `unknown option '${a}'` }
  }
  return args
}

// ---------------------------------------------------------------- git helpers
//
// The mirror, the git wrappers, the artifact writer and the note reader now live in
// `scripts/lib/git-lib.mjs` — `scripts/plugin.mjs` runs the same pipeline over a plugin's
// repository, and two copies of `ensureMirror` is how one of them grows a fallback the other
// never gets (D31, Phase B).

const { git, quiet: gitQuiet } = makeGit(REPO_ROOT)

// ---------------------------------------------------------------- plan

// ---------------------------------------------------------------- main

function writeManifest(manifest) {
  // In Biome's layout, so the copy's own `pnpm lint` passes on the stamped file (json-format.mjs).
  writeFileSync(path.join(REPO_ROOT, MANIFEST), formatJson(manifest))
}

/**
 * What a finished upgrade records — written by `--continue` only. `history: false` when an older
 * upgrader's `--apply` already pushed this hop's entry, so it is not recorded twice.
 */
function stampUpgrade(manifest, plan, { history = true } = {}) {
  manifest.kit.version = plan.to.version ?? manifest.kit.version
  manifest.kit.commit = plan.to.commit
  // Keys a later release's manifest carries and this one has never had (`guard`, `localEdits`):
  // `.rocketflare.json` is never ported, so without this a copy older than them never gets them.
  for (const [k, v] of Object.entries(plan.manifestDefaults ?? {})) {
    if (!(k in manifest)) manifest[k] = v
  }
  // The guidance lists describe the KIT's files, so they are the target release's, always.
  for (const [k, v] of Object.entries(plan.manifestKit ?? {})) manifest[k] = v
  // The example surfaces' removal recipes (`pnpm examples`) describe the kit's files at the target.
  for (const [id, remove] of Object.entries(plan.exampleRecipes ?? {})) {
    const surface = manifest.surfaces.find(s => s.id === id)
    if (surface) surface.remove = remove
  }
  // Examples the release added, recorded so every later upgrade knows them — and, their anchors
  // missing, treats them as absent. Never their files.
  for (const a of plan.surfaces?.available ?? []) {
    if (!manifest.surfaces.some(s => s.id === a.id)) manifest.surfaces.push(a.surface)
  }
  if (history) {
    manifest.history.push({
      from: plan.from.commit,
      to: plan.to.commit,
      at: new Date().toISOString().slice(0, 10),
    })
  }
  writeManifest(manifest)
}

/**
 * Did an `--apply` stamp this plan, and its `--continue` never run? An upgrader up to 0.51.3
 * stamped on an apply that left no reject or conflict, so the `--continue` its manual steps end
 * with found the copy already on the target. The stamp equals the plan's target, the last history
 * entry is exactly this hop, and the plan carries no `continued` mark (`--continue` writes one).
 */
export function stampedByApply(manifest, plan, recorded) {
  const last = Array.isArray(manifest?.history) ? manifest.history.at(-1) : null
  return (
    !plan?.continued &&
    recorded === plan?.to?.commit &&
    last?.from === plan?.from?.commit &&
    last?.to === plan?.to?.commit
  )
}

/**
 * Files a copy generates from its OWN source, which a kit release therefore ships wrong for it: the
 * kit's file names the kit's examples. After a clean apply (and on `--continue`) each generator
 * the copy now has is run over the upgraded tree and what it writes is staged with the rest. A run
 * that fails — typically a dependency the release added, before `pnpm install` — is a warning,
 * and the command joins the gate's "Verify" lines.
 */
export const REGENERATED = [
  { script: 'scripts/unit-doors.mjs', file: 'apps/web/src/units/public-functions.json' },
  { script: 'scripts/plugin-api-doc.mjs', file: 'docs/plugin-api.md' },
]

/**
 * Generated files whose kit patch may not fit the copy's own version — it was generated from the
 * copy's source (its tomls, its LogoMark) — and that the copy rewrites anyway: never a reject. The
 * {@link REGENERATED} ones are rewritten after the apply; `worker-configuration.d.ts` by
 * `wrangler types`, which `pnpm typecheck` runs first (`pnpm types`).
 */
export const LEFT_TO_GENERATOR = new Map([
  ...REGENERATED.map(g => [g.file, `node ${g.script}`]),
  ['apps/web/worker-configuration.d.ts', '`pnpm web types` (typecheck runs it)'],
])

/** Run each {@link REGENERATED} generator present; `{ written, failed }` as repo-relative paths. */
function regenerate() {
  const written = []
  const failed = []
  for (const g of REGENERATED) {
    if (!existsSync(path.join(REPO_ROOT, g.script))) continue
    const before = existsSync(path.join(REPO_ROOT, g.file))
      ? readFileSync(path.join(REPO_ROOT, g.file), 'utf8')
      : null
    const r = spawnSync(process.execPath, [path.join(REPO_ROOT, g.script)], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    })
    if (r.status !== 0) {
      failed.push(g.script)
      warn(
        `warning: \`node ${g.script}\` failed (${(r.stderr || r.stdout || '').trim().split('\n')[0]}),`,
        `so ${g.file} still lists the kit's units, not yours. Run it after \`pnpm install\`.`
      )
      continue
    }
    const after = existsSync(path.join(REPO_ROOT, g.file))
      ? readFileSync(path.join(REPO_ROOT, g.file), 'utf8')
      : null
    if (after !== null && after !== before) written.push(g.file)
  }
  return { written, failed }
}

/** The "Verify" line for generators that could not run: after `pnpm install`, before the gate. */
const verifyLine = failed =>
  failed.length > 0
    ? `  pnpm install && ${failed.map(s => `node ${s}`).join(' && ')} && pnpm gate`
    : '  pnpm install && pnpm gate'

/** Untracked `*.rej` files anywhere in the tree: an apply's rejects not yet resolved. */
function pendingRejects() {
  return git(['ls-files', '--others', '--exclude-standard'])
    .split('\n')
    .filter(f => f.endsWith('.rej'))
}

/**
 * `--continue`: the one step that stamps. An apply never does, and re-running it cannot finish
 * (the tree is dirty, and the patch no longer applies to files already patched). This records the
 * plan that apply wrote, once the rejects are gone — and only if that plan started from the commit
 * this copy still records, so a stale plan never stamps a version the tree does not have. The one
 * exception is a stamp an older upgrader's apply wrote for this very plan (`stampedByApply`): that
 * hop is finished here, its history entry kept, rather than refused.
 */
function continueUpgrade(manifest, args) {
  const workRoot = path.join(REPO_ROOT, WORK_DIR, 'work')
  const candidates = args.to
    ? [path.join(workRoot, args.to, 'plan.json')]
    : (existsSync(workRoot) ? readdirSync(workRoot) : [])
        .map(d => path.join(workRoot, d, 'plan.json'))
        .filter(f => existsSync(f))
        .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
  const planFile = candidates.find(f => existsSync(f))
  if (!planFile) {
    warn(
      `error: no upgrade plan under ${WORK_DIR}/work${args.to ? ` for ${args.to}` : ''} to continue.`,
      'Run `pnpm kit:upgrade --to <version> --apply` first.'
    )
    return 1
  }
  const plan = JSON.parse(readFileSync(planFile, 'utf8'))
  // The commit this copy records — or, when it records only a version (`kit.commit` null, every
  // copy made before the installer stamped one) or an adopted tag, what the mirror resolves it to,
  // exactly as the plan run resolved it. Comparing the raw null refused every such copy.
  const recorded = recordedCommit(manifest)
  const applyStamped = stampedByApply(manifest, plan, recorded)
  if (recorded !== plan.from.commit && !applyStamped) {
    if (plan.continued && recorded === plan.to.commit) {
      warn(
        `error: ${plan.to.version ?? plan.to.ref} is already stamped: \`--continue\` recorded this plan on`,
        `${plan.continued}. Nothing written — commit the upgrade.`
      )
      return 1
    }
    warn(
      `error: ${path.relative(REPO_ROOT, planFile)} upgrades from ${plan.from.commit.slice(0, 12)},`,
      `but ${MANIFEST} records ${manifest.kit.commit ? manifest.kit.commit.slice(0, 12) : manifest.kit.version}: it is`,
      'already stamped, or the plan is from another run. Nothing written.'
    )
    return 1
  }
  const conflicted = (plan.applied?.conflicted ?? []).filter(f => {
    const abs = path.join(REPO_ROOT, f)
    return existsSync(abs) && CONFLICT_MARKER.test(readFileSync(abs, 'utf8'))
  })
  if (conflicted.length > 0) {
    warn(
      `error: ${conflicted.length} file(s) still carry conflict markers — resolve each block:`,
      ...conflicted.map(f => `  ${f}`)
    )
    return 4
  }
  const rejects = pendingRejects()
  if (rejects.length > 0) {
    warn(
      `error: ${rejects.length} reject(s) remain — resolve each by hand and delete it:`,
      ...rejects.map(r => `  ${r}`)
    )
    return 4
  }
  const regenerated = regenerate()
  stampUpgrade(manifest, plan, { history: !applyStamped })
  plan.continued = new Date().toISOString().slice(0, 10)
  writeFileSync(planFile, `${JSON.stringify(plan, null, 2)}\n`)
  gitQuiet(['add', '--', MANIFEST, ...regenerated.written])
  out(
    ...(applyStamped
      ? [
          `note: the --apply had already written ${plan.to.version ?? plan.to.ref} into ${MANIFEST} (an upgrader up to`,
          '0.51.3 did on an apply with no reject); this finishes what it left: the generated files and',
          'the keys and examples the release adds. History keeps the one entry for this hop.',
        ]
      : []),
    `✔ kit ${plan.to.version ?? plan.to.ref} recorded in ${MANIFEST} (${plan.to.commit.slice(0, 12)})`,
    ...regenerated.written.map(f => `  regenerated ${f}`),
    '',
    'Verify (the gate):',
    '  git add <each file you resolved>   the gate reads `git ls-files`',
    verifyLine(regenerated.failed)
  )
  return 0
}

/**
 * The kit commit `.rocketflare.json` stands for: `kit.commit`, else `kit.version`, resolved through
 * the cached mirror when it is not already a full id. Null when nothing resolves.
 */
function recordedCommit(manifest) {
  const ref = manifest.kit.commit ?? manifest.kit.version
  if (!ref) return null
  if (/^[0-9a-f]{40}$/.test(ref)) return ref
  const dir = path.join(REPO_ROOT, WORK_DIR, 'kit.git')
  if (!existsSync(dir)) return null
  const kit = mirror(dir)
  return kit.resolves(ref) ? kit.commitOf(ref) : null
}

function main(argv) {
  const args = parseArgs(argv)
  if (args.help) {
    out(USAGE)
    return 0
  }
  if (args.error) {
    warn(`error: ${args.error}`, '', USAGE)
    return 2
  }

  const { manifest, isKit } = readManifest(REPO_ROOT)
  if (!manifest) {
    warn(
      `error: ${MANIFEST} not found — this copy predates the upgrade path.`,
      '',
      'Find the kit commit you started from (the installer records it in the first commit):',
      '  git log --format=%B -1 $(git rev-list --max-parents=0 HEAD)',
      'then stamp it in:',
      '  node scripts/upgrade.mjs --adopt <commit-or-tag>'
    )
    return 5
  }

  if (args.adopt) {
    manifest.kit.commit = args.adopt
    writeManifest(manifest)
    out(
      `adopted — ${MANIFEST} now records kit commit ${args.adopt}.`,
      '',
      'Verify: node scripts/upgrade.mjs'
    )
    return 0
  }

  if (isKit) {
    warn(
      'error: this checkout IS the kit (no `app` block in .rocketflare.json), so there is nothing',
      'to upgrade. Run this in a copy made from the kit.'
    )
    return 1
  }

  // Before the clean-tree check: the tree a continue finishes is dirty by definition.
  if (args.continue) return continueUpgrade(manifest, args)
  // A decision runs over the tree as it is — usually just after an --apply, before the commit.
  if (args.decide) return decide(manifest, args)

  // Only `--apply` needs a clean tree: it stages exactly what it writes, which is one reviewable
  // diff only if nothing else was there. A plan run writes nothing outside the git-ignored
  // `.upgrade/`, so refusing it made every copy with a local edit pass `--force` just to look.
  if (args.apply && !args.dryRun && !args.force) {
    const dirty = dirtyTree(REPO_ROOT)
    if (dirty !== '') {
      warn(
        'error: the git tree is not clean — commit or stash first so the upgrade is one reviewable',
        'diff (or pass --force). A plan run (no --apply) works on a dirty tree. `git status --short`',
        'shows:',
        dirty
      )
      return 1
    }
  }
  if (args.applyDeletes && !args.apply) {
    warn('note: --apply-deletes only acts with --apply; this run deletes nothing')
  }

  const names = deriveNames(manifest.app.slug, manifest.app.display, {
    domain: manifest.app.domain,
  })

  // 1/6 — the mirror
  const kit = ensureMirror(manifest.kit.repo, path.join(REPO_ROOT, WORK_DIR, 'kit.git'), {
    fetch: args.fetch,
    cwd: REPO_ROOT,
    warn,
  })
  // A handed-over run (`handOver`) was started by the copy's own upgrader, which has already said
  // both of these: saying them again printed `1/6 kit` twice.
  const delegated = Boolean(process.env[UPGRADE_DELEGATED_ENV])
  if (!delegated) {
    out(`✔ 1/6 kit       mirror ${WORK_DIR}/kit.git ready (${manifest.kit.repo})`)
    if (!gitQuiet(['check-ignore', '-q', WORK_DIR]).ok) {
      warn(`note: add \`${WORK_DIR}/\` to .gitignore — it is a cache, not part of your app`)
    }
  }

  // refs
  const from = args.from ?? manifest.kit.commit ?? manifest.kit.version
  if (!kit.resolves(from)) {
    warn(
      `error: '${from}' is not in the kit's history. The kit does not rewrite released history, so`,
      'this usually means the ref was a local commit. Pass --from <tag> with the release you started from.'
    )
    return 1
  }
  // A copy below the replant release is never AIMED at it: with no `--to`, its target is the
  // newest release it can port, and the replant release is named instead of planned.
  const newest = kit.latestTag()
  const pinned = /^\d+\.\d+\.\d+$/.test(from) ? from : manifest.kit.version
  const capped =
    !args.to && crossesReplant(pinned, newest) ? newestBeforeReplant(kit.releaseTags()) : null
  if (capped) {
    out(
      `  target      ${capped}, the newest ${preReplantLine()} release — ${newest} is reached by replanting, not by this (${REPLANT_GUIDE})`
    )
  }
  const to = args.to ?? capped ?? newest
  if (!to || !kit.resolves(to)) {
    warn(
      `error: cannot resolve the target ref${to ? ` '${to}'` : ' (no release tags in the mirror)'}`
    )
    return 1
  }
  const toVersion = /^\d+\.\d+\.\d+$/.test(to) ? to : null
  const fromVersion = pinned

  if (kit.commitOf(from) === kit.commitOf(to)) {
    out('', `Already on ${to} — nothing to do.`)
    return 0
  }
  // Going BACKWARDS. Not an error — replaying an older kit on purpose is a legitimate, if rare,
  // thing to want — but silently it reads as "the kit deleted 22 file(s)", including whole
  // subsystems, which is alarming and easy to act on by mistake. The usual cause is an untagged
  // branch head as `--from`, leaving `latestTag()` to pick an OLDER release as the target.
  if (kit.isAncestor(to, from)) {
    warn(
      `warning: '${to}' is an ancestor of '${from}' — this diff runs BACKWARDS, so kit additions`,
      'read as deletions. Pass --to <later ref> unless you meant to go back.'
    )
  }

  // The replant release (`REPLANT_RELEASE`) is never ported: a copy below it replants onto it.
  // Refused here, before the stops and the hand-over, and with no `--force`: there is no plan to
  // force. A copy whose own (older) upgrader cannot say this still reaches it, because that
  // upgrader hands the run to the TARGET release's script (`handOver`) — this one. A target that
  // is a branch or a commit is judged by the kit version its manifest records.
  const targetVersion = toVersion ?? manifestVersionAt(kit, to)
  if (crossesReplant(fromVersion, targetVersion)) {
    warn(
      ...replantRefusal({
        from: fromVersion,
        to: targetVersion === to ? to : `${to} (${targetVersion})`,
        newestOld: newestBeforeReplant(kit.releaseTags()),
      })
    )
    return 1
  }

  // A release a copy must stop at on the way (`upgradeStops`): crossing it in one jump is planned
  // by an upgrader that cannot do the job, so it is refused before anything is read.
  const stop = stopBefore(fromVersion, toVersion)
  if (stop && !args.force) {
    warn(
      `error: a copy on ${fromVersion} goes to ${stop.at} first — ${stop.why}`,
      '',
      `  pnpm kit:upgrade --to ${stop.at} --apply`,
      `  pnpm kit:upgrade --to ${stop.at} --continue`,
      '',
      `Finish and commit that release, then run \`pnpm kit:upgrade\` again for ${to}.`,
      '(--force plans the jump anyway.)'
    )
    return 1
  }

  // The TARGET release's upgrader plans this jump, not this copy's: a fix to the upgrader released
  // inside the range otherwise never applies to the one jump that crosses it (#178).
  if (!delegated) {
    const handed = handOver(kit, to, names, argv)
    if (handed !== null) return handed
  }
  // Every blob of both ends in one round trip. The mirror is blobless, and this run reads most of
  // both trees — the diff, each file's two versions, a `git grep` for kit-website links — which,
  // fetched lazily one blob per request, made a first plan take minutes at almost no CPU.
  kit.prefetchTrees([from, to])

  // 2/6 — surfaces
  const tracked = git(['ls-files']).trim().split('\n')
  const absent = absentSurfaces(manifest, tracked)
  const presentCount = manifest.surfaces.length - absent.length
  out(
    `✔ 2/6 surfaces  ${presentCount} of ${manifest.surfaces.length} present` +
      (absent.length > 0 ? ` — absent: ${absent.join(', ')}` : '')
  )

  // 2b — installed plugins. Reported before anything is classified, because "which plugins are
  // installed" changes what this run may write (their files are skipped wholesale) and what has to
  // happen after it (one `pnpm plugin upgrade` each).
  const plugins = pluginSurfaces(manifest).filter(p => !absent.includes(p.id))
  // A vendored plugin (the kit's own repository, no subdirectory — `example-feature`) has no
  // release chain of its own: `classifyPath` ports its files as core, here, and `pnpm plugin
  // upgrade` refuses it. Only the others are owned by their own repositories.
  const ownRepoPlugins = plugins.filter(p => !isVendored(p.source, manifest.kit.repo))
  const vendoredPlugins = plugins.filter(p => !ownRepoPlugins.includes(p))
  if (ownRepoPlugins.length > 0) {
    out(
      `  plugins     ${ownRepoPlugins.map(p => `${p.id}@${p.source?.version ?? '?'}`).join(', ')}` +
        ` — owned by their own repos; upgrade each with \`pnpm plugin upgrade <id>\` after this`
    )
  }
  if (vendoredPlugins.length > 0) {
    out(
      `  vendored    ${vendoredPlugins.map(p => p.id).join(', ')} — shipped inside the kit, so this` +
        ' upgrade ports it like core'
    )
  }
  // A vendored plugin is exempt, for the reason `plugin check` gives: the kit release that moves
  // the kit moves it too, so its range names the kit it shipped inside. One predicate, both tools.
  const unsupported = unsupportedForKit(plugins, {
    kitRepo: manifest.kit.repo,
    version: toVersion,
  })
  if (unsupported.length > 0 && !args.force) {
    warn(
      `error: ${unsupported.length} installed plugin(s) do not support kit ${toVersion}:`,
      ...unsupported.map(p => `  ${p.id} needs kit ${p.minKit} or newer`),
      '',
      'Three honest answers: stay on this kit version, `pnpm plugin remove <id>` first, or pass',
      '--force and fix what breaks — the gate is what will tell you.'
    )
    return 6
  }
  for (const p of unsupported) {
    warn(`warning: ${p.id} needs kit ${p.minKit} or newer — forced past it`)
  }

  // 3/6 — notes
  const notes = notesBetween(kit, to, { after: fromVersion, through: toVersion })
  const applicableNotes = notes.filter(n => {
    // `parseNote`, never a regex over the raw text: a hand-rolled `^requires_surfaces:\s*\[(.*)\]`
    // matches INLINE lists only, so a note written as a block sequence read as EMPTY and the whole
    // release was deemed applicable to an app that does not have the surface. README.md permits
    // both spellings, and `parseNote` is the one reader that knows it (and is quote-aware).
    const declared = parseNote(n.text)?.data?.requires_surfaces
    // `Array.isArray`, not `?? []`: a malformed `requires_surfaces: feature-agents` parses as a
    // SCALAR, and `.some` on a string is a TypeError — a generic crash on the upgrade path, which
    // is the failure shape this read was fixed to remove. An unreadable value means "not gated".
    const req = Array.isArray(declared) ? declared : []
    return !req.some(id => absent.includes(id))
  })
  out(
    `✔ 3/6 notes     ${notes.length} release note(s)` +
      (notes.length !== applicableNotes.length
        ? `, ${notes.length - applicableNotes.length} not applicable to this app`
        : '')
  )

  // 4/6 — classify
  // The TARGET kit's kit-only list, read out of the mirror: `.rocketflare.json` is never ported, so
  // this copy's own file only knows the kit-only paths of the release it was made from, and a later
  // release that declares a new one must still never land it here. Unreadable = the local list.
  const localSet = new Set(tracked)
  const targetManifest = kit.tryShow(to, MANIFEST)
  let targetKitOnly = []
  let target = null
  if (targetManifest.ok) {
    try {
      target = JSON.parse(targetManifest.out)
      targetKitOnly = kitOnlyGlobs(target)
    } catch {
      targetKitOnly = []
    }
  }
  // Who owns each guidance file, as the TARGET release says (the copy's manifest is never ported):
  // null until the release that splits guidance, and then every class below is as before.
  const targetGuidance =
    target?.guidance && Array.isArray(target.guidance.kit) ? target.guidance : null
  // The same reason: an EXAMPLE the target release adds is a surface this copy's manifest has
  // never heard of, so its files would classify as new core and be ported. They are absent here —
  // reported as available, recorded absent at the stamp — because an example is for a fresh copy.
  // "Adds" is read against the kit's manifest at `from`: an example that release already had and
  // this copy's list lacks is one the copy deleted, entry and all, and it stays deleted.
  const baseManifest = kit.tryShow(from, MANIFEST)
  let base = null
  if (baseManifest.ok) {
    try {
      base = JSON.parse(baseManifest.out)
    } catch {
      base = null
    }
  }
  const arriving = arrivingExamples(manifest, target, base)
  const classifyAbsent = [...absent, ...arriving.map(s => s.id)]
  // And a `manual` entry the kit dropped in the range (`retiredManual`): the copy's own list still
  // names it, but the kit no longer treats the path as yours to decide — when it deleted the file
  // too, that is a deletion like any other.
  const fromManifest = kit.tryShow(from, MANIFEST)
  let retired = []
  if (fromManifest.ok) {
    try {
      retired = retiredManual(JSON.parse(fromManifest.out), target)
    } catch {
      retired = []
    }
  }
  const classifyManifest = {
    ...manifest,
    surfaces: [...manifest.surfaces, ...arriving],
    manual: (manifest.manual ?? []).filter(g => !retired.includes(g)),
  }
  // The app's unit lists, which the core this run ports imports: created empty where missing.
  const appLists = missingAppLists(p => localSet.has(p) || existsSync(path.join(REPO_ROOT, p)))
  const changes = collectChanges(kit, from, to)
  const renames = collectRenames(kit, from, to)
  // What the copy has, for the guidance classes: a path on disk, or one the kit did not have at
  // `from` (new in this hop, so not one the copy removed). Paths only: never a blob read.
  const kitAtFrom = new Set()
  if (targetGuidance) {
    for (const f of kit.listFiles(from)) {
      for (let p = f; p.includes('/'); p = p.slice(0, p.lastIndexOf('/'))) kitAtFrom.add(p)
      kitAtFrom.add(f)
    }
  }
  const has = p =>
    localSet.has(p) || existsSync(path.join(REPO_ROOT, p)) || !kitAtFrom.has(p.replace(/\/$/, ''))
  const files = changes.map(c => ({
    ...c,
    ...classifyPath(c.path, {
      manifest: classifyManifest,
      absent: classifyAbsent,
      existsLocally: localSet.has(c.path),
      change: c.change,
      includeKitTooling: args.includeKitTooling,
      kitOnly: targetKitOnly,
      guidance: targetGuidance,
      has,
    }),
  }))
  // The copy's own text in kit-owned guidance, moved to the app's files before the kit's text
  // replaces it (`guidanceSplit`): `writes` is every guidance file this run writes whole.
  const guidance = guidanceSplit({
    kit,
    from,
    to,
    fromVersion,
    release: toVersion ?? to.slice(0, 12),
    names,
    files,
    renames,
    localSet,
    guidance: targetGuidance,
  })

  // A plugin's `registries[]` are the kit's own files (the five barrels), so the kit may change
  // them and this run may apply that change — but the line the plugin owns lives there, so a
  // conflict lands on somebody who did not write either side. Annotate rather than skip.
  for (const f of files) {
    const owners = plugins
      .filter(p => (p.registries ?? []).some(r => r === f.path || matchesAny(f.path, [r])))
      .map(p => p.id)
    if (owners.length > 0) f.touchesPluginRegistry = owners
  }
  // Why this copy differs from the kit here, when it recorded it (`localEdits`): shown beside the
  // kit's change so the hunk is decided knowing what the local line is for.
  for (const f of files) {
    const edit = localEditFor(manifest, f.path)
    if (edit) f.localEdit = edit
  }

  const warnings = []
  // A VENDORED plugin's files brought to the target, not only moved by this hop. An upgrader older
  // than the hand-over skipped them as plugin-owned, so a copy can be stamped at a later release
  // while they are still at the release it was made from — and this hop's diff, applied to them,
  // neither lands nor brings the skipped range with it. Each file is compared with the kit's own
  // releases (translated) to find the one it really is, and ported from there (`f.base`).
  const drifted = vendoredDrift({
    kit,
    from,
    to,
    fromVersion,
    names,
    files,
    tracked,
    vendoredPlugins,
  })
  for (const d of drifted.files) {
    const existing = files.find(f => f.path === d.path)
    if (existing) Object.assign(existing, d)
    else files.push(d)
  }
  warnings.push(...drifted.warnings)

  // The look (`LOOK_FILES`): a copy that changed it keeps it. Its look files are `manual` this time
  // — the patch would land every hunk that merged cleanly and restyle the app by halves — and the
  // look changes only through `pnpm design:docs --adopt-default-look`. A copy still on the kit's
  // look takes them like any other file.
  const lookDiverged = lookDivergence({
    local: Object.fromEntries(
      LOOK_FILES.map(p => [
        p,
        localSet.has(p) ? readFileSync(path.join(REPO_ROOT, p), 'utf8') : null,
      ])
    ),
    base: Object.fromEntries(
      LOOK_FILES.map(p => {
        const r = kit.tryShow(from, p)
        return [p, r.ok ? applyNames(r.out, names) : null]
      })
    ),
  })
  if (lookDiverged.length > 0) {
    for (const f of files) {
      if (!LOOK_FILES.includes(f.path)) continue
      if (f.class === 'added') {
        // A look file the release adds (`theme.css`, when the stylesheet is split): the kit's
        // file would bring the kit's palette into an app with its own. The app's look is moved
        // into it instead, as a merged copy to start from (`ownLookForAddedFile`).
        const own = ownLookForAddedFile(f.path, applyNames(kit.show(to, f.path), names), {
          [LOOK_FILES[4]]: localSet.has(LOOK_FILES[4])
            ? readFileSync(path.join(REPO_ROOT, LOOK_FILES[4]), 'utf8')
            : null,
        })
        if (own === null) continue
        f.class = 'manual'
        f.reason =
          `${lookManualReason(lookDiverged)}. This release adds ${f.path.split('/').pop()}: the ` +
          "merged copy is the kit's file holding your token blocks, moved out of your index.css"
        f.look = true
        f.ownLook = own
        continue
      }
      if (f.class !== 'modified' && f.class !== 'added-collides') continue
      f.class = 'manual'
      f.reason = lookManualReason(lookDiverged)
      f.look = true
    }
  }

  // Kit-website links an older name map rewrote into the app's domain (`kitSiteRepairs`): found in
  // every tracked file whose kit version links the site, whether or not this release changed it.
  const repairs = siteRepairs({ kit, to, names, localSet })

  // Every path this release names, before anything is written — a plan run included, because its
  // artifacts are written under the same paths. An added file also must not land through a symlink.
  const unsafePaths = files.flatMap(f => {
    const problem =
      repoPathProblem(f.path) ?? (f.class === 'added' ? writePathProblem(REPO_ROOT, f.path) : null)
    return problem ? [`  ${f.path} ${problem}`] : []
  })
  if (unsafePaths.length > 0) {
    warn(
      `error: ${unsafePaths.length} path(s) in this release cannot be written here:`,
      ...unsafePaths,
      '',
      'Nothing has been written.'
    )
    return 1
  }

  const byClass = {}
  for (const f of files) byClass[f.class] = (byClass[f.class] ?? 0) + 1

  // 5/6 — artifacts
  const workRoot = path.join(REPO_ROOT, WORK_DIR, 'work', toVersion ?? to.slice(0, 12))
  const workDir = path.relative(REPO_ROOT, workRoot).split(path.sep).join('/')
  const artifacts = makeWriter(workRoot)
  const write = artifacts.write

  const patches = []
  const addedFiles = []
  // The kit-only paths of both ends: what a merged manifest or settings file must never name.
  const kitOnlyList = kitOnlyGlobs(manifest, targetKitOnly)
  let lookTokens = null
  if (!args.dryRun) {
    artifacts.reset()
    for (const f of files) {
      if (f.class === 'modified' || f.class === 'verbatim') {
        const raw = kit.run(['diff', '--no-renames', f.base ?? from, to, '--', f.path])
        const blocks = splitDiff(raw)
        if (blocks.length === 0) continue
        let translated
        try {
          translated = blocks
            .map(b => {
              const t = translateBlock(b, names, { translate: f.translate })
              // The hunk headers are only valid because a substitution moves columns, never
              // lines. Assert it rather than trust it.
              if (countLines(stripIndexLines(b.raw)) !== countLines(t)) {
                throw new Error(`translation changed the line count of ${f.path}`)
              }
              return t
            })
            .join('')
        } catch (err) {
          warnings.push(`${f.path}: ${err.message}`)
          f.class = 'binary'
          continue
        }
        write(path.join('files', `${f.path}.patch`), translated)
        patches.push(translated)
      } else if (f.class === 'added' || f.class === 'added-collides') {
        const body = kit.show(to, f.path)
        const text = f.translate ? applyNames(body, names) : body
        write(path.join('added', f.path), text)
        if (f.class === 'added') addedFiles.push(f.path)
      } else if (
        f.class === 'migration-derived' ||
        f.class === 'manual-toml' ||
        f.class === 'manual-env' ||
        f.class === 'manual' ||
        f.class === 'binary'
      ) {
        if (f.change !== 'deleted') write(path.join('reference', f.path), kit.show(to, f.path))
        if (typeof f.ownLook === 'string') {
          write(path.join('merged', f.path), f.ownLook)
          f.merge = { path: `${workDir}/merged/${f.path}`, conflicts: 0 }
        }
        // A file that is yours to decide (package.json, the tomls, .dev.vars.example) still gets a
        // 3-way merge to start from: most of what changed in it is the kit's, and the merge
        // places it beside your own lines instead of leaving you to diff two versions by eye.
        // Never a migration: the kit's journal and snapshots describe the kit's schema history,
        // and a copy that took a merge of them would break its own `db:generate` chain.
        if (
          f.change === 'modified' &&
          f.class !== 'binary' &&
          f.class !== 'migration-derived' &&
          localSet.has(f.path)
        ) {
          const merged = mergeKitChange(f, {
            kit,
            from: f.base ?? from,
            to,
            names,
            workRoot,
            translate: !isExcluded(f.path),
            kitOnly: kitOnlyList,
            ownLook: f.look === true,
          })
          if (merged) {
            write(path.join('merged', f.path), merged.text)
            f.merge = { path: `${workDir}/merged/${f.path}`, conflicts: merged.conflicts }
          }
        }
      }
    }
    // The look files merged above kept the app's look whole; the tokens the release added come
    // back here, derived from the app's palette, in the merged copies (`keepOwnLookTokens`).
    lookTokens = addOwnLookTokens({ kit, to, names, files, workRoot, workDir, write })
    for (const n of notes) write(path.join(NOTES_SUBDIR, path.basename(n.file)), n.text)
    write('apply.patch', patches.join(''))
    // Every guidance file as this run will write it, and the copy's own before it: to review.
    for (const [rel, text] of guidance.writes) write(path.join('guidance', rel), text)
    for (const [rel, text] of guidance.was) write(path.join('guidance-was', rel), text)
  }

  const plan = {
    from: {
      ref: from,
      commit: kit.commitOf(from),
      version: fromVersion,
    },
    to: { ref: to, commit: kit.commitOf(to), version: toVersion },
    names: {
      slug: names.slug,
      snake: names.snake,
      upper: names.upper,
      display: names.display,
      domain: names.domain,
    },
    plugins: plugins.map(p => ({
      id: p.id,
      version: p.source?.version ?? null,
      minKit: p.minKit ?? null,
      // Same answer the text report gives, vendored exemption included. Read `minKit`, not the
      // deleted `requires.kit`: reading the old field left `supported` permanently null for every
      // plugin, so `--json` answered "cannot tell" where the text report answered correctly.
      supported: toVersion && p.minKit ? !unsupported.includes(p) : null,
    })),
    surfaces: {
      present: manifest.surfaces.map(s => s.id).filter(id => !absent.includes(id)),
      absent,
      // New examples in the target release: available, not applied (recorded absent at the stamp).
      available: arriving.map(s => ({ id: s.id, label: s.label ?? s.id, surface: s })),
    },
    appLists: appLists.map(l => l.path),
    notes: notes.map(n => ({
      version: n.version,
      // `file` is the note's path in the KIT; `path` is where this run copied it — the one to read,
      // since a copy has no `docs/upgrades/<to>.md` until `--apply` writes it. Null on a dry run.
      file: n.file,
      path: args.dryRun ? null : notePath(workDir, n.file),
      applicable: applicableNotes.includes(n),
    })),
    files: files.map(f => ({
      path: f.path,
      class: f.class,
      change: f.change,
      reason: f.reason,
      surface: f.surface,
      touchesPluginRegistry: f.touchesPluginRegistry,
      ...(f.localEdit ? { localEdit: f.localEdit } : {}),
      ...(f.base ? { base: f.base } : {}),
      ...(f.look ? { look: true } : {}),
      ...(f.merge ? { merge: f.merge } : {}),
    })),
    // A move into a kit-only path is a file this copy never carries: nothing to carry across. Nor
    // is one the guidance split carried itself (its own text already moved to the app's file).
    renames: renames.filter(
      r => !matchesAny(r.to, kitOnlyList) && !guidance.removed.includes(r.from)
    ),
    repairs: repairs.map(r => ({ path: r.path, repaired: r.repaired })),
    look: {
      diverged: lookDiverged,
      ...(lookTokens ? { added: lookTokens.added, failing: lookTokens.failing } : {}),
    },
    manifestDefaults: manifestDefaults(manifest, target),
    exampleRecipes: exampleRecipes(manifest, target),
    manifestKit: targetGuidance
      ? { ...(target.$guidance ? { $guidance: target.$guidance } : {}), guidance: targetGuidance }
      : {},
    guidance: {
      written: [...guidance.writes.keys()],
      moved: guidance.moved,
      removed: guidance.removed,
    },
    counts: byClass,
    warnings,
    workDir,
  }
  if (!args.dryRun) {
    write('plan.json', `${JSON.stringify(plan, null, 2)}\n`)
    write('plan.md', renderPlan(plan, notes))
  }
  out(
    `✔ 4/6 patch     ${files.length} changed file(s): ` +
      Object.entries(byClass)
        .sort()
        .map(([k, v]) => `${v} ${k}`)
        .join(', ')
  )
  out(`✔ 5/6 plan      ${args.dryRun ? '(dry run — nothing written)' : `${plan.workDir}/plan.md`}`)

  // 6/6 — apply
  let rejected = 0
  // What this run wrote, so it can stage exactly that (the source scanners list files with
  // `git ls-files`, and the gate run straight after an apply must see the new files).
  const toStage = []
  const rejectedFiles = []
  const mergedFiles = []
  const conflictedFiles = []
  // Generated files whose patch did not fit: no reject, their generator rewrites them.
  const leftToGenerator = []
  // Files where the kit removed text this copy does not have: those hunks were dropped.
  const alreadyRemoved = []
  const removed = []
  const keptDeletes = []
  let regenerated = { written: [], failed: [] }
  if (args.apply && !args.dryRun) {
    // Before the patch: a hunk whose context carries a kit link now matches the repaired line.
    for (const r of repairs) writeFileSync(path.join(REPO_ROOT, r.path), r.text)
    for (const rel of addedFiles) {
      const abs = containedPath(REPO_ROOT, rel)
      mkdirSync(path.dirname(abs), { recursive: true })
      writeFileSync(abs, readFileSync(path.join(workRoot, 'added', rel), 'utf8'))
    }
    if (patches.length > 0) {
      const combined = path.join(workRoot, 'apply.patch')
      const check = gitQuiet([
        '-c',
        'core.autocrlf=false',
        'apply',
        '--check',
        '--whitespace=nowarn',
        '-p1',
        combined,
      ])
      if (check.ok) {
        git(['-c', 'core.autocrlf=false', 'apply', '--whitespace=nowarn', '-p1', combined])
        for (const f of files) {
          if (f.class !== 'modified' && f.class !== 'verbatim') continue
          if (existsSync(path.join(workRoot, 'files', `${f.path}.patch`))) toStage.push(f.path)
        }
      } else {
        const applyOne = (one, extra = []) =>
          gitQuiet([
            '-c',
            'core.autocrlf=false',
            'apply',
            ...extra,
            '--whitespace=nowarn',
            '-p1',
            one,
          ])
        for (const f of files.filter(x => x.class === 'modified' || x.class === 'verbatim')) {
          const one = path.join(workRoot, 'files', `${f.path}.patch`)
          if (!existsSync(one)) continue
          if (applyOne(one).ok) {
            toStage.push(f.path)
            continue
          }
          // The patch's context no longer matches — usually only because the copy's own formatter
          // sorted the imports differently from the kit's at the old version (#178). A 3-way merge
          // of the two kit versions into the copy's file resolves most of those outright.
          const merged = existsSync(path.join(REPO_ROOT, f.path))
            ? mergeKitChange(f, {
                kit,
                from: f.base ?? from,
                to,
                names,
                workRoot,
                translate: f.translate,
                kitOnly: kitOnlyList,
              })
            : null
          if (merged && merged.conflicts === 0) {
            writeFileSync(path.join(REPO_ROOT, f.path), merged.text)
            toStage.push(f.path)
            mergedFiles.push(f.path)
          } else if (LEFT_TO_GENERATOR.has(f.path)) {
            leftToGenerator.push(f.path)
          } else if (merged && args.threeWay) {
            writeFileSync(path.join(REPO_ROOT, f.path), merged.text)
            conflictedFiles.push(f.path)
          } else if (applyOne(one, ['--reject']).ok) toStage.push(f.path)
          else {
            // A hunk removing only text this copy never took (it rejected the release that added
            // it) is already applied: dropped from the reject, and a reject left with none goes.
            // Prose only: in code, a line the kit removes and the copy has edited stays a reject,
            // because the edited line is still there and someone has to decide about it.
            const rej = path.join(REPO_ROOT, `${f.path}.rej`)
            const left =
              f.path.endsWith('.md') && existsSync(rej)
                ? dropAppliedRemovals(
                    readFileSync(rej, 'utf8'),
                    readFileSync(path.join(REPO_ROOT, f.path), 'utf8')
                  )
                : { text: '', dropped: 0 }
            if (left.dropped > 0) alreadyRemoved.push(f.path)
            if (left.text === null) {
              rmSync(rej)
              toStage.push(f.path)
            } else {
              if (left.dropped > 0) writeFileSync(rej, left.text)
              rejected += 1
              rejectedFiles.push(f.path)
            }
          }
        }
      }
    }
    toStage.push(...addedFiles)
    // Guidance is written whole — the kit's replaced, the app's carrying what was moved into it —
    // and a kit rule's old path removed once its text has a new home (`guidanceSplit`).
    for (const [rel, text] of guidance.writes) {
      const abs = containedPath(REPO_ROOT, rel)
      mkdirSync(path.dirname(abs), { recursive: true })
      writeFileSync(abs, text)
      toStage.push(rel)
    }
    for (const rel of guidance.removed) {
      if (gitQuiet(['rm', '-q', '--', rel]).ok) removed.push(rel)
      else keptDeletes.push(rel)
    }
    for (const l of appLists) {
      const abs = containedPath(REPO_ROOT, l.path)
      mkdirSync(path.dirname(abs), { recursive: true })
      writeFileSync(abs, l.text)
      toStage.push(l.path)
    }
    // A repaired file is staged with the rest, unless its patch left work in it.
    for (const r of repairs) {
      if (!rejectedFiles.includes(r.path) && !conflictedFiles.includes(r.path)) toStage.push(r.path)
    }
    // Translated kit files are formatted for the kit's names, not this app's: a longer name pushes
    // an import past 100 columns or re-sorts it, and the gate's first step fails on a file this run
    // wrote. The same Biome pass `pnpm plugin` runs over what it writes.
    const formatted = formatWritten(
      REPO_ROOT,
      [...new Set(toStage)].filter(
        p => BIOME_FILE_RE.test(p) && existsSync(path.join(REPO_ROOT, p))
      ),
      { warn }
    )
    // `--apply-deletes`: after the patch, before the stamp. `git rm` — never a plain unlink — so a
    // file with local edits (possible only under --force) is refused and kept, not lost.
    if (args.applyDeletes) {
      for (const f of files.filter(x => x.class === 'deleted' && localSet.has(x.path))) {
        if (gitQuiet(['rm', '-q', '--', f.path]).ok) removed.push(f.path)
        else keptDeletes.push(f.path)
      }
    }
    const patched =
      patches.length -
      rejected -
      conflictedFiles.length -
      mergedFiles.length -
      leftToGenerator.length
    out(
      `✔ 6/6 apply     ${addedFiles.length} added, ${patched} patched` +
        (mergedFiles.length > 0 ? `, ${mergedFiles.length} merged 3-way` : '') +
        (conflictedFiles.length > 0 ? `, ${conflictedFiles.length} with conflict markers` : '') +
        (rejected > 0 ? `, ${rejected} with rejects (*.rej beside the file)` : '')
    )
    // What `--continue` checks before it stamps: a conflict leaves no `.rej` to look for.
    plan.applied = { merged: mergedFiles, conflicted: conflictedFiles, rejected: rejectedFiles }
    write('plan.json', `${JSON.stringify(plan, null, 2)}\n`)
    const outstanding = rejected + conflictedFiles.length
    // `--apply` never stamps — `--continue` always does. A clean patch is not a finished upgrade:
    // the `manual` files (package.json, the tomls) and the notes' decisions are still to do, and an
    // apply that stamped left the `--continue` those steps end with refusing a plan that no longer
    // started from what the copy recorded.
    if (outstanding === 0) {
      regenerated = regenerate()
      toStage.push(...regenerated.written)
    }
    if (toStage.length > 0) git(['add', '--', ...toStage])
    out(
      `  staged      ${toStage.length} file(s)${removed.length > 0 ? ` and ${removed.length} deletion(s)` : ''}` +
        ' — `git diff --cached` is the upgrade' +
        (outstanding > 0
          ? `; ${outstanding} file(s) with rejects or conflicts left unstaged until you resolve them`
          : '')
    )
    if (formatted) out(`  formatted   ${formatted}`)
    for (const f of regenerated.written) out(`  regenerated ${f}`)
    for (const f of leftToGenerator) {
      if (!regenerated.written.includes(f)) {
        out(
          `  generated   ${f} — the kit's patch does not fit this copy's version; ${LEFT_TO_GENERATOR.get(f)} rewrites it`
        )
      }
    }
    for (const r of repairs) {
      out(`  repaired    ${r.path} — ${r.repaired.map(x => `${x.from} → ${x.to}`).join(', ')}`)
    }
    for (const m of mergedFiles)
      out(`  merged      ${m} — the patch did not apply; a 3-way merge did`)
    for (const a of alreadyRemoved)
      out(`  already     ${a} — the kit removed text this copy does not have; that hunk is dropped`)
    for (const m of guidance.moved)
      out(
        `  moved       ${m.app} block(s) of this app's own text${m.edited ? ` and ${m.edited} edited kit block(s), in a comment,` : ''} from ${m.from} to ${m.to}`
      )
    for (const c of conflictedFiles) {
      warn(`conflict: ${c} — resolve the <<<<<<< / >>>>>>> blocks, then \`git add\` it`)
    }
    for (const k of keptDeletes) {
      warn(
        `warning: ${k} — the kit deleted it, but \`git rm\` refused (local edits?); left in place`
      )
    }
    // The hand-over only works if the copy's OWN upgrader can hand over: one left behind (its patch
    // rejected, or never ported) plans every later jump itself, with every fix since missing.
    const ownScript = path.join(REPO_ROOT, UPGRADER_FILES.script)
    if (existsSync(ownScript) && upgraderLeftBehind(readFileSync(ownScript, 'utf8'))) {
      warn(
        `WARNING: this copy's ${UPGRADER_FILES.script} still predates the hand-over, so the next`,
        "`pnpm kit:upgrade` will plan with it, not with the target release's. Take the kit's file",
        `(\`git --git-dir ${WORK_DIR}/kit.git show ${plan.to.ref}:${UPGRADER_FILES.script} > ${UPGRADER_FILES.script}\`)`,
        'and resolve its reject before you commit this upgrade.'
      )
    }
    if (outstanding > 0) {
      warn(
        `note: ${MANIFEST} is not stamped yet. Resolve each *.rej by hand and delete it, resolve`,
        'each conflict block and the manual files below, then run',
        `\`pnpm kit:upgrade --to ${plan.to.ref} --continue\`.`
      )
      if (rejected > 0 && !args.threeWay) {
        warn('A rejected file can also be retried as a 3-way merge with conflict markers: --3way.')
      }
    } else {
      out(
        `  not stamped ${MANIFEST} still records the old version: once the manual files and decisions`,
        `              below are done, \`pnpm kit:upgrade --to ${plan.to.ref} --continue\` records ${plan.to.ref}`
      )
    }
  } else {
    out(`✔ 6/6 apply     not applied (re-run with --apply)`)
  }

  // The manual decisions the notes in range name (`app_steps`), over the tree as it now is.
  plan.decisions = dueDecisions(applicableNotes, manifest, {
    pendingFiles:
      args.apply && !args.dryRun
        ? null
        : new Set(
            files.filter(f => f.class === 'modified' || f.class === 'added').map(f => f.path)
          ),
  })
  if (args.json) out(JSON.stringify(plan, null, 2))
  else {
    const flags = {
      dryRun: args.dryRun,
      applied: args.apply && !args.dryRun,
      applyDeletes: args.applyDeletes,
      removed,
    }
    out('', ...report(plan, notes, applicableNotes, flags), '')
  }

  out(
    ...(args.apply && !args.dryRun
      ? ['Finish (records the version):', `  pnpm kit:upgrade --to ${plan.to.ref} --continue`, '']
      : []),
    'Verify (the gate):',
    ...(rejected + conflictedFiles.length > 0 ? ['  git add <each file you resolved>'] : []),
    verifyLine(regenerated.failed),
    ...(files.some(f => f.class === 'migration-derived')
      ? ["  pnpm db:generate   your OWN migration for the kit schema change — never copy the kit's"]
      : [])
  )
  if (rejected + conflictedFiles.length > 0) return 4
  return 0
}

/**
 * Run the target release's `upgrade.mjs` in place of this one, when it differs and knows how to be
 * handed a checkout. Its script and `lib/` are extracted from the mirror into `.upgrade/tool/`,
 * translated as the rename translated this copy's (a file the rename skips stays verbatim), and run
 * with the same arguments plus `--to`, `--no-fetch`. Returns its exit code, or null to carry on
 * here.
 */
/** The `kit.version` the manifest at `ref` records, or null when it has none or cannot be read. */
function manifestVersionAt(kit, ref) {
  const shown = kit.tryShow(ref, MANIFEST)
  if (!shown.ok) return null
  try {
    const version = JSON.parse(shown.out)?.kit?.version
    return /^\d+\.\d+\.\d+$/.test(version ?? '') ? version : null
  } catch {
    return null
  }
}

function handOver(kit, to, names, argv) {
  const local = readFileSync(path.join(HERE, 'upgrade.mjs'), 'utf8')
  const shown = kit.tryShow(to, UPGRADER_FILES.script)
  const decision = upgraderHandoff({ local, target: shown.ok ? shown.out : null })
  if (decision === 'same') return null
  if (decision === 'too-old') {
    warn(
      `note: ${to}'s upgrader differs from this copy's but predates the hand-over, so this copy's`,
      'plans the jump: upgrader fixes released in between do not apply to it. If the plan looks',
      'wrong, upgrade in two steps.'
    )
    return null
  }
  const toolRoot = path.join(REPO_ROOT, WORK_DIR, 'tool', /^\d+\.\d+\.\d+$/.test(to) ? to : 'ref')
  rmSync(toolRoot, { recursive: true, force: true })
  const files = [UPGRADER_FILES.script, ...kit.listFiles(to, UPGRADER_FILES.lib)]
  kit.prefetch(to, files)
  for (const rel of files) {
    const body = kit.show(to, rel)
    const dest = path.join(toolRoot, rel)
    mkdirSync(path.dirname(dest), { recursive: true })
    writeFileSync(dest, isExcluded(rel) ? body : applyNames(body, names))
  }
  const script = path.join(toolRoot, UPGRADER_FILES.script)
  out(
    `  upgrader    ${to}'s, not this copy's (${path.relative(REPO_ROOT, script)}) — it knows every fix up to ${to}`
  )
  const forwarded = argv.filter(
    (a, i) => a !== '--no-fetch' && a !== '--to' && argv[i - 1] !== '--to'
  )
  const r = spawnSync(process.execPath, [script, ...forwarded, '--to', to, '--no-fetch'], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    env: { ...process.env, [UPGRADE_ROOT_ENV]: REPO_ROOT, [UPGRADE_DELEGATED_ENV]: '1' },
  })
  if (r.error) throw r.error
  return r.status ?? 1
}

/**
 * The vendored plugins' files whose real base is not `from` (`matchingRelease`), each as a file
 * entry this run ports from that base to `to`: `{ files, warnings }`. Files `from` explains (the
 * copy's text is the kit's at `from`) are left to the hop's own diff.
 *
 * - present here and at `to`, but not the kit's at `from`: the newest older release whose text it
 *   is becomes `base`, and the file is `modified` from there; none at all is a local edit, left to
 *   the hop and named in a warning;
 * - at `to` but never in this copy's history: an addition the old upgrader skipped → `added`
 *   (a file this copy once tracked and deleted stays deleted);
 * - here, gone at `to`, and a release's own file: a deletion it skipped → `deleted`.
 */
function vendoredDrift({ kit, from, to, fromVersion, names, files, tracked, vendoredPlugins }) {
  const out = { files: [], warnings: [] }
  if (vendoredPlugins.length === 0) return out
  const hop = new Map(files.map(f => [f.path, f]))
  const atTo = kit.listFiles(to)
  const older = kit.releaseTags().filter(t => fromVersion && compareVersions(t, fromVersion) < 0)
  // Each file is compared with every older release: their blobs in one round trip, not one each.
  kit.prefetchTrees(
    older,
    vendoredPlugins.flatMap(p => (p.paths ?? []).map(g => g.replace(/\/?\*.*$/, '')))
  )
  const kitText = (ref, rel, translate) => {
    const r = kit.tryShow(ref, rel)
    if (!r.ok) return null
    return translate ? applyNames(r.out, names) : r.out
  }
  const everTracked = rel => git(['log', '--format=%H', '-1', '--', rel]).trim() !== ''
  for (const p of vendoredPlugins) {
    const owns = rel => matchesAny(rel, p.paths ?? [])
    const target = atTo.filter(owns)
    const local = tracked.filter(owns)
    for (const rel of target) {
      const translate = !isExcluded(rel)
      const entry = { path: rel, surface: p.id, translate }
      if (!local.includes(rel)) {
        // Never in this copy's history: an addition the old upgrader skipped — even when this hop's
        // own diff carries it as `modified` (added in an earlier release, changed again since),
        // which the patch would otherwise call a file the copy deleted.
        if (hop.get(rel)?.change === 'added' || everTracked(rel)) continue
        out.files.push({
          ...entry,
          change: 'added',
          class: 'added',
          base: undefined,
          reason: `vendored plugin ${p.id}: the kit added it in a release an older upgrader skipped`,
        })
        continue
      }
      const mine = readFileSync(path.join(REPO_ROOT, rel), 'utf8')
      // Equal as the copy's Biome leaves it, too: the translation moves line breaks and imports.
      const same = text => text !== null && (mine === text || mine === formatted(rel, text))
      if (same(kitText(to, rel, translate)) || same(kitText(from, rel, translate))) continue
      const base = matchingRelease(
        mine,
        older
          .map(ref => ({ ref, text: kitText(ref, rel, translate) }))
          .filter(c => c.text !== null),
        { normalise: text => formatted(rel, text) }
      )
      if (!base) {
        out.warnings.push(
          `${rel}: vendored plugin ${p.id} — matches no kit release (local edits?); compare it with the kit's at ${to}`
        )
        continue
      }
      out.files.push({
        ...entry,
        change: 'modified',
        class: 'modified',
        base,
        reason: `vendored plugin ${p.id}: still the kit's ${base} (an older upgrader skipped it); ported from there`,
      })
    }
    for (const rel of local) {
      if (target.includes(rel) || hop.has(rel)) continue
      if (!older.some(ref => kit.tryShow(ref, rel).ok)) continue
      out.files.push({
        path: rel,
        surface: p.id,
        translate: false,
        change: 'deleted',
        class: 'deleted',
        reason: `vendored plugin ${p.id}: the kit removed it in a release an older upgrader skipped`,
      })
    }
  }
  return out
}

/**
 * The guidance split for this hop (docs/CONCEPTS.md §13, `lib/guidance-split.mjs`). Reclassifies
 * in place and returns what to write: `writes` (path → whole text: every kit-owned file the target
 * replaces, every app file that receives text), `was` (the copy's own text of each file it
 * rewrites, kept for review), `moved` (one entry per file whose own text moved) and `removed`
 * (pre-split paths whose text now lives elsewhere).
 *
 * Three cases, in this order so the app's file collects them all:
 * - a `CLAUDE.md` the target splits (its target text imports `KIT.md`, the copy's does not): the
 *   app's file becomes the kit's stub plus the copy's own blocks; the kit's go to `KIT.md`;
 * - a kit file the target MOVES into a kit-owned path (`.claude/rules/x.md` → `kit/x.md`): the
 *   copy's own blocks go to the app's namesake, and the old path is removed;
 * - a kit-owned file the target changes (`replaced`): written whole, after its own blocks move.
 * Kit blocks are recognised against every release up to `from`, so text from an older release
 * that a rejected hunk left behind is the kit's too, not the app's.
 */
function guidanceSplit({
  kit,
  from,
  to,
  fromVersion,
  release,
  names,
  files,
  renames,
  localSet,
  guidance,
}) {
  const result = { writes: new Map(), was: new Map(), moved: [], removed: [] }
  if (!guidance) return result
  const translateText = (rel, text) =>
    text === null || text === undefined ? null : isExcluded(rel) ? text : applyNames(text, names)
  const localText = rel => readFileSync(path.join(REPO_ROOT, rel), 'utf8')
  const targetText = rel => {
    const r = kit.tryShow(to, rel)
    return r.ok ? translateText(rel, r.out) : null
  }
  const owner = rel => guidanceOwner(rel, guidance)
  const isClaude = rel => /(^|\/)CLAUDE\.md$/.test(rel)
  const isKitMd = rel => /(^|\/)KIT\.md$/.test(rel)
  const renameTo = new Map(renames.map(r => [r.from, r.to]))
  const renameFrom = new Map(renames.map(r => [r.to, r.from]))

  // 1. Which files, and which kit paths each one's kit text may have come from.
  const jobs = []
  for (const f of files) {
    const local = localSet.has(f.path)
    if (
      f.class === 'skipped-app-owned' &&
      f.change === 'modified' &&
      local &&
      isClaude(f.path) &&
      owner(f.path) === 'app'
    ) {
      const stub = targetText(f.path)
      const mine = localText(f.path)
      if (stub === null || !importsKit(stub) || importsKit(mine)) continue
      const kitPath = f.path.replace(/CLAUDE\.md$/, 'KIT.md')
      f.class = 'guidance-split'
      f.reason = `the kit's text moves to ${kitPath} (replaced whole); this file becomes the app's, keeping its own text`
      jobs.push({ f, mine, appPath: f.path, base: stub, history: [f.path, kitPath], kitPath })
      continue
    }
    if (f.class === 'deleted' && renameTo.has(f.path) && owner(renameTo.get(f.path)) === 'kit') {
      const next = renameTo.get(f.path)
      if (!local) continue
      f.class = 'guidance-split'
      f.reason = `moved to ${next} (replaced whole); this copy's own text goes to ${appFileFor(next)}`
      result.removed.push(f.path)
      jobs.push({
        f,
        mine: localText(f.path),
        appPath: appFileFor(next),
        history: [f.path, next],
        kitPath: next,
      })
      continue
    }
    if (
      f.class === 'replaced' &&
      f.change === 'added' &&
      renameFrom.has(f.path) &&
      !localSet.has(renameFrom.get(f.path)) &&
      !local
    ) {
      // The kit moved a file this copy had deleted: it stays deleted at its new path too.
      f.class = 'skipped-locally-deleted'
      f.reason = `you deleted ${renameFrom.get(f.path)}, which the kit moved here`
    }
  }
  for (const f of files) {
    if (f.class !== 'replaced') continue
    const text = targetText(f.path)
    if (text === null) continue
    result.writes.set(f.path, text)
    if (!localSet.has(f.path)) continue
    const mine = localText(f.path)
    if (mine === text) continue
    result.was.set(f.path, mine)
    const history = [f.path]
    if (renameFrom.has(f.path)) history.push(renameFrom.get(f.path))
    if (isKitMd(f.path)) history.push(f.path.replace(/KIT\.md$/, 'CLAUDE.md'))
    jobs.push({ f, mine, appPath: appFileFor(f.path), history, kitPath: f.path })
  }
  if (jobs.length === 0) return result

  // 2. Every kit version of those paths, up to the release this copy came from, in one read.
  const refs = [
    ...new Set([
      ...kit.releaseTags().filter(t => !fromVersion || compareVersions(t, fromVersion) <= 0),
      from,
    ]),
  ]
  const paths = [...new Set(jobs.flatMap(j => j.history))]
  kit.prefetchPaths(refs, paths)
  const specs = refs.flatMap(ref => paths.map(p => `${ref}:${p}`))
  const texts = kit.showMany(specs)
  const versionsOf = rel =>
    refs.map(ref => translateText(rel, texts.get(`${ref}:${rel}`) ?? null)).filter(t => t !== null)

  // 3. Separate, and append the copy's own blocks to the app's file.
  const appBase = (appPath, kitPath) => {
    if (result.writes.has(appPath)) return result.writes.get(appPath)
    if (localSet.has(appPath)) return localText(appPath)
    const stub = targetText(appPath)
    if (stub !== null) return stub
    if (appPath.startsWith('.claude/rules/')) return frontmatterOf(targetText(kitPath) ?? '')
    const name = appPath.split('/').pop().replace(/\.md$/, '')
    return (
      `# ${name}: this app's own\n\n` +
      `The kit's \`${kitPath}\` is replaced whole by \`kit:upgrade\`; this file is the app's, and no ` +
      'upgrade changes it.\n'
    )
  }
  for (const job of jobs) {
    const corpus = [...job.history.flatMap(versionsOf), targetText(job.kitPath)].filter(
      t => t !== null
    )
    const sep = separate(job.mine, corpus)
    if (job.f.class === 'guidance-split') result.was.set(job.f.path, job.mine)
    if (sep.app.length === 0 && sep.edited.length === 0) {
      if (job.base !== undefined && !result.writes.has(job.appPath))
        result.writes.set(job.appPath, job.base)
      continue
    }
    const base =
      job.base !== undefined && !result.writes.has(job.appPath)
        ? job.base
        : appBase(job.appPath, job.kitPath)
    result.writes.set(job.appPath, appendSeparated(base, sep, { source: job.f.path, release }))
    result.moved.push({
      from: job.f.path,
      to: job.appPath,
      app: sep.app.length,
      edited: sep.edited.length,
    })
  }
  return result
}

/**
 * Every tracked, translated file in which a kit-website link was mistranslated into the app's
 * domain, with its repaired text: `[{ path, text, repaired }]` (`kitSiteRepairs`). The kit's
 * version at `to` says which links the file carries.
 */
function siteRepairs({ kit, to, names, localSet }) {
  const hits = kit.quiet(['grep', '-l', '-I', '-F', 'rocketflare.dev/', to]).out
  const out = []
  for (const line of hits.split('\n')) {
    const rel = line.startsWith(`${to}:`) ? line.slice(to.length + 1) : ''
    if (!rel || !localSet.has(rel) || isExcluded(rel)) continue
    const abs = path.join(REPO_ROOT, rel)
    if (!existsSync(abs)) continue
    const mine = readFileSync(abs, 'utf8')
    const r = kitSiteRepairs(mine, kit.show(to, rel), names)
    if (r.repaired.length > 0) out.push({ path: rel, text: r.text, repaired: r.repaired })
  }
  return out
}

/** A line `git merge-file` writes around a conflict. */
const CONFLICT_MARKER = /^(<{7}|>{7}) /m

/**
 * The kit's change to `f` merged into this copy's file: `git merge-file` with base = the file at
 * `from`, theirs = at `to` (both through the token map when the file's body is translated) and
 * ours = the file here. `{ text, conflicts }`, or null when git cannot merge it at all. Reads and
 * writes nothing in the tree: the three inputs are staged under the run's work directory.
 */
function mergeKitChange(
  f,
  { kit, from, to, names, workRoot, translate, kitOnly = [], ownLook = false }
) {
  const base = kit.tryShow(from, f.path)
  const theirs = kit.tryShow(to, f.path)
  if (!base.ok || !theirs.ok) return null
  const dir = path.join(workRoot, 'merge-input', f.path)
  mkdirSync(dir, { recursive: true })
  // `ours` has the kit-website links an older map rewrote put back first, as the tree itself gets
  // them (`siteRepairs`), so the starting point never carries a link the apply just repaired.
  const ours = readFileSync(path.join(REPO_ROOT, f.path), 'utf8')
  const kitSide = text => {
    let t = translate ? applyNames(text, names) : text
    // The kit's maintainer wiring, gone from both kit sides, so the merge never brings it in: a
    // hook or script naming a kit-only file — the rename removed the same from this copy.
    t = withoutKitOnly(f.path, t, kitOnly)
    // An app with its own look: the kit's look replaced by the app's on both kit sides, so only
    // the changes outside the look merge (`withOwnLook`); added tokens come after.
    if (ownLook) t = withOwnLook(f.path, t, ours)
    // As the copy's Biome would leave it: the translated kit file is the kit's formatting of the
    // app's names, and the copy's file was formatted after the rename — compared as they are,
    // every line Biome joins or import it re-sorts is a conflict nobody made.
    return formatted(f.path, t)
  }
  const inputs = {
    ours: translate ? kitSiteRepairs(ours, theirs.out, names).text : ours,
    base: kitSide(base.out),
    theirs: kitSide(theirs.out),
  }
  for (const [k, v] of Object.entries(inputs)) writeFileSync(path.join(dir, k), v)
  // Untouched since the kit's version: the kit's new version is the answer, whole.
  if (inputs.ours === inputs.base) return { text: inputs.theirs, conflicts: 0 }
  const r = spawnSync(
    'git',
    [
      'merge-file',
      '-p',
      '-L',
      `${f.path} (this app)`,
      '-L',
      `kit ${from}`,
      '-L',
      `kit ${to}`,
      path.join(dir, 'ours'),
      path.join(dir, 'base'),
      path.join(dir, 'theirs'),
    ],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
  )
  // The exit status is the number of conflicts (capped at 127); a negative one is an error.
  if (r.error || r.status === null || r.status < 0 || r.status > 127) return null
  return { text: r.stdout, conflicts: r.status }
}

/** The token map applied to a whole file — only for files whose body is translated. */
function applyNames(text, names) {
  return applyReplacements(text, names).text
}

/**
 * A kit version of `.claude/settings.json` or a `package.json` without the kit's maintainer wiring
 * (`stripKitOnlyHooks`, `stripKitOnlyWiring` — what the rename removed from this copy). Any other
 * file, or one that does not parse, as it is.
 */
function withoutKitOnly(relPath, text, kitOnly) {
  try {
    if (relPath === '.claude/settings.json') return stripKitOnlyHooks(text, kitOnly).text
    if (relPath === 'package.json' || /^(apps|packages)\/[^/]+\/package\.json$/.test(relPath)) {
      return stripKitOnlyWiring(text, kitOnly).text
    }
  } catch {
    // Not JSON (a conflict-marked file, a hand edit): left for the merge to report.
  }
  return text
}

/**
 * In an app with its own look, the theme tokens the target release added that the app does not
 * declare, derived from the app's palette (`keepOwnLookTokens`), written into the MERGED copies of
 * `theme-tokens.css` and `index.css` (the app's own file when it had no merge). Null when the app
 * has the kit's look or the release added no token. Writes only under the run's work directory.
 */
function addOwnLookTokens({ kit, to, names, files, workRoot, workDir, write }) {
  const look = files.filter(f => f.look)
  if (look.length === 0) return null
  const TOKENS = LOOK_FILES[0]
  const INDEX = LOOK_FILES[1]
  const current = rel => {
    const merged = path.join(workRoot, 'merged', rel)
    if (existsSync(merged)) return readFileSync(merged, 'utf8')
    const own = path.join(REPO_ROOT, rel)
    return existsSync(own) ? readFileSync(own, 'utf8') : null
  }
  const kitAt = rel => {
    const r = kit.tryShow(to, rel)
    return r.ok ? applyNames(r.out, names) : null
  }
  const files0 = { tokensCss: current(TOKENS), themeCss: current(INDEX) }
  const r = keepOwnLookTokens(files0, { tokensCss: kitAt(TOKENS), themeCss: kitAt(INDEX) })
  if (r.added.length === 0 && r.failing.length === 0) return null
  for (const [rel, key] of [
    [TOKENS, 'tokensCss'],
    [INDEX, 'themeCss'],
  ]) {
    if (r[key] === files0[key] || typeof r[key] !== 'string') continue
    write(path.join('merged', rel), r[key])
    const f = files.find(x => x.path === rel)
    if (f && !f.merge) f.merge = { path: `${workDir}/merged/${rel}`, conflicts: 0 }
  }
  return {
    added: r.added.map(a => `${a.file} ${a.kind === 'theme' ? '@theme' : a.kind} ${a.prop}`),
    failing: r.failing,
  }
}

// ---------------------------------------------------------------- manual decisions

/**
 * The trees a decision never reads: each plugin owned by a repository of its own answers in its
 * own releases (`pnpm plugin upgrade`), so only app-owned code is asked about.
 */
function ownRepoPlugins(manifest) {
  return pluginSurfaces(manifest)
    .filter(p => !isVendored(p.source, manifest.kit.repo))
    .map(p => ({ id: p.id, repo: p.source?.repo ?? null, dir: `apps/web/src/plugins/${p.id}` }))
}

/**
 * One read of every tool under `apps/web/src`, split in two: `tools`, the app-owned ones to ask
 * about (plus each plugin named in `include`), and `plugins`, each plugin with a repository of
 * its own that still has tools without an answer. Those are never asked by default (their release
 * answers them), but they are never hidden either: the gate fails on them just the same.
 */
function egressGaps(manifest, include = []) {
  const own = ownRepoPlugins(manifest)
  const unknown = include.filter(id => !own.some(p => p.id === id))
  if (unknown.length > 0) {
    throw new Error(
      `--plugin ${unknown.join(', ')}: not an installed plugin with a repository of its own (${own.map(p => p.id).join(', ') || 'none'})`
    )
  }
  const all = unansweredAppTools(REPO_ROOT)
  const under = (t, dir) => t.file === dir || t.file.startsWith(`${dir}/`)
  const reported = own.filter(p => !include.includes(p.id))
  const tools = all.filter(t => !reported.some(p => under(t, p.dir)))
  const plugins = reported
    .map(p => ({ id: p.id, repo: p.repo, tools: all.filter(t => under(t, p.dir)) }))
    .filter(p => p.tools.length > 0)
  return { tools, plugins }
}

/**
 * The manual decisions the applicable notes name (`app_steps: [decision:<id>]`), each with what it
 * needs answering in this tree now. One that has nothing left to answer is left out; one whose
 * read failed carries the error, so the report says so rather than staying quiet.
 */
function dueDecisions(notes, manifest, { pendingFiles = null } = {}) {
  const out = []
  for (const step of appStepsOf(notes)) {
    if (step !== `decision:${EGRESS_DECISION_ID}`) continue
    try {
      const gaps = egressGaps(manifest)
      // A plan reads the tree BEFORE the patch: a tool in a file the patch changes may be one the
      // kit answers itself (its own tools gained `egress` in 0.47), so it is counted, not asked
      // about. The read after --apply is the one to answer.
      const pending = pendingFiles ? gaps.tools.filter(t => pendingFiles.has(t.file)) : []
      const tools = gaps.tools.filter(t => !pending.includes(t))
      if (tools.length + pending.length + gaps.plugins.length > 0) {
        out.push({ id: EGRESS_DECISION_ID, tools, pending: pending.length, plugins: gaps.plugins })
      }
    } catch (err) {
      out.push({ id: EGRESS_DECISION_ID, tools: [], error: err?.message ?? String(err) })
    }
  }
  return out
}

/** One line from the terminal, or null at end of input. */
async function ask(rl, prompt) {
  try {
    return (await rl.question(prompt)).trim().toLowerCase()
  } catch {
    return null
  }
}

/** `y`/`yes` → true, `n`/`no` → false, empty → `fallback`, anything else → undefined. */
const yesNo = (answer, fallback) =>
  answer === ''
    ? fallback
    : /^y(es)?$/.test(answer)
      ? true
      : /^no?$/.test(answer)
        ? false
        : undefined

/**
 * `--decide <id>`: walk one manual decision over this tree. On a terminal: one question per tool,
 * the proposal as the default where there is one, then ONE confirmation writes every answer.
 * Without one (an agent's run): the proposals go to `EGRESS_DECISION_FILE` for the person to
 * confirm, and `--decide <id> --apply` writes the answers recorded there. Either way, Biome
 * formats what was written and the gate is next.
 */
function decide(manifest, args) {
  if (args.decide !== EGRESS_DECISION_ID) {
    warn(`error: no manual decision '${args.decide}' (known: ${EGRESS_DECISION_ID})`)
    return 2
  }
  const file = path.join(REPO_ROOT, EGRESS_DECISION_FILE)
  // `--apply` asks about the plugins the recorded proposals were written for, named again or not.
  const include = new Set(args.plugins)
  if (args.apply && existsSync(file)) {
    for (const id of JSON.parse(readFileSync(file, 'utf8')).plugins ?? []) include.add(id)
  }
  let tools
  let plugins
  try {
    ;({ tools, plugins } = egressGaps(manifest, [...include]))
  } catch (err) {
    warn(`error: ${err?.message ?? String(err)}`)
    return 1
  }
  if (tools.length === 0) {
    if (plugins.length === 0) {
      out(`✔ ${EGRESS_DECISION_ID}: every app-owned tool answers \`egress\` — nothing to decide.`)
      return 0
    }
    out(
      `✔ ${EGRESS_DECISION_ID}: every app-owned tool answers \`egress\`, but not every plugin's:`,
      ...pluginEgressLines(plugins)
    )
    return 0
  }
  if (plugins.length > 0) warn(...pluginEgressLines(plugins))
  const key = t => `${t.file}\u0000${t.tool}`
  const finish = answers => {
    const changed = writeEgressAnswers(REPO_ROOT, answers)
    const formatted = formatWritten(REPO_ROOT, changed, { warn })
    out(
      ...answers.map(a => `✔ ${a.file}:${a.line} ${a.tool} → egress: ${a.answer}`),
      ...(formatted ? [`  ${formatted}`] : []),
      '',
      'Next: pnpm gate — it fails any tool still without an answer.'
    )
    rmSync(file, { force: true })
    return 0
  }

  if (args.apply) {
    if (!existsSync(file)) {
      warn(
        `error: no ${EGRESS_DECISION_FILE} — run \`pnpm kit:upgrade --decide ${EGRESS_DECISION_ID}\``,
        'first, and confirm its answers with the person.'
      )
      return 1
    }
    const recorded = new Map(
      (JSON.parse(readFileSync(file, 'utf8')).tools ?? []).map(t => [key(t), t])
    )
    const missing = tools.filter(t => !recorded.has(key(t)))
    const unanswered = tools.filter(t => typeof recorded.get(key(t))?.answer !== 'boolean')
    if (missing.length > 0 || unanswered.length > 0) {
      warn(
        `error: ${EGRESS_DECISION_FILE} does not answer every tool — set \`answer\` to true or`,
        'false for each (never default it to false), then run this again:',
        ...[...new Set([...missing, ...unanswered])].map(t => `  ${t.tool} — ${t.file}:${t.line}`)
      )
      return 1
    }
    return finish(tools.map(t => ({ ...t, answer: recorded.get(key(t)).answer })))
  }

  if (!(process.stdin.isTTY && process.stdout.isTTY) || args.json) {
    mkdirSync(path.dirname(file), { recursive: true })
    const record = {
      decision: EGRESS_DECISION_ID,
      question: EGRESS_DECISION_QUESTION,
      ...(include.size > 0 ? { plugins: [...include] } : {}),
      tools: tools.map(t => ({ ...t, answer: t.proposal ?? null })),
    }
    writeFileSync(
      file,
      `${JSON.stringify(record, null, 2)}
`
    )
    if (args.json) out(JSON.stringify(record, null, 2))
    else {
      out(
        ...egressDecisionLines(tools).slice(1, -4),
        '',
        `Wrote the proposals to ${EGRESS_DECISION_FILE} (\`answer\` = the proposal, null = none).`,
        'Ask the person the question for each tool, set every `answer` to what they say, and once',
        'they confirm the whole list, write them all:',
        `  pnpm kit:upgrade --decide ${EGRESS_DECISION_ID} --apply`
      )
    }
    return 0
  }

  return (async () => {
    const { createInterface } = await import('node:readline/promises')
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    try {
      out(
        `${tools.length} app-owned tool(s) need an \`egress\` answer. For each one:`,
        `  ${EGRESS_DECISION_QUESTION}`,
        ''
      )
      const answers = []
      for (const [i, t] of tools.entries()) {
        out(`${i + 1}/${tools.length} ${describeProposal(t).join('\n')}`)
        const hint = t.proposal === true ? '[Y/n]' : t.proposal === false ? '[y/N]' : '[y/n]'
        let answer
        while (answer === undefined) {
          const line = await ask(rl, `  ${EGRESS_DECISION_QUESTION} ${hint} `)
          if (line === null) {
            warn('error: no answer — nothing written.')
            return 1
          }
          answer = yesNo(line, t.proposal ?? undefined)
        }
        answers.push({ ...t, answer })
        out('')
      }
      out('Your answers:', ...answers.map(a => `  ${a.tool} (${a.file}) → egress: ${a.answer}`), '')
      const ok = yesNo(
        (await ask(rl, `Write these ${answers.length} answer(s)? [y/N] `)) ?? '',
        false
      )
      if (!ok) {
        out('Nothing written.')
        return 1
      }
      return finish(answers)
    } finally {
      rl.close()
    }
  })()
}

function report(plan, notes, applicable, { dryRun, applied, applyDeletes, removed }) {
  const lines = []
  const bucket = cls => plan.files.filter(f => f.class === cls)
  const skippedSurface = bucket('skipped-surface-absent').length
  const skippedLocal = bucket('skipped-locally-deleted').length
  if (skippedSurface > 0) {
    lines.push(
      `Skipped ${skippedSurface} file(s) belonging to surfaces this app does not have ` +
        // An example arriving in this release is not "absent" yet, but its files are skipped too.
        `(${[...plan.surfaces.absent, ...(plan.surfaces.available ?? []).map(a => a.id)].join(', ')}). ` +
        'That is by design, not an error.'
    )
  }
  if (skippedLocal > 0) lines.push(`Skipped ${skippedLocal} file(s) you had already deleted.`)
  for (const a of plan.surfaces.available ?? []) {
    lines.push(
      `Available, not applied: the example ${a.id} — ${a.label}. Examples reach fresh copies ` +
        'only; read it in the kit if you want the pattern.'
    )
  }
  const appOwned = bucket('skipped-app-owned').length
  if (appOwned > 0) {
    lines.push(`Skipped ${appOwned} change(s) to the app's own domain lists (app-owned).`)
  }
  for (const p of plan.appLists ?? []) {
    lines.push(
      `${applied ? 'Created' : 'Will create'} ${p}, empty — the app's list of its own domains.`
    )
  }
  // D31: a plugin ships its own release chain, so a KIT diff never touches its files. Reported
  // rather than silently dropped, because "the kit changed nothing here" and "the kit is not
  // allowed to change anything here" are different answers.
  const pluginOwned = bucket('skipped-plugin-owned')
  if (pluginOwned.length > 0) {
    const ids = [...new Set(pluginOwned.map(f => f.surface).filter(Boolean))]
    lines.push(
      `Skipped ${pluginOwned.length} file(s) owned by installed plugin(s) (${ids.join(', ')}). ` +
        `Upgrade those with \`pnpm plugin upgrade <id>\`, after this.`
    )
  }
  const drifted = plan.files.filter(f => f.base || /older upgrader/.test(f.reason ?? ''))
  if (drifted.length > 0) {
    lines.push(
      '',
      'vendored-drift — vendored plugin files an older upgrader skipped, brought to the target',
      '(a changed file is ported from the kit release it still is):'
    )
    for (const f of drifted)
      lines.push(`  ${f.path} — ${f.class}${f.base ? ` from ${f.base}` : ''}`)
  }
  // After an apply the `repaired` lines above have said it.
  if (plan.repairs?.length > 0 && !applied) {
    lines.push(
      '',
      `kit-website links an older name map rewrote into ${plan.names.domain} — put back with --apply:`
    )
    for (const r of plan.repairs) {
      lines.push(`  ${r.path} — ${r.repaired.map(x => `${x.from} → ${x.to}`).join(', ')}`)
    }
  }
  const registryTouches = plan.files.filter(f => f.touchesPluginRegistry?.length > 0)
  if (registryTouches.length > 0) {
    lines.push(
      '',
      'touches-plugin-registry — the kit changed a file an installed plugin also writes a line',
      'into. Apply the kit change, then check the plugin line survived it:'
    )
    for (const f of registryTouches) {
      lines.push(`  ${f.path} — ${f.touchesPluginRegistry.join(', ')}`)
    }
  }
  const localEdits = plan.files.filter(f => f.localEdit)
  if (localEdits.length > 0) {
    lines.push(
      '',
      'local-edit — the kit changed a file this copy recorded a reason for (`localEdits`). Decide',
      'each hunk with the reason in view; drop a `fix` entry once this release carries the fix:'
    )
    for (const f of localEdits)
      lines.push(`  ${f.path} — ${f.localEdit.kind}: ${f.localEdit.reason}`)
  }
  const manual = [
    ...bucket('manual'),
    ...bucket('manual-toml'),
    ...bucket('manual-env'),
    ...bucket('added-collides'),
    ...bucket('binary'),
  ]
  if (manual.length > 0) {
    lines.push('', 'Decide these yourself (the kit version is under reference/):')
    for (const f of manual) {
      lines.push(`  ${f.path} — ${f.reason}`)
      if (f.merge) {
        lines.push(
          `    a 3-way merge to start from: ${f.merge.path} ` +
            (f.merge.conflicts === 0 ? '(merged cleanly)' : `(${f.merge.conflicts} conflict(s))`)
        )
      }
    }
  }
  const migrations = bucket('migration-derived')
  if (migrations.length > 0) {
    lines.push(
      '',
      `The kit added ${migrations.length} migration file(s). Do NOT copy them: their snapshot carries the`,
      "kit's whole schema, so your next `pnpm db:generate` would emit DROP TABLE for your own tables.",
      'The schema change itself is in this patch — run `pnpm db:generate` to get your own migration,',
      'then compare it with reference/apps/web/migrations/ and hand-port anything drizzle cannot',
      'derive from schema (data backfills, CREATE EXTENSION, triggers).'
    )
  }
  // Worded from the flags this run was given: telling someone who passed --apply-deletes to pass
  // --apply-deletes is how a deleted test stayed behind unnoticed.
  // The list is built first and the heading only follows a non-empty one: a heading counted from
  // one list and filled from another printed "deleted 1 file(s) still listed here:" over nothing.
  // Every path is named — the reader acts on each one — with no silent cap.
  const deletes = [...new Set(bucket('deleted').map(f => f.path))].filter(Boolean)
  if (deletes.length > 0) {
    const left = deletes.filter(p => !removed.includes(p) && existsSync(path.join(REPO_ROOT, p)))
    if (removed.length > 0) {
      lines.push(
        '',
        `The kit deleted ${deletes.length} file(s); removed and staged ${removed.length}:`,
        ...removed.map(p => `  ${p}`)
      )
    }
    if (left.length > 0) {
      const why = !applied
        ? 'left in place — re-run with --apply --apply-deletes to remove them'
        : applyDeletes
          ? 'left in place — `git rm` refused (see the warnings above)'
          : 'left in place — `git rm <path>` each one you have not built on'
      lines.push(
        '',
        `The kit deleted ${left.length} file(s) still in this tree; ${why}:`,
        ...left.map(p => `  ${p}`)
      )
    }
  }
  if (plan.look?.added?.length > 0) {
    lines.push(
      '',
      `own-look — the release added ${plan.look.added.length} theme token(s) this app does not declare;`,
      "derived from the app's palette into the merged copies (the rest of the look stays yours):",
      ...plan.look.added.map(a => `  ${a}`)
    )
  }
  if (plan.look?.failing?.length > 0) {
    lines.push(
      '',
      "own-look — the release's new tokens were NOT added: no value derived from this app's palette",
      'passes contrast against its own tokens. Fix those, then `pnpm design:docs --add-missing-tokens`:',
      ...plan.look.failing.map(a => `  ${a}`)
    )
  }
  if (plan.renames.length > 0) {
    lines.push('', 'Moved in the kit — carry your local edits across:')
    for (const r of plan.renames) lines.push(`  ${r.from} → ${r.to} (${r.similarity}% similar)`)
  }
  for (const d of plan.decisions ?? []) {
    if (d.id === EGRESS_DECISION_ID) {
      if (d.error) {
        lines.push(
          '',
          `Manual decision — ${d.id}: the app's tools could not be read (${d.error}).`,
          `Run \`pnpm kit:upgrade --decide ${d.id}\` once that is fixed.`
        )
      } else lines.push(...egressDecisionLines(d.tools, { pending: d.pending, plugins: d.plugins }))
    }
  }
  lines.push(
    ...noteReportLines(notes, applicable, { workDir: plan.workDir, dryRun, toRef: plan.to.ref })
  )
  for (const w of plan.warnings) lines.push(`  warning: ${w}`)
  return lines
}

function renderPlan(plan, notes) {
  const lines = [
    `# Upgrade ${plan.from.version ?? plan.from.ref} → ${plan.to.version ?? plan.to.ref}`,
    '',
    `App: ${plan.names.display} (${plan.names.slug})`,
    `Surfaces present: ${plan.surfaces.present.join(', ') || 'none'}`,
    `Surfaces absent: ${plan.surfaces.absent.join(', ') || 'none'}`,
    `Examples available, not applied: ${(plan.surfaces.available ?? []).map(a => a.id).join(', ') || 'none'}`,
    `App lists created empty: ${(plan.appLists ?? []).join(', ') || 'none'}`,
    '',
    '## Files',
    '',
    '| path | class | why |',
    '|---|---|---|',
    ...plan.files.map(f => `| ${f.path} | ${f.class} | ${f.reason} |`),
    '',
    '## Release notes',
    '',
  ]
  for (const n of notes) {
    lines.push(
      `### ${n.version}`,
      '',
      `Also at \`${notePath(plan.workDir, n.file)}\`.`,
      '',
      n.text,
      ''
    )
  }
  return `${lines.join('\n')}\n`
}

const fail = err => {
  warn(`error: ${err instanceof Error ? err.message : String(err)}`)
  process.exitCode = err?.exitCode ?? 1
}
try {
  // `--decide` on a terminal asks questions, so it answers later; everything else answers now.
  const code = main(process.argv.slice(2))
  if (code instanceof Promise) code.then(c => (process.exitCode = c), fail)
  else process.exitCode = code
} catch (err) {
  fail(err)
}
