/**
 * The pure half of the Claude Code guard (`packages/kit-tools/bin/guard.mjs`): every decision the
 * hook makes, as functions of the hook payload, the manifest, the session state and the lint
 * findings. The hook does the I/O (stdin, git, the state file) and nothing else, so everything
 * here is unit-tested in `packages/kit-tools/tests/config/kit-guard-lib.test.ts`.
 *
 * Two jobs, one entry:
 *
 * - **The UI lint** (`../design/ui-lint.mjs`): findings reported after an edit to a UI file, and
 *   bans still present holding the Stop once. On wherever the guard is enabled, the kit included.
 * - **The core guard** (`./internal/kit-guard-rules.mjs`): a generated file is refused with the
 *   command that regenerates it; a file of a sealed package is refused every time with the three
 *   `pnpm kit:own` commands for it, unless `.rocketflare.json` `ownership` records the package as
 *   patched or ejected; the first edit to a steered scaffold file in a session is paused once with
 *   the seam that usually fits, and the retry goes through. At Stop, a sealed file changed by
 *   other means (Bash) or an ownership record without a good reason holds the turn once. On in a
 *   copy (`app != null`) or with `ROCKETFLARE_GUARD=1`. In an app that has left the kit (every
 *   package ejected, `leftTheKit`) nothing is sealed and no upgrade is taken, so steering stops by
 *   itself; generated files are still refused, as the app's own commands still write them.
 *
 * `guard.enabled: false` in `.rocketflare.json`, or `ROCKETFLARE_GUARD=0`, turns both off.
 */

import { formatFinding } from '../design/ui-lint.mjs'
import { matchesAny } from '../upgrade/internal/upgrade-lib.mjs'
import {
  LEFT_THE_KIT_LINE,
  leftTheKit,
  ownershipProblems,
  PACKAGE_MODES,
  reasonProblems,
} from '../upgrade/ownership.mjs'
import { packageKindOf, sealedPackageOf } from '../upgrade/release-manifest.mjs'
import { GUARD_RULES, SEAM_ADVICE, TIER_ORDER } from './internal/kit-guard-rules.mjs'

const STATE_VERSION = 1

/** Where the seams are described, named in every refusal. */
const SEAMS = 'docs/CONCEPTS.md §13'

// ------------------------------------------------------------------ activation

/**
 * `{ lint, core, left }` — which halves run, and whether the app has left the kit (every kit
 * package in `packages` ejected: the core half then refuses generated files only). `env` is
 * `process.env`-shaped; `packages` the kit packages in the tree.
 */
export function guardSettings(manifest, env = {}, packages = []) {
  if (env.ROCKETFLARE_GUARD === '0' || manifest?.guard?.enabled === false) {
    return { lint: false, core: false, left: false }
  }
  const copy = manifest != null && manifest.app != null
  return {
    lint: true,
    core: copy || env.ROCKETFLARE_GUARD === '1',
    left: copy && leftTheKit(manifest, packages),
  }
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
 * `{ tier, rule }` for a path. Generated first, then sealed, then open (which includes every path
 * of an `example` surface in the manifest), then steer; anything else is the app's own and open.
 */
export function classifyGuardPath(rel, manifest = null, rules = GUARD_RULES) {
  for (const tier of TIER_ORDER) {
    for (const rule of rules.filter(r => r.tier === tier)) {
      if (matchesAny(rel, rule.paths)) return { tier, rule }
    }
    if (tier === 'sealed') {
      const example = (manifest?.surfaces ?? []).find(
        s => s.kind === 'example' && matchesAny(rel, s.paths ?? [])
      )
      if (example) return { tier: 'open', rule: null }
    }
  }
  return { tier: 'open', rule: null }
}

// ------------------------------------------------------------------ sealed packages

/** `{ id, file }` for a path inside a sealed package folder (`packages/<id>/<file>`), else null. */
export function sealedPieceOf(rel) {
  return typeof rel === 'string' ? sealedPackageOf(rel) : null
}

/**
 * Whether the guard lets the app edit package `id` freely: `ownership` records it as patched or
 * ejected, or it is a plugin package the app wrote itself (`appOwned(id)`: no release manifest and
 * no lock row, so nothing seals it).
 */
function openPackage(manifest, id, appOwned) {
  return ownsPackage(manifest, id) || (packageKindOf(id) === 'plugin' && appOwned(id) === true)
}

const NO_APP_PLUGINS = () => false

/** True when `ownership` makes the package the app's to edit: patched (opened) or ejected. */
export function ownsPackage(manifest, id) {
  const record = manifest?.ownership?.[id]
  return record != null && PACKAGE_MODES.includes(record.mode)
}

/** The seam advice for a path inside a sealed package: the first `SEAM_ADVICE` entry it matches. */
export function seamAdviceFor(rel, advice = SEAM_ADVICE) {
  return advice.find(a => matchesAny(rel, a.paths)) ?? null
}

// ------------------------------------------------------------------ the words

/** The sentence after every set of `kit:own` commands: each prints a plan until `--apply`. */
export const APPLY_LINE = 'Each command prints its plan; add `--apply` to carry it out.'

/** The PreToolUse refusal for a file of a sealed package, every time. */
export function sealedReason(rel) {
  const piece = sealedPieceOf(rel)
  if (!piece) return `${rel} is part of a sealed package.`
  const { id, file } = piece
  const advice = seamAdviceFor(rel)
  const ways = []
  if (file.startsWith('src/')) {
    ways.push(`copy the module into your app (\`pnpm kit:own ${id}/${file} copy-out\`)`)
  }
  ways.push(
    `record a patch with a reason (\`pnpm kit:own ${id} patch --reason "…"\`, then edit, then \`pnpm kit:own ${id} patch --save\`)`,
    `or take the whole package as yours (\`pnpm kit:own ${id} eject --reason "…"\`)`
  )
  return [
    `${rel} is part of the sealed ${id} package: every app has the same bytes, and an upgrade replaces it whole.`,
    `To change it, choose one: ${ways.join(', ')}. ${APPLY_LINE}`,
    `First check whether a seam fits (${SEAMS}). ${advice ? advice.instead : ''}`.trimEnd(),
  ].join('\n')
}

/** The sentence that ends every pause: the retry goes through. */
export const RETRY_LINE =
  'If the edit should still stand after this, make it again; it will go through.'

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
export function sessionStartText({ core, left = false }) {
  const lines = [
    'This repository has a guard (packages/kit-tools/bin/guard.mjs, Claude Code hooks).',
    'UI: edits under apps/web/src/ui/** and plugins/*/ui/** are checked against .claude/rules/kit/ui.md',
    '"Visual quality" (`pnpm design:lint`); read docs/design/DESIGN.md first if it exists.',
  ]
  if (core && left) {
    lines.push(LEFT_THE_KIT_LINE)
  } else if (core) {
    lines.push(
      'The kit packages (packages/kit-*) and installed plugin packages (packages/plugin-*) are sealed:',
      'every app has the same bytes, and an edit to one is refused every time (a plugin package the app',
      'wrote itself is not sealed). Extend them through their seams (unit slots, `@/plugins/api`, theme tokens,',
      "docs/CONCEPTS.md §13). To change one anyway, `pnpm kit:own` takes a piece as the app's:",
      '`<package>/<file> copy-out`, `<package> patch --reason "…"` (then edit, then `--save`) or',
      '`<package> eject --reason "…"`, each recorded in .rocketflare.json `ownership`; `pnpm kit:verify`',
      "checks the rest. Kit scaffold (the Worker entry, the API shell, the kit routes) is the app's:",
      'the first edit to one in a session is paused once with the seam that usually fits, and the retry',
      'goes through. Generated files are refused: the guard names the command that regenerates each one.'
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
 * PreToolUse for one edited path: `{ kind: 'deny', reason } | null`, and the next state. `exists`
 * is whether the file is already on disk: a NEW file under a steered directory is the app's own,
 * and is left alone. A generated path is always denied; so is a sealed one, unless `ownership`
 * records its package as patched or ejected. A steer path is paused once: the first edit in a
 * session is denied with the seam guidance, and the path is recorded as steered in the returned
 * state, so the retry goes through (the hook must save that state before it answers). `appOwned`
 * answers whether a plugin package is the app's own (unsealed); it is asked only for such a path.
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
  if (tier === 'sealed') {
    const piece = sealedPieceOf(rel)
    if (piece && openPackage(manifest, piece.id, appOwned)) return { decision: null, state: next }
    return { decision: { kind: 'deny', reason: sealedReason(rel) }, state: next }
  }
  if (tier !== 'steer' || !exists || settings.left) return { decision: null, state: next }
  if (next.steered.includes(rel)) return { decision: null, state: next }
  next.steered.push(rel)
  const reason = steerGuidance(rule, rel, { repo: manifest?.kit?.repo ?? null })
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
 * The core half of the Stop check: `{ text, keys }`, `text` null when there is nothing to ask.
 *
 * - A sealed package file changed in this tree (modified, added, deleted) whose package
 *   `ownership` does not open: name it, and the ways out `pnpm kit:verify` prints.
 * - An `ownership` record that is malformed, or a patch or eject whose reason does not say what
 *   and why: name it, and ask for the reason.
 * - A `localEdits` key still present: `pnpm kit:own` converts it.
 */
export function coreStopProblems(changes, manifest, appOwned = NO_APP_PLUGINS) {
  const keys = []
  const sections = []
  const sealed = []
  for (const { status, path } of changes) {
    if (status === '!!') continue
    const piece = sealedPieceOf(path)
    if (!piece || openPackage(manifest, piece.id, appOwned)) continue
    if (classifyGuardPath(path, manifest).tier !== 'sealed') continue
    sealed.push(path)
    keys.push(`sealed:${path}`)
  }
  if (sealed.length > 0) {
    const ids = [...new Set(sealed.map(p => sealedPieceOf(p)?.id))]
    sections.push(
      [
        'Sealed package files changed in this tree, in packages .rocketflare.json `ownership` does not open:',
        ...sealed.map(p => `  ${p}`),
        `Run \`pnpm kit:verify\`: it names the ways out for each (${ids.join(', ')}). Undo the change, or take`,
        "the piece as the app's with `pnpm kit:own` (copy-out, patch or eject) and show the record to the person.",
      ].join('\n')
    )
  }
  const ownership = manifest?.ownership
  const records = []
  for (const problem of ownershipProblems(ownership)) records.push(`  ${problem}`)
  if (ownership && typeof ownership === 'object' && !Array.isArray(ownership)) {
    for (const [key, record] of Object.entries(ownership)) {
      if (!record || !PACKAGE_MODES.includes(record.mode) || typeof record.reason !== 'string')
        continue
      for (const problem of reasonProblems(record.reason))
        records.push(`  ownership["${key}"]: ${problem}`)
    }
  }
  if (records.length > 0) {
    keys.push(...records.map(r => `record:${r.trim()}`))
    sections.push(
      [
        '.rocketflare.json `ownership` needs a better record:',
        ...records,
        'Write each reason from this conversation: what the app changed in the package and why',
        '("user asked" is not a reason), and show the records to the person in your final message.',
      ].join('\n')
    )
  }
  if (Array.isArray(manifest?.localEdits)) {
    keys.push('localEdits')
    sections.push(
      '.rocketflare.json still has `localEdits`, which the kit no longer reads: run `pnpm kit:own` to see it converted to `ownership`, then `pnpm kit:own --apply`.'
    )
  }
  return { text: sections.length ? sections.join('\n\n') : null, keys }
}

/**
 * Stop: `{ block: reason | null, notice: text | null }` and the next state.
 *
 * - UI bans in changed files hold the Stop once (for a given set of bans).
 * - Sealed package files changed in this tree (through Bash, which the PreToolUse refusal never
 *   sees) in a package `ownership` does not open, and `ownership` records with no good reason,
 *   hold it once (for a given set), asking the agent to choose a way out or write the reason and
 *   show it to the person.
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
  if (bans.length > 0 && !next.stopBlocked.includes(`ui\n${banFp}`)) {
    next.stopBlocked.push(`ui\n${banFp}`)
    parts.push(
      [
        `The UI review still has ${bans.length} ban(s) in files changed here:`,
        ...bans.map(f => `  ${formatFinding(f)}`),
        'Fix them, or mark an earned exception with `// ui-allow <rule>: <reason>`.',
      ].join('\n')
    )
  }

  if (settings.core) {
    const core = coreStopProblems(changes, manifest, appOwned)
    const coreFp = fingerprint(core.keys)
    if (core.text && !next.stopBlocked.includes(`core\n${coreFp}`)) {
      next.stopBlocked.push(`core\n${coreFp}`)
      parts.push(core.text)
    }
  }

  const reflexFp = fingerprint(reflexes.map(findingKey))
  let notice = null
  if (reflexes.length > 0 && !next.reflexAsked.includes(reflexFp)) {
    next.reflexAsked.push(reflexFp)
    const text = [
      `Design notes on files changed here (${reflexes.length}) — does the brief earn each one?`,
      ...reflexes.map(f => `  ${f.file}:${f.line} ${f.rule}: ${f.message}`),
    ].join('\n')
    if (parts.length > 0) parts.push(`${text}\n(A question, not a blocker.)`)
    else notice = text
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
