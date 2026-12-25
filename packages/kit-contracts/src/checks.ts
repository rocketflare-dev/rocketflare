/**
 * The app's inputs to the kit's checks (`docs/CONCEPTS.md` §13.6, "The always tier"): the file
 * `apps/web/src/kit-checks.ts`, `export default defineKitChecks({ … })`.
 *
 * The kit's harm checks run in every app from the test kit's `checks/` folders and read the app
 * through the test kit (`testApp()`, `composedUnits()`, `kitChecks()`); what only the app can say
 * (an allow-list entry, a waiver) it says here, one key per check that reads an input, each entry
 * with its reason. Nothing in the Worker imports the file: the test kit loads it through the app's
 * `tests/test-app.ts` (`checks`). A key joins `KIT_CHECK_KEYS` with the check that reads it; a key
 * no check reads fails (`kitChecks()`), so a typo or a key from another release never excuses
 * nothing in silence.
 *
 * Imports nothing, so Node can load the app's file by itself (`pnpm gate --list` counts its
 * entries).
 */

/** The keys a check of this release reads. */
export const KIT_CHECK_KEYS = [
  // The config checks (`packages/kit-testkit/checks/config/`).
  /** `unscoped-allowlist`: a source file (relative to `apps/web`) that queries a tenant table unscoped. */
  'unscopedAllowlist',
  /** `job-payloads`: a job payload field, `<type>.<field>`, that holds no content. */
  'jobPayloadAllowlist',
  /** `instance-checks`: a name-only check that is a gate, `'<file>: <action> <Subject>'`. */
  'instanceCheckGates',
  /** `node-apis`: a source file (relative to `apps/web`) that may use a Node-only API. */
  'nodeApiExempt',
  /** `shared-imports`: a package `packages/shared` may import, beyond the kit's list. */
  'sharedImports',
  /** `wrangler-parity`: a key that may differ between the two tomls. */
  'wranglerParity',
  /**
   * `staff-queries`: a source file (relative to `apps/web`) that reads or lists the organisation's
   * members and means everybody, outside people included, or names their roles itself. Read only in
   * an app with an external role.
   */
  'everyMemberQueries',
  /**
   * `wrangler-parity`: an environment (`production`, `staging`) the app never provisions: its toml
   * may keep `<PLACEHOLDER>` ids under `REQUIRE_PROVISIONED=1`. Held to the same shape; the entry
   * fails once its toml holds no placeholder.
   */
  'unprovisionedEnvironments',
  // End of the config checks.
  // The api checks (`packages/kit-testkit/checks/api/`).
  /**
   * `route-conformance`: a route case the app changed on purpose, by its key
   * (`'<contract> <case id>'`, the test kit's `ROUTE-CASES.md`) → why; a permission case takes
   * `{ reason, replacedBy }`, `replacedBy` the app's own test proving the route's new rule. An
   * authentication or tenant-isolation case is never waived.
   */
  'routeWaivers',
  /**
   * `route-conformance`: an `environmentGated` flag of the app's own that its deployment ships
   * (`FEATURES_ENABLED`) → why. The route suites ship it beside `mcp`, so a kit route the app
   * mounts behind it answers as deployed. An entry naming no such flag fails.
   */
  'routeFeatures',
  /**
   * `agent-recordings`: the folders (from the app's root, `apps/web`) holding the recorded runs
   * the check replays, each → why, in place of the default (`agent-recordings` in the app's `tests/`).
   */
  'agentRecordings',
  // End of the api checks.
] as const satisfies readonly string[]

export type KitCheckKey = (typeof KIT_CHECK_KEYS)[number]

/** One key's entries: what each excuses (a file, a table, a route…) → why. */
export type KitCheckReasons = Readonly<Record<string, string>>

/** One route waiver: a reason, or (a permission case) the reason and the app's replacing test. */
export type KitCheckWaiver =
  | string
  | {
      readonly reason: string
      /** The app's own test file proving the route's new rule, from the app's root (`tests/…`). */
      readonly replacedBy: string
    }

/** The keys whose entries are not plain reasons: each with its own entry type. */
interface KitCheckEntryTypes {
  readonly routeWaivers: Readonly<Record<string, KitCheckWaiver>>
}

/** The entries of `K`, as the check that reads it takes them. */
export type KitCheckEntries<K extends KitCheckKey> = K extends keyof KitCheckEntryTypes
  ? KitCheckEntryTypes[K]
  : KitCheckReasons

/** The app's inputs: each key optional, its entries as the check that reads it documents them. */
export type KitChecks = { readonly [K in KitCheckKey]?: KitCheckEntries<K> }

/**
 * Types the app's `kit-checks.ts`: a key no check reads is a type error here and a failure in
 * `kitChecks()`.
 */
export function defineKitChecks<const T extends KitChecks>(
  checks: T & Record<Exclude<keyof T, KitCheckKey>, never>
): T {
  return checks
}
