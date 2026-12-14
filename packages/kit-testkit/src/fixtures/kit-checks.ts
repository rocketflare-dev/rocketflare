/**
 * The app's inputs to the kit checks, as a check reads them (`docs/CONCEPTS.md` §13.6, "The always
 * tier"): the app's `src/kit-checks.ts` (`defineKitChecks`, kit-contracts' `checks`), handed in by
 * its `tests/test-app.ts` (`checks`). A check calls `kitCheckInput(key)` inside a hook or a test
 * and gets that key's entries, `{}` when the app gave none.
 *
 * Read once per module registry. A key no check of this release reads, or an entry without a
 * reason, fails every check that reads the file: an exemption is a decision, and says why. An app
 * whose `tests/test-app.ts` hands no `checks` loader (one written before the loader existed) reads
 * as having no inputs, and a warning says so once.
 */

import path from 'node:path'
import {
  KIT_CHECK_KEYS,
  type KitCheckEntries,
  type KitCheckKey,
  type KitChecks,
} from '@rocketflare/kit-contracts/checks'
import { checkSeverity } from '@rocketflare/kit-tools/repository/kit-repository'
import { WEB_ROOT } from './source-files'
import { loadTestApp } from './test-app'

/** The warning an app with no `checks` loader gets, once. */
export const NO_LOADER_WARNING =
  '⚠ [kit-check] kit-checks: tests/test-app.ts hands the test kit no `checks` loader, so every ' +
  "kit check reads no app inputs. Add `checks: async () => (await import('@/kit-checks')).default` " +
  'to the object it returns.'

let reading: Promise<KitChecks> | null = null

/** The problems in an app's `kit-checks.ts`: unknown keys, entries without a reason. */
export function kitChecksProblems(
  checks: unknown,
  known: readonly string[] = KIT_CHECK_KEYS
): string[] {
  if (checks == null || typeof checks !== 'object' || Array.isArray(checks)) {
    return ['the default export is not an object (`export default defineKitChecks({ … })`)']
  }
  const problems: string[] = []
  for (const [key, entries] of Object.entries(checks)) {
    if (!known.includes(key)) {
      problems.push(
        `${key}: no kit check of this release reads it (${known.length ? known.join(', ') : 'none reads an input yet'})`
      )
      continue
    }
    if (entries == null || typeof entries !== 'object' || Array.isArray(entries)) {
      problems.push(`${key}: not an object of entries, each naming what it excuses → why`)
      continue
    }
    for (const [what, entry] of Object.entries(entries)) {
      // A plain reason, or an entry object carrying one (a route waiver's `{ reason, replacedBy }`).
      const why =
        entry != null && typeof entry === 'object' ? (entry as { reason?: unknown }).reason : entry
      if (typeof why !== 'string' || !why.trim()) problems.push(`${key} › ${what}: no reason`)
    }
  }
  return problems
}

/** The app's inputs, read and checked once; rejects naming every problem. */
export function kitChecks(): Promise<KitChecks> {
  reading ??= (async () => {
    const app = await loadTestApp()
    if (!app.checks) {
      console.warn(NO_LOADER_WARNING)
      return {}
    }
    const checks = await app.checks()
    const problems = kitChecksProblems(checks)
    if (problems.length) {
      throw new Error(`apps/web/src/kit-checks.ts:\n  ${problems.join('\n  ')}`)
    }
    return checks
  })()
  return reading
}

/** One key's entries, `{}` when the app gave none. */
export async function kitCheckInput<K extends KitCheckKey>(key: K): Promise<KitCheckEntries<K>> {
  return ((await kitChecks())[key] ?? {}) as KitCheckEntries<K>
}

/**
 * The entries of `key` that excused nothing this run: a check fails on them, so an exemption the
 * code no longer needs is removed with the code.
 */
export function unusedEntries(entries: object, used: Iterable<string>): string[] {
  const seen = new Set(used)
  return Object.keys(entries).filter(what => !seen.has(what))
}

/** The checkout the checks run in: the kit repository or an app (`isKitRepository`). */
const REPO_ROOT = path.resolve(WEB_ROOT, '../..')

/**
 * An opinion check's verdict (a kit choice, `checkSeverity('kit-choice')`): in the kit repository
 * it returns `problems`, which the check expects empty, so it fails; in an app it writes one
 * `⚠ [kit-check] <id>: <problem>` line per problem to stderr (where a coding agent running the
 * gate reads it; Vitest drops a passing test's console output under its agent reporter) and
 * returns none. `fix` follows the lines once.
 */
export function kitChoice(
  id: string,
  problems: readonly string[],
  fix?: string,
  root: string = REPO_ROOT
): readonly string[] {
  if (problems.length === 0 || checkSeverity('kit-choice', root) === 'fail') return problems
  for (const problem of problems) process.stderr.write(`⚠ [kit-check] ${id}: ${problem}\n`)
  if (fix) process.stderr.write(`  ${fix}\n`)
  return []
}

/**
 * The message a check fails with when the app's own exemption is missing: names the exact key of
 * `apps/web/src/kit-checks.ts` the entry goes under, and its shape.
 */
export function exemptionHint(key: KitCheckKey, what: string): string {
  return (
    `If it is the app's deliberate choice, add it to apps/web/src/kit-checks.ts under \`${key}\`: ` +
    `{ '${what}': '<why it is correct>' } (docs/CONCEPTS.md §13.6). Say so in the PR.`
  )
}
