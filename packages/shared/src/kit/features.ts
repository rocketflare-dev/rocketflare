/**
 * Feature flags, the generic half: what a flag IS (`FeatureDefinition`, its states and rollout
 * units), the kit's own flags, and `buildFeatures(units)`, which merges every unit's flags in and
 * answers the composed registry. `../features.ts` and `../permissions.ts` call it with the app's
 * unit tuple; evaluation (`evaluateFlag`) stays there because it reads the composed registry.
 *
 * A flag is configuration, not a permission: nothing here touches CASL.
 */
import { z } from 'zod'
import type { RegisteredUnits } from './registry'
import type { ContractUnit, DeclaredBy, KeysOfEach } from './units'

/** Platform state of a flag. `off` and `rollout` at 0% are the same OUTCOME, not the same intent. */
export const FEATURE_FLAG_STATES = ['off', 'on', 'rollout'] as const
export const featureFlagStateSchema = z.enum(FEATURE_FLAG_STATES)
export type FeatureFlagState = z.infer<typeof featureFlagStateSchema>

/** What a percentage rollout counts. `tenant` keeps a workspace internally consistent. */
export const FEATURE_ROLLOUT_UNITS = ['tenant', 'user'] as const
export const featureRolloutUnitSchema = z.enum(FEATURE_ROLLOUT_UNITS)
export type FeatureRolloutUnit = z.infer<typeof featureRolloutUnitSchema>

export interface FeatureDefinition {
  /** Shown in `/admin`; the key is what code uses. */
  label: string
  description: string
  /** Applied when no row exists yet — a flag needs no row to be evaluated. */
  defaultState: FeatureFlagState
  defaultRolloutUnit: FeatureRolloutUnit
  /**
   * The surface ships DARK unless this deployment lists the key in `FEATURES_ENABLED`. Set it for
   * anything half-built: the failure mode of forgetting the var is then an absent surface, not an
   * unreleased one in production. Leave it false for an ordinary rollout flag, which then needs no
   * toml edit at all.
   */
  environmentGated: boolean
}

/**
 * Every built-in feature key. Code, not data: a key that no code reads does nothing,
 * so inventing one at runtime buys nothing, while a registry makes `requireFeature('new-reprots')`
 * a TYPE ERROR instead of a route that 404s for ever. Adding a flag is a line here plus its
 * metadata in `CORE_FEATURE_FLAGS` — no migration. Retiring one: delete the gate from the code,
 * deploy, then delete the line. A unit brings its own through `features`, which is where both
 * halves arrive together.
 */
export const CORE_FEATURES = [
  'knowledge-facts',
  'mcp',
  'knowledge-context',
] as const satisfies readonly string[]
export type CoreFeatureName = (typeof CORE_FEATURES)[number]

/**
 * Every built-in flag, keyed by `CORE_FEATURES`, so a typo anywhere that gates on one is a type
 * error rather than a route that 404s for ever.
 *
 * The demonstration flag lives in the `example-feature` PLUGIN, which is where both
 * halves of a flag arrive together: the key, its metadata, the nav item it gates, the mount it
 * gates and the page behind it.
 */
export const CORE_FEATURE_FLAGS = {
  /**
   * Knowledge facts: extracting typed facts from documents into the registered entity types.
   * Opt-in — it spends a model call per document section — so OFF until an admin rolls it out or
   * overrides it for a tenant. Nothing happens with it on until an entity type is registered.
   */
  'knowledge-facts': {
    label: 'Knowledge facts',
    description:
      'Extract typed facts about the registered entity types (customers, suppliers, …) from ' +
      'every new or changed document, with conflicts and doubtful facts flagged for review. ' +
      'Costs one model call per document section, metered as knowledge.extraction.',
    defaultState: 'off',
    defaultRolloutUnit: 'tenant',
    environmentGated: false,
  },
  /**
   * Contextual chunk prefixes (#148, Anthropic's Contextual Retrieval): after a document's text is
   * indexed, a model writes a line situating each passage in its document, and the passage is
   * embedded and keyword-indexed with it. Opt-in — one model call per passage — so OFF until an
   * admin rolls it out or overrides it for a tenant.
   */
  'knowledge-context': {
    label: 'Contextual search',
    description:
      'After a document is indexed, a model writes a short line placing each passage in its ' +
      'document (whose contract, which section), so search finds passages that never name what ' +
      'they are about. Costs one model call per passage, metered as knowledge.context.',
    defaultState: 'off',
    defaultRolloutUnit: 'tenant',
    environmentGated: false,
  },
  /**
   * The MCP server and its settings page. Environment-gated: a deployment ships it only when
   * `FEATURES_ENABLED` names `mcp`; where it ships it is ON for every tenant unless a global admin
   * narrows the rollout, and each organisation's admins still turn it on for themselves.
   */
  mcp: {
    label: 'MCP server',
    description:
      'Lets members connect AI clients (Claude, ChatGPT) to the workspace at /mcp, with the ' +
      "tools the organisation's admins expose, acting with each member's own permissions.",
    defaultState: 'on',
    defaultRolloutUnit: 'tenant',
    environmentGated: true,
  },
} satisfies Record<CoreFeatureName, FeatureDefinition>

/** The feature keys the given units declare (the keys of their `features` records). */
export type UnitFeatureName<U extends readonly ContractUnit[]> = Extract<
  KeysOfEach<NonNullable<DeclaredBy<U[number], 'features'>>>,
  string
>

/**
 * The composed feature contracts for a unit tuple.
 *
 * - `FEATURES` — core keys, then every unit's, as a tuple whose head is the core list.
 * - `FEATURE_FLAGS` / `FEATURE_KEYS` — the merged registry and its keys.
 * - `featureNameSchema` — **not `z.enum(FEATURES)`**: a copy may delete its core flags and install
 *   no unit with one, and a `z.enum` needs a non-empty TUPLE. A refined `z.string()` is the same
 *   runtime check and the same output type, validating against what is installed.
 */
export function buildFeatures<const U extends readonly ContractUnit[]>(units: U) {
  type Name = CoreFeatureName | UnitFeatureName<U>
  const FEATURES = [
    ...CORE_FEATURES,
    // Cast: `Object.keys` answers `string[]`; a generic body cannot see that these are the keys
    // `UnitFeatureName<U>` names.
    ...(units.flatMap(unit => Object.keys(unit.features ?? {})) as UnitFeatureName<U>[]),
  ] as const
  // Cast: the spread of each unit's record is exactly `Record<Name, FeatureDefinition>`, which
  // `Object.assign` over a widened list cannot express.
  const FEATURE_FLAGS = {
    ...CORE_FEATURE_FLAGS,
    ...(Object.assign({}, ...units.map(unit => unit.features ?? {})) as Record<
      string,
      FeatureDefinition
    >),
  } as Record<Name, FeatureDefinition>
  const FEATURE_KEYS = Object.keys(FEATURE_FLAGS) as Name[]
  const isFeatureName = (value: string): value is Name => Object.hasOwn(FEATURE_FLAGS, value)
  const featureNameSchema = z
    .string()
    .refine((value): value is Name => (FEATURES as readonly string[]).includes(value), {
      message: 'Unknown feature',
    })
  return { FEATURES, FEATURE_FLAGS, FEATURE_KEYS, isFeatureName, featureNameSchema }
}

/** What `buildFeatures` returns for a unit tuple. */
export type FeatureContractsFrom<U extends readonly ContractUnit[]> = ReturnType<
  typeof buildFeatures<U>
>
export type FeatureNameFrom<U extends readonly ContractUnit[]> =
  FeatureContractsFrom<U>['FEATURES'][number]

/** A feature key carried without checking it against an app's registry (a row, a log line). */
export const featureNameBaseSchema = z.string().min(1)

// ---- The registered app's closed set, for generic code -------------------------------------

/** The app's feature names; the core keys only when nothing is registered. */
export type FeatureName = FeatureNameFrom<RegisteredUnits>
