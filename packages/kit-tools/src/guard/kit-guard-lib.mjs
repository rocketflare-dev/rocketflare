/**
 * The pure half of the Claude Code guard (`packages/kit-tools/bin/guard.mjs`): every decision the
 * hook makes, as functions of the hook payload, the manifest, the session state and the lint
 * findings. The hook does the I/O (stdin, git, the state file) and nothing else, so everything
 * here is unit-tested in `packages/kit-tools/tests/config/kit-guard-lib.test.ts`.
 *
 * Two jobs, one entry:
 *
 * - **The UI lint** (`../design/ui-lint.mjs`): findings reported after an edit to a UI file, and
 *   bans still present holding the Stop once in the kit repository (a warning at Stop in an app).
 *   On wherever the guard is enabled, the kit included.
 * - **The core guard** (`./internal/kit-guard-rules.mjs`): a generated file is refused with the
 *   command that regenerates it. The first edit in a session to a file of a kit package (or an
 *   installed plugin's package) goes through with a note, never a refusal: editing a package is
 *   allowed and supported, though not preferred (prefer the public API or the scaffold; run the
 *   package's tests with `pnpm test --kit <id>`, judge each failure, pin the edit in the app's own
 *   tests; an upgrade merges the edit). The first edit to a steered scaffold file is paused once,
 *   with the seam that usually fits, and the retry goes through.
 *   At Stop, package files changed by other means (Bash) are a notice, never a hold. On in a copy
 *   (`app != null`) or with `ROCKETFLARE_GUARD=1`.
 *
 * `guard.enabled: false` in `.rocketflare.json`, or `ROCKETFLARE_GUARD=0`, turns both off.
 */

import { formatFinding } from '../design/ui-lint.mjs'
import { checkSeverity, isKitRepository } from '../repository/kit-repository.mjs'
import { matchesAny } from '../upgrade/internal/upgrade-lib.mjs'
import { packageKindOf, sealedPackageOf } from '../upgrade/release-manifest.mjs'
import { GUARD_RULES, SEAM_ADVICE, TIER_ORDER } from './internal/kit-guard-rules.mjs'

const STATE_VERSION = 1

/** Where the seams are described, named in every package note. */
const SEAMS = 'docs/CONCEPTS.md §13'

/** `pnpm test`'s flag that adds a kit package's own tests to a run (`../gate/test-tiers.mjs`). */
const TESTS_FLAG = '--kit'

// ------------------------------------------------------------------ activation

/** `{ lint, core }` — which halves run. `env` is `process.env`-shaped. */
export function guardSettings(manifest, env = {}) {
  if (env.ROCKETFLARE_GUARD === '0' || manifest?.guard?.enabled === false) {
    return { lint: false, core: false }
  }
  const copy = manifest != null && !isKitRepository(manifest)
  return { lint: true, core: copy || env.ROCKETFLARE_GUARD === '1' }
}

// ------------------------------------------------------------------ paths

/** A repository-relative POSIX path for a tool's `file_path`, or null when it is outside. */
export function toRepoPath(roots, filePath) {
  if (typeof filePath !== 'string' || filePath === '') return null
  const norm = p => p.replaceAll('\\', '/').replace(/\/+$/, '')
  const file = norm(filePath)
  if (!file.startsWith('/') && !/^[A-Za-z]:\//.test(file)) {
    return file.startsWith('../') ? null : file.replace(/^\.\//, '')
  }
  for (const root of (Array.isArray(roots) ? roots : [roots]).filter(Boolean).map(norm)) {
    if (file.startsWith(`${root}/`)) return file.slice(root.length + 1)
  }
  return null
}

/**
 * `{ tier, rule }` for a path. Generated first, then package, then open (which includes every path
 * of an `example` surface in the manifest), then steer; anything else is the app's own and open.
 */
export function classifyGuardPath(rel, manifest = null, rules = GUARD_RULES) {
  for (const tier of TIER_ORDER) {
    for (const rule of rules.filter(r => r.tier === tier)) {
      if (matchesAny(rel, rule.paths)) return { tier, rule }
    }
    if (tier === 'package') {
      const example = (manifest?.surfaces ?? []).find(
        s => s.kind === 'example' && matchesAny(rel, s.paths ?? [])
      )
      if (example) return { tier: 'open', rule: null }
    }
  }
  return { tier: 'open', rule: null }
}

// ------------------------------------------------------------------ package files

/** `{ id, file }` for a path inside a kit or plugin package folder (`packages/<id>/<file>`), else null. */
export function sealedPieceOf(rel) {
  return typeof rel === 'string' ? sealedPackageOf(rel) : null
}

/**
 * Whether the guard leaves package `id` alone: a plugin package the app wrote itself
 * (`appOwned(id)`: no release manifest and no lock row, so no release ships it).
 */
function openPackage(id, appOwned) {
  return packageKindOf(id) === 'plugin' && appOwned(id) === true
}

const NO_APP_PLUGINS = () => false

/** The seam advice for a path inside a package: the first `SEAM_ADVICE` entry it matches. */
export function seamAdviceFor(rel, advice = SEAM_ADVICE) {
  return advice.find(a => matchesAny(rel, a.paths)) ?? null
}

// ------------------------------------------------------------------ the words

/** The sentence that ends every pause: the retry goes through. */
export const RETRY_LINE =
  'If the edit should still stand after this, make it again; it will go through.'

/**
 * The command that runs package `id`'s own tests over this app: the gate never does (in an app it
 * collects no kit package's tests, an edited one included; `../gate/test-tiers.mjs`).
 */
export const packageTestCommand = id => `pnpm test ${TESTS_FLAG} ${id}`

/**
 * The PreToolUse note for a file of a kit package (or an installed plugin's), said once per path
 * per session. Never a refusal: editing a package is allowed and supported, though not preferred.
 * It reaches the model beside the edit: prefer the public API or the scaffold; run the package's
 * tests, judge each failure, pin the edit in the app's own tests; the edit is merged on upgrade.
 */
export function packageNote(rel, { repo = null } = {}) {
  const piece = sealedPieceOf(rel)
  const id = piece?.id ?? 'this'
  const advice = seamAdviceFor(rel)
  const kind = packageKindOf(id) === 'plugin' ? 'plugin package' : 'kit package'
  const upstream = repo ? ` (${repo.replace(/\.git$/, '')}/issues)` : ''
  return [
    `Note: ${rel} is in the ${id} ${kind}. Editing it is allowed and supported, though not preferred,`,
    "and needs no record: `pnpm kit:upgrade` merges the kit's later changes into your version, and",
    'keeps yours (listed as held) where the two conflict.',
    `  1. Prefer the public API or the scaffold (${SEAMS}).${advice ? ` ${advice.instead}` : ''}`,
    `  2. If you keep the edit, run the package's own tests over this app: \`${packageTestCommand(id)}\`. The gate does not run them. Judge each failure: the change you meant (the kit's test pinned the old behaviour), or a bug in the edit.`,
    "  3. Pin the edit in the app's own tests (`apps/web/tests/`), so the app's gate proves what it changed.",
    `A bug in the kit itself is worth reporting upstream${upstream}.`,
  ].join('\n')
}

/**
 * The PreToolUse pause for a steer path, said once per path per session. It is a deny on
 * purpose: an allowed edit's `additionalContext` reaches the model only with the tool result,
 * after the edit has landed, so a note "before" an edit has to stop that first attempt.
 */
export function steerGuidance(rule, rel, { repo = null } = {}) {
  const upstream = repo ? ` (${repo.replace(/\.git$/, '')}/issues)` : ''
  return [
    `${rel} is scaffold the kit ships: ${rule.why} It is your app's file, so editing it is fine and`,
    'needs no record. It is also the file a later kit release is most likely to change: an upgrade',
    "then keeps your version and reports the kit's change beside it. Before you make this edit:",
    `  1. The seam that usually fits: ${rule.instead}`,
    '  2. If none does, a NEW file beside it (wired in with one line) keeps this file close to the kit.',
    `A bug in the kit itself is worth reporting upstream${upstream}.`,
    RETRY_LINE,
  ].join('\n')
}

/** The PreToolUse refusal for a generated file. */
export function generatedReason(rule, rel) {
  return (
    `${rel} is generated: ${rule.why} A hand edit is undone by the next run, so change its source ` +
    `and run \`${rule.regenerate}\` instead.`
  )
}

/** The SessionStart context: what the guard does, in about ten lines. */
export function sessionStartText({ core }) {
  const lines = [
    'This repository has a guard (packages/kit-tools/bin/guard.mjs, Claude Code hooks).',
    'UI: edits under apps/web/src/ui/** and plugins/*/ui/** are checked against .claude/rules/kit/ui.md',
    '"Visual quality" (`pnpm design:lint`); read docs/design/DESIGN.md first if it exists.',
  ]
  if (core) {
    lines.push(
      'The kit packages (packages/kit-*) and installed plugin packages (packages/plugin-*) are the kit',
      "release's code. Extend them through their seams first (unit slots, `@rocketflare/kit-sdk`, public",
      'subpaths, config, theme tokens; docs/CONCEPTS.md §13). An edit to a package file is allowed and',
      'supported, though not preferred: the first one to a path in a session goes through with a note.',
      "`pnpm kit:upgrade` merges the kit's later changes into an edited file and holds one that conflicts;",
      "`pnpm kit:verify` lists the edited and held files. The gate never runs a kit package's own tests:",
      "`pnpm test --kit <package>` does; judge each failure and pin the edit in the app's own tests.",
      "Kit scaffold (the Worker entry, the API shell, the kit routes) is the app's too: the first edit",
      'to one is paused once with the seam that usually fits, and the retry goes through.',
      'Generated files are refused: the guard names the command that regenerates each one.'
    )
  }
  return lines.join('\n')
}

/** The PostToolUse context for one UI file's findings (empty findings → null). */
export function postToolText(rel, findings) {
  if (!findings || findings.length === 0) return null
  const bans = findings.filter(f => f.severity === 'ban')
  const reflexes = findings.filter(f => f.severity === 'reflex')
  const lines = [`UI review of ${rel} (.claude/rules/kit/ui.md "Visual quality"):`]
  for (const f of bans) lines.push(`  ${formatFinding(f)}`)
  for (const f of reflexes) lines.push(`  note: ${formatFinding(f)}`)
  if (bans.length > 0) {
    lines.push(
      'Bans are worth fixing now; an exception that is earned takes `// ui-allow <rule>: <reason>`.'
    )
  }
  if (reflexes.length > 0) lines.push('Notes are questions: keep one if the brief earns it.')
  return lines.join('\n')
}

// ------------------------------------------------------------------ session state

/** A fresh, or a sanitised, session state. */
export function normaliseState(raw) {
  const s = raw && typeof raw === 'object' && raw.v === STATE_VERSION ? raw : {}
  const list = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string') : [])
  return {
    v: STATE_VERSION,
    steered: list(s.steered),
    post: s.post && typeof s.post === 'object' ? { ...s.post } : {},
    stopBlocked: list(s.stopBlocked),
    reflexAsked: list(s.reflexAsked),
  }
}

/** A session id safe as a file name. */
export const stateName = sessionId =>
  `${
    String(sessionId ?? 'unknown')
      .replace(/[^A-Za-z0-9_-]/g, '_')
      .slice(0, 120) || 'unknown'
  }.json`

/** A stable fingerprint of a list of strings. */
export const fingerprint = items => [...new Set(items)].sort().join('\n')

const findingKey = f => `${f.file}:${f.rule}:${f.message}`

// ------------------------------------------------------------------ git

/**
 * `git status --porcelain=v1` lines → `[{ status, path }]`. A rename reports its new path; a
 * quoted path (spaces, unicode) is unquoted.
 */
export function parsePorcelain(text) {
  const out = []
  for (const line of String(text ?? '').split('\n')) {
    if (line.length < 4) continue
    const status = line.slice(0, 2)
    let file = line.slice(3)
    if (file.includes(' -> ')) file = file.split(' -> ').pop()
    if (file.startsWith('"') && file.endsWith('"')) {
      try {
        file = JSON.parse(file)
      } catch {}
    }
    out.push({ status, path: file })
  }
  return out
}

// ------------------------------------------------------------------ the hook's decisions

/**
 * PreToolUse for one edited path: `{ kind: 'deny', reason } | { kind: 'note', context } | null`,
 * and the next state. `exists` is whether the file is already on disk: a NEW file under a steered
 * directory is the app's own, and is left alone. A generated path is always denied. A package
 * path (new or not) is never refused: its first edit in a session carries the note
 * (`packageNote`) as context, said once. A steer path is paused once: the first edit is denied
 * with the seam guidance, and the path is recorded as steered in the returned state, so the retry
 * goes through (the hook must save that state before it answers). A plugin package the app wrote
 * itself (`appOwned`, asked only for such a path) gets no note.
 */
export function preToolDecision({
  rel,
  manifest,
  state,
  settings,
  exists,
  appOwned = NO_APP_PLUGINS,
}) {
  const next = normaliseState(state)
  if (!settings.core || !rel) return { decision: null, state: next }
  const { tier, rule } = classifyGuardPath(rel, manifest)
  if (tier === 'generated')
    return { decision: { kind: 'deny', reason: generatedReason(rule, rel) }, state: next }
  const repo = manifest?.kit?.repo ?? null
  if (tier === 'package') {
    const piece = sealedPieceOf(rel)
    if (piece && openPackage(piece.id, appOwned)) return { decision: null, state: next }
    if (next.steered.includes(rel)) return { decision: null, state: next }
    next.steered.push(rel)
    return {
      decision: { kind: 'note', context: packageNote(rel, { repo }), steer: true },
      state: next,
    }
  }
  if (tier !== 'steer' || !exists) return { decision: null, state: next }
  if (next.steered.includes(rel)) return { decision: null, state: next }
  next.steered.push(rel)
  const reason = steerGuidance(rule, rel, { repo })
  return { decision: { kind: 'deny', reason, steer: true }, state: next }
}

/**
 * PostToolUse for one UI file: the context to report, or null when there is nothing new since
 * the last report for that file in this session.
 */
export function postToolDecision({ rel, findings, state, settings }) {
  const next = normaliseState(state)
  if (!settings.lint || !rel) return { context: null, state: next }
  const fp = fingerprint(findings.map(findingKey))
  if ((next.post[rel] ?? '') === fp) return { context: null, state: next }
  next.post[rel] = fp
  return { context: postToolText(rel, findings), state: next }
}

/**
 * The core half of the Stop check: `{ notice, noticeKeys }`, never a hold. Kit package files
 * changed in this tree (modified, added, deleted): a notice naming them, that an upgrade merges
 * them, and the command that runs their packages' tests. `notice` is null when there are none.
 */
export function coreStopProblems(changes, manifest, appOwned = NO_APP_PLUGINS) {
  const edited = []
  for (const { status, path } of changes) {
    if (status === '!!') continue
    const piece = sealedPieceOf(path)
    if (!piece || openPackage(piece.id, appOwned)) continue
    if (classifyGuardPath(path, manifest).tier !== 'package') continue
    edited.push(path)
  }
  let notice = null
  if (edited.length > 0) {
    const ids = [...new Set(edited.map(p => sealedPieceOf(p)?.id))]
    notice = [
      'Kit package files changed in this tree:',
      ...edited.map(p => `  ${p}`),
      "They are the app's edits: `pnpm kit:upgrade` merges the kit's later changes into each, and",
      `\`pnpm kit:verify\` lists them. The gate does not run their packages' own tests: \`${packageTestCommand(ids.join(','))}\` does (a Markdown-only edit aside); judge each failure and pin the edit in the app's own tests.`,
    ].join('\n')
  }
  return { notice, noticeKeys: edited.map(p => `package:${p}`) }
}

/**
 * Stop: `{ block: reason | null, notice: text | null }` and the next state.
 *
 * - UI bans in changed files hold the Stop once (for a given set of bans) in the kit repository;
 *   in an app they are a warning, said once, and never hold it (`checkSeverity('kit-choice')`).
 * - Kit package files changed in this tree (through Bash, which the PreToolUse note never sees)
 *   never hold it: they are said once (for a given set), beside a block or as a notice.
 * - Reflexes never hold it: they are asked once — inside a block that happens anyway, or as a
 *   notice in the transcript.
 */
export function stopDecision({
  changes,
  manifest,
  findings,
  state,
  settings,
  stopHookActive,
  appOwned = NO_APP_PLUGINS,
}) {
  const next = normaliseState(state)
  if (stopHookActive) return { block: null, notice: null, state: next }
  const parts = []

  const bans = settings.lint ? findings.filter(f => f.severity === 'ban') : []
  const reflexes = settings.lint ? findings.filter(f => f.severity === 'reflex') : []
  const banFp = fingerprint(bans.map(findingKey))
  // The look is a kit choice (`checkSeverity`): a ban holds the Stop in the kit repository and is
  // a warning in an app, as `pnpm design:lint` is.
  const holdOnBans = checkSeverity('kit-choice', manifest) === 'fail'
  const notices = []
  if (bans.length > 0 && holdOnBans && !next.stopBlocked.includes(`ui\n${banFp}`)) {
    next.stopBlocked.push(`ui\n${banFp}`)
    parts.push(
      [
        `The UI review still has ${bans.length} ban(s) in files changed here:`,
        ...bans.map(f => `  ${formatFinding(f)}`),
        'Fix them, or mark an earned exception with `// ui-allow <rule>: <reason>`.',
      ].join('\n')
    )
  }
  if (bans.length > 0 && !holdOnBans && !next.reflexAsked.includes(`ui\n${banFp}`)) {
    next.reflexAsked.push(`ui\n${banFp}`)
    notices.push(
      [
        `The UI review has ${bans.length} ban(s) in files changed here (warnings: the look is the app's):`,
        ...bans.map(f => `  ⚠ ${formatFinding(f)}`),
        'Apply its Fix, or keep it and mark it with `// ui-allow <rule>: <reason>`.',
      ].join('\n')
    )
  }

  if (settings.core) {
    const core = coreStopProblems(changes, manifest, appOwned)
    const packagesFp = `packages\n${fingerprint(core.noticeKeys)}`
    if (core.notice && !next.reflexAsked.includes(packagesFp)) {
      next.reflexAsked.push(packagesFp)
      notices.push(core.notice)
    }
  }

  const reflexFp = fingerprint(reflexes.map(findingKey))
  if (reflexes.length > 0 && !next.reflexAsked.includes(reflexFp)) {
    next.reflexAsked.push(reflexFp)
    notices.push(
      [
        `Design notes on files changed here (${reflexes.length}) — does the brief earn each one?`,
        ...reflexes.map(f => `  ${f.file}:${f.line} ${f.rule}: ${f.message}`),
      ].join('\n')
    )
  }
  let notice = null
  if (notices.length > 0) {
    if (parts.length > 0) parts.push(`${notices.join('\n\n')}\n(Not a blocker.)`)
    else notice = notices.join('\n\n')
  }

  return { block: parts.length > 0 ? parts.join('\n\n') : null, notice, state: next }
}

// ------------------------------------------------------------------ hook output

/** PreToolUse: refuse the call, with the reason Claude reads. */
export const denyOutput = reason =>
  JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  })

/**
 * Context for the model (SessionStart, PostToolUse). No `permissionDecision`, on purpose: on a
 * PreToolUse `allow` would also skip the person's permission prompt.
 */
export const guideOutput = (event, context) =>
  JSON.stringify({
    hookSpecificOutput: { hookEventName: event, additionalContext: context },
  })

/** Stop: hold the turn open with a reason Claude acts on. */
export const blockOutput = reason => JSON.stringify({ decision: 'block', reason })

/** A transcript notice for the person; Claude is not asked to act. */
export const noticeOutput = text => JSON.stringify({ systemMessage: text })
