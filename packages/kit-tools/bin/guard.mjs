#!/usr/bin/env node
/**
 * The guard: one Claude Code hook entry (`.claude/settings.json`) for four events.
 *
 * - `SessionStart`: about ten lines on what the guard does.
 * - `PreToolUse` (Edit/Write/MultiEdit/NotebookEdit): a generated file is refused, naming the
 *   command that regenerates it. The first edit in a session to a file of a kit package
 *   (`packages/kit-*`, or an installed plugin's `packages/plugin-*`) goes through with a note,
 *   never a refusal (prefer the public API or the scaffold; `pnpm test --kit <id>` runs the
 *   package's tests, each failure judged; pin the edit in the app's own tests; an upgrade merges
 *   the edit): it reaches the model with the edit's result. The first edit to an existing steered
 *   scaffold file is paused once, with the seam that usually fits, and the retry goes through (an
 *   allowed edit's context would reach the model only after the edit landed).
 * - `PostToolUse` (Edit/Write/MultiEdit): a UI file is linted (`src/design/ui-lint.mjs`) and its
 *   findings are reported as a review, each with its fix.
 * - `Stop`: UI bans still present hold the turn ONCE in the kit repository and are a warning,
 *   said once, in an app; package files changed through Bash are a notice; reflexes are asked once
 *   and never hold it. `stop_hook_active` is honoured.
 *
 * Every decision is in `src/guard/kit-guard-lib.mjs`; the rules are
 * `src/guard/internal/kit-guard-rules.mjs`. The core
 * half runs in a copy (`.rocketflare.json` `app != null`) or with `ROCKETFLARE_GUARD=1`; the UI
 * half wherever the guard is enabled. `guard.enabled: false` or `ROCKETFLARE_GUARD=0` turns both
 * off. Per-session state is `$TMPDIR/rocketflare-guard/<session_id>.json`.
 *
 * Known gaps (docs/CONCEPTS.md §13): Claude Code only — an editor or a terminal never sees it —
 * and an edit made through Bash is seen only at Stop, through `git status`.
 *
 * Fails open: any error is silence and exit 0. A guard must never be the reason a session breaks.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isUiPath, lintSource } from '../src/design/ui-lint.mjs'
import {
  blockOutput,
  denyOutput,
  guardSettings,
  guideOutput,
  normaliseState,
  noticeOutput,
  parsePorcelain,
  postToolDecision,
  preToolDecision,
  sessionStartText,
  stateName,
  stopDecision,
  toRepoPath,
} from '../src/guard/kit-guard-lib.mjs'
import { mergeKitLists, readKitLists } from '../src/repository/internal/kit-lists.mjs'
import { MANIFEST_FILE } from '../src/repository/internal/manifest.mjs'
import { classifyPluginFolders, kitManifestProblem } from '../src/upgrade/release-manifest.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

const readJson = file => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

const roots = () => {
  const out = [ROOT]
  try {
    out.push(realpathSync.native(ROOT))
  } catch {}
  return out
}

/**
 * The file a tool's path names, as the disk resolves it: `..` folded, symlinks followed (macOS
 * `/var` is `/private/var`; an app folder linked into a package is the package), and spelled as
 * the disk spells it (`Packages/Kit-Ui` is `packages/kit-ui` on a case-insensitive disk). The file
 * itself may not exist yet.
 */
function realFile(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) return file
  let dir = path.dirname(file)
  const rest = [path.basename(file)]
  while (!existsSync(dir) && path.dirname(dir) !== dir) {
    rest.unshift(path.basename(dir))
    dir = path.dirname(dir)
  }
  try {
    return path.join(realpathSync.native(dir), ...rest)
  } catch {
    return file
  }
}

/** The repository path a tool's path writes to, or null when it is outside the checkout. */
function repoPathOf(raw) {
  if (typeof raw !== 'string' || raw === '') return null
  const abs = path.resolve(ROOT, raw)
  return toRepoPath(roots(), realFile(abs)) ?? toRepoPath(roots(), abs)
}

const stateFile = sessionId => path.join(os.tmpdir(), 'rocketflare-guard', stateName(sessionId))

const loadState = sessionId => normaliseState(readJson(stateFile(sessionId)))

function saveState(sessionId, state) {
  try {
    mkdirSync(path.dirname(stateFile(sessionId)), { recursive: true })
    writeFileSync(stateFile(sessionId), JSON.stringify(state))
  } catch {}
}

/** Whether plugin package `id` is the app's own (unsealed): read from the tree once, when asked. */
let appPlugins = null
const appOwned = id => {
  appPlugins ??= new Set(classifyPluginFolders(ROOT).appOwned)
  return appPlugins.has(id)
}

const lintFile = rel => {
  const full = path.join(ROOT, rel)
  return existsSync(full) ? lintSource(readFileSync(full, 'utf8'), rel) : []
}

function main() {
  let payload
  try {
    payload = JSON.parse(readFileSync(0, 'utf8') || '{}')
  } catch {
    return
  }
  const raw = readJson(path.join(ROOT, MANIFEST_FILE))
  // A manifest a later release's tools wrote is not read: the guard stands down rather than guess.
  if (!raw || kitManifestProblem(raw)) return
  // The kit's lists (its example surfaces) are in `packages/kit-tools/kit.json`.
  let manifest = raw
  try {
    manifest = mergeKitLists(raw, readKitLists(ROOT))
  } catch {}
  const settings = guardSettings(manifest, process.env)
  if (!settings.lint && !settings.core) return
  const event = payload.hook_event_name
  const sessionId = payload.session_id

  if (event === 'SessionStart') {
    process.stdout.write(guideOutput('SessionStart', sessionStartText(settings)))
    return
  }

  if (event === 'PreToolUse' || event === 'PostToolUse') {
    if (!EDIT_TOOLS.has(payload.tool_name)) return
    const input = payload.tool_input ?? {}
    const raw = input.file_path ?? input.notebook_path
    const rel = repoPathOf(raw)
    if (!rel) return
    const state = loadState(sessionId)
    if (event === 'PreToolUse') {
      const { decision, state: next } = preToolDecision({
        rel,
        manifest,
        state,
        settings,
        exists: existsSync(path.join(ROOT, rel)),
        appOwned,
      })
      if (!decision) return
      // A steer pause, or a note said once, records the path BEFORE it answers.
      if (decision.steer) saveState(sessionId, next)
      process.stdout.write(
        decision.kind === 'note'
          ? guideOutput('PreToolUse', decision.context)
          : denyOutput(decision.reason)
      )
      return
    }
    if (!isUiPath(rel)) return
    const { context, state: next } = postToolDecision({
      rel,
      findings: lintFile(rel),
      state,
      settings,
    })
    saveState(sessionId, next)
    if (context) process.stdout.write(guideOutput('PostToolUse', context))
    return
  }

  if (event === 'Stop') {
    if (payload.stop_hook_active === true) return
    const status = execFileSync('git', ['status', '--porcelain=v1', '-uall'], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const changes = parsePorcelain(status)
    const findings = settings.lint
      ? changes
          .filter(c => !c.status.includes('D') && isUiPath(c.path))
          .flatMap(c => lintFile(c.path))
      : []
    const { block, notice, state } = stopDecision({
      changes,
      manifest,
      findings,
      state: loadState(sessionId),
      settings,
      stopHookActive: false,
      appOwned,
    })
    saveState(sessionId, state)
    if (block) process.stdout.write(blockOutput(block))
    else if (notice) process.stdout.write(noticeOutput(notice))
  }
}

try {
  main()
} catch {
  // Fail open: the guard is advice, never the reason a session stops working.
}
process.exit(0)
