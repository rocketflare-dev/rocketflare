/**
 * The gate's pass record: the last FULL `pnpm gate` that passed in this checkout, keyed to the
 * exact tree it ran on, so a runner about to gate the same tree again (a pre-push runner, a local
 * CI rehearsal) can say it already passed instead of repeating it.
 *
 * The key is the git tree of the working tree AS IT IS: HEAD plus every staged, unstaged and
 * untracked file that is not ignored, hashed through a throwaway copy of the index (`git add -A`,
 * `git write-tree`; the real index is untouched). Committing changes nothing it hashes, so a pass
 * recorded before a commit still holds after it; any edit, new file or deletion gives another
 * tree. Beside the tree, the conditions that change what the gate collects or how it runs
 * (`gateConditions`): the Node version, `TEST_KIT_PACKAGES`, the test target and suite driver.
 *
 * Only a full gate writes it: every step, no `--changed`, `--failed` or `TEST_FILES_FROM`. A full
 * gate that fails deletes it; a full gate whose tree changed while it ran, or whose installed
 * packages are not the lockfile's, writes none. Lives beside `pnpm test --failed`'s record
 * (`test-record.mjs`), in the git-ignored `.test-results/`.
 * Tests: `packages/kit-tools/tests/config/gate-record.test.ts`.
 */
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { GATE_STEPS } from './gate-lib.mjs'
import { resolveTarget } from './internal/test-plan.mjs'
import { KIT_TESTS_ENV } from './test-tiers.mjs'

/** Where a checkout keeps the record, relative to its root (git-ignored). */
export const GATE_RECORD_FILE = '.test-results/gate-passed.json'
export const GATE_RECORD_VERSION = 1

/**
 * Whether a gate run is the full gate: every step, over every test.
 * @param {{ steps: string[], changed: string | null, failed: boolean }} args `parseGateArgs`'s
 * @param {Record<string, string | undefined>} env
 */
export function isFullGate(args, env) {
  return (
    args.changed === null &&
    !args.failed &&
    !env.TEST_FILES_FROM &&
    GATE_STEPS.every(s => args.steps.includes(s.id))
  )
}

/**
 * What, besides the tree, decides what a gate collects and how it runs.
 * @param {Record<string, string | undefined>} env
 * @param {{ node?: string }} [options] the Node version (default: this process's)
 */
export function gateConditions(env, { node = process.version } = {}) {
  const resolved = resolveTarget(env)
  return {
    node,
    testKitPackages: env[KIT_TESTS_ENV] || null,
    target: 'error' in resolved ? null : resolved.target,
    suiteDriver: 'error' in resolved ? null : resolved.suiteDriver,
  }
}

/**
 * @param {{ tree: string, conditions: import('./gate-record.mjs').GateConditions, at?: string }} input
 */
export function buildGateRecord({ tree, conditions, at = new Date().toISOString() }) {
  return { version: GATE_RECORD_VERSION, passedAt: at, tree, conditions }
}

/**
 * Whether `record` proves a full gate passed on `tree` under `conditions`.
 * @param {unknown} record the parsed record file, or null when there is none
 * @param {{ tree: string, conditions: import('./gate-record.mjs').GateConditions }} now
 * @returns {{ match: true, passedAt: string } | { match: false, reason: string }}
 */
export function matchGateRecord(record, { tree, conditions }) {
  const r = /** @type {any} */ (record)
  if (r == null) return { match: false, reason: 'no full gate has passed in this checkout' }
  if (r.version !== GATE_RECORD_VERSION || typeof r.tree !== 'string' || !r.conditions) {
    return { match: false, reason: `${GATE_RECORD_FILE} is not a record this version reads` }
  }
  if (r.tree !== tree) {
    return {
      match: false,
      reason: `the last full gate passed on tree ${r.tree.slice(0, 9)}, this is ${tree.slice(0, 9)}`,
    }
  }
  for (const [key, value] of Object.entries(conditions)) {
    if ((r.conditions[key] ?? null) !== value) {
      return {
        match: false,
        reason: `the last full gate on this tree ran with ${key} ${r.conditions[key] ?? 'unset'}, this run has ${value ?? 'unset'}`,
      }
    }
  }
  return { match: true, passedAt: r.passedAt }
}

/**
 * The git tree of `root`'s working tree as it is (HEAD plus every change and untracked file that
 * is not ignored), through a throwaway copy of the index.
 * @param {string} root
 * @returns {{ tree: string } | { error: string }}
 */
export function workingTree(root) {
  const git = (args, env = process.env) => {
    const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', env })
    return r.status === 0 ? r.stdout.trim() : null
  }
  const real = git(['rev-parse', '--git-path', 'index'])
  if (real === null) return { error: 'not a git checkout' }
  const dir = mkdtempSync(path.join(tmpdir(), 'gate-record-'))
  try {
    const index = path.join(dir, 'index')
    // A copy of the real index, so `add -A` re-hashes only what changed (none: an empty index).
    // The copy keeps the real index's mtime: git re-hashes a file whose mtime is not older than
    // the index ("racy git"), and a fresh mtime on the copy would hide a same-size edit made in
    // the same tick as the last index write.
    try {
      const source = path.resolve(root, real)
      copyFileSync(source, index)
      const { atime, mtime } = statSync(source)
      utimesSync(index, atime, mtime)
    } catch {}
    const env = { ...process.env, GIT_INDEX_FILE: index }
    if (git(['add', '-A'], env) === null) return { error: '`git add -A` failed' }
    const tree = git(['write-tree'], env)
    return tree ? { tree } : { error: '`git write-tree` failed' }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * Whether the installed packages are the lockfile's (pnpm keeps a copy of the lockfile it
 * installed in `node_modules/.pnpm/lock.yaml`); null when there is no such copy to compare.
 * @param {string} root
 */
export function installMatchesLockfile(root) {
  try {
    const installed = readFileSync(path.join(root, 'node_modules/.pnpm/lock.yaml'))
    return installed.equals(readFileSync(path.join(root, 'pnpm-lock.yaml')))
  } catch {
    return null
  }
}

/** The record in `root`, or null when it is missing or unreadable. */
export function readGateRecord(root) {
  try {
    return JSON.parse(readFileSync(path.join(root, GATE_RECORD_FILE), 'utf8'))
  } catch {
    return null
  }
}

/** @param {string} root @param {import('./gate-record.mjs').GateRecord} record */
export function writeGateRecord(root, record) {
  const file = path.join(root, GATE_RECORD_FILE)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`)
}

/** @param {string} root */
export function clearGateRecord(root) {
  rmSync(path.join(root, GATE_RECORD_FILE), { force: true })
}
