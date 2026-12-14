/**
 * Waiving one conformance case: how an app that changed a scaffold route's behaviour on purpose
 * keeps every other case of the suite running.
 *
 * The implementation the app hands a suite carries `waive` ({@link Waivable}): a map from a case
 * key, `'<contract> <case id>'` (`'route:documents D3'`), to why. The suite then
 *
 * - refuses, before any test runs, a key that names no case, a reason too short to say anything,
 *   and a case it may not waive (what each case guards, and so what an app may waive, is the
 *   suite's case table: `routes/cases.ts`);
 * - skips the waived case, its reason in the test output (`waived: <reason>`);
 * - fails, once its tests have run, on a waiver that matched no test it ran, so a waiver cannot
 *   outlive the case it was written for.
 *
 * A `behaviour` case takes a reason. A `permission` case takes the reason AND the app's own test
 * that proves the route's new rule in its place (`{ reason, replacedBy }`): the file must exist
 * and name the case key. An `authentication` or `tenant-isolation` case is never waived.
 */

import fs from 'node:fs'
import path from 'node:path'
import type { CaseGuard } from './routes/cases'

/** Why one case is waived: a reason, or (for a permission case) the reason and its replacement. */
export type Waiver =
  | string
  | {
      readonly reason: string
      /** The app's own test file proving the route's new rule, from the app's root (`tests/…`). */
      readonly replacedBy: string
    }

/** Case key (`'<contract> <case id>'`) → why it is waived. */
export type Waivers = Readonly<Record<string, Waiver>>

/** An implementation an app may waive cases of (the route host). */
export interface Waivable {
  /** The cases this app has changed on purpose, each with why (this module's rules). */
  readonly waive?: Waivers
}

/** What a suite family knows of its cases: each one's guard, and renamed ids. */
export interface CaseCatalogue {
  /** Contract → case id → what the case guards. */
  readonly cases: Readonly<Record<string, Readonly<Record<string, CaseGuard>>>>
  /** An old key → its new key, kept for a release after a rename. */
  readonly aliases: Readonly<Record<string, string>>
  /** The guard of a generated case id the table does not list (null: not one). */
  readonly generated?: (id: string) => CaseGuard | null
}

/** A reason shorter than this, or of fewer words, says nothing a reviewer can check. */
export const MIN_REASON_CHARS = 30
const MIN_REASON_WORDS = 5

/** The waivers an app wrote that cannot stand, every problem at once. */
export class WaiverError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(
      `Conformance waivers refused (an app's are \`routeWaivers\` in apps/web/src/kit-checks.ts):\n  - ${problems.join('\n  - ')}`
    )
    this.name = 'WaiverError'
  }
}

/** What to do instead of waiving a case that is never waived, by what it guards. */
const NEVER_WAIVED: Readonly<Record<'authentication' | 'tenant-isolation', string>> = {
  'tenant-isolation':
    'restore the route so a person acts only in an organisation they belong to. Access across ' +
    'organisations is a route of the app’s own (as the platform admin routes are), with its own ' +
    'tests, never a change to this one',
  authentication:
    'restore the route so it refuses a request without the credential its contract names. A ' +
    'route that is meant to be public, or to take another credential, is a route of the app’s ' +
    'own with its own tests, never a change to this one',
}

/**
 * The waivers of `contract` in `waive`, by case id (`M2` → reason), after checking every key in
 * `waive` against `catalogue`. Throws a {@link WaiverError} naming each problem. `root` is where a
 * replacement test path is read from (the app's root, vitest's working directory).
 */
export function planWaivers(
  contract: string,
  waive: Waivers | undefined,
  catalogue: CaseCatalogue,
  root: string = process.cwd()
): Map<string, string> {
  const mine = new Map<string, string>()
  if (!waive) return mine
  const problems: string[] = []
  for (const [written, waiver] of Object.entries(waive)) {
    const key = catalogue.aliases[written] ?? written
    if (key !== written) {
      console.warn(`conformance: the waiver "${written}" names a renamed case; write "${key}"`)
    }
    const space = key.indexOf(' ')
    const [owner, id] = space > 0 ? [key.slice(0, space), key.slice(space + 1)] : [key, '']
    const guard = catalogue.cases[owner]?.[id] ?? catalogue.generated?.(id) ?? null
    if (!catalogue.cases[owner] || !guard) {
      problems.push(`"${written}" names no case: a key is '<contract> <case id>' (ROUTE-CASES.md)`)
      continue
    }
    const reason = (typeof waiver === 'string' ? waiver : waiver.reason).trim()
    if (reason.length < MIN_REASON_CHARS || reason.split(/\s+/).length < MIN_REASON_WORDS) {
      problems.push(
        `"${written}": the reason "${reason}" is too short; say what the app changed and why ` +
          `(at least ${MIN_REASON_WORDS} words)`
      )
      continue
    }
    if (guard === 'authentication' || guard === 'tenant-isolation') {
      problems.push(`"${written}" proves ${guard} and is never waived: ${NEVER_WAIVED[guard]}`)
      continue
    }
    if (guard === 'permission') {
      const replaced = typeof waiver === 'string' ? null : waiver.replacedBy
      if (!replaced) {
        problems.push(
          `"${written}" proves permission enforcement: restore the route's check, or waive it ` +
            `with { reason, replacedBy }, replacedBy naming the app's own test that proves who ` +
            `the route now lets act (and names "${key}")`
        )
        continue
      }
      const file = path.resolve(root, replaced)
      if (!fs.existsSync(file) || !fs.readFileSync(file, 'utf8').includes(key)) {
        problems.push(
          `"${written}": replacedBy "${replaced}" is not a test file of this app that names "${key}"`
        )
        continue
      }
    }
    if (owner === contract) mine.set(id, reason)
  }
  if (problems.length > 0) throw new WaiverError(problems)
  return mine
}

/** The case id a test's name starts with (`M2 members.update-role: …` → `M2`), or null. */
export function caseIdOf(name: string): string | null {
  return /^([A-Z]+\d+[a-z]?) /.exec(name)?.[1] ?? null
}

/** The waivers no test matched, as the error that fails the suite (null: none left). */
export function staleWaivers(
  contract: string,
  planned: ReadonlyMap<string, string>,
  matched: ReadonlySet<string>
): Error | null {
  const stale = [...planned.keys()].filter(id => !matched.has(id)).map(id => `${contract} ${id}`)
  if (stale.length === 0) return null
  return new Error(
    `Waivers that matched no case this run: ${stale.join(', ')}. The case was renamed, removed ` +
      "or did not run (its unit is not composed): remove the waiver (an app's are `routeWaivers` " +
      'in apps/web/src/kit-checks.ts).'
  )
}
