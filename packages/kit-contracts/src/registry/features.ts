/**
 * Feature flags, the generic half: what a flag IS (`FeatureDefinition`, its states and rollout
 * units), the kit's own flags, `featureBucket`, the evaluator over a registry it is HANDED
 * (`evaluateFlagIn` / `evaluateFeaturesIn`), and two builders. `buildFeatures(units)` merges every
 * unit's flags in and answers the composed registry and `featureNameSchema`
 * (`packages/shared/src/permissions.ts` calls it for `FEATURES`); `buildFeatureContracts(units)`
 * adds every contract that embeds `featureNameSchema` and the evaluator bound to that registry
 * (`packages/shared/src/features.ts` calls it).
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
  /**
   * Where the platform has it on, an organisation's own admins may turn it off for their
   * organisation, and on again, from the settings page that explains it. Off in Admin is off: the
   * organisation cannot turn it on, and its page does not show.
   */
  organisationMayOptOut?: boolean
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
  'integrations',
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
      'Costs one model call per document section, metered as knowledge.extraction. An ' +
      "organisation's admins may turn it off in Settings → Facts.",
    defaultState: 'off',
    defaultRolloutUnit: 'tenant',
    environmentGated: false,
    organisationMayOptOut: true,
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
   * The MCP server and its settings page. ON for every tenant unless a global admin narrows the
   * rollout; each organisation's admins still turn it on for themselves.
   */
  mcp: {
    label: 'MCP server',
    description:
      'Lets members connect AI clients (Claude, ChatGPT) to the workspace at /mcp, with the ' +
      "tools the organisation's admins expose, acting with each member's own permissions.",
    defaultState: 'on',
    defaultRolloutUnit: 'tenant',
    environmentGated: false,
  },
  /**
   * Integrations (`kit:integrations`): connecting the organisation, or each person, to outside
   * services; the Settings → Integrations and My connections pages, and the tools a connection
   * gives agents. ON for every tenant unless a global admin narrows the rollout; each
   * organisation's admins still turn each integration, and AI tool connections, on.
   */
  integrations: {
    label: 'Integrations',
    description:
      'Lets admins connect the workspace, and members their own accounts, to outside services, ' +
      'and gives agents the tools those connections allow, acting with the connecting ' +
      "person's or the organisation's credential.",
    defaultState: 'on',
    defaultRolloutUnit: 'tenant',
    environmentGated: false,
  },
} satisfies Record<CoreFeatureName, FeatureDefinition>

/** The feature keys the given units declare (the keys of their `features` records). */
type UnitFeatureName<U extends readonly ContractUnit[]> = Extract<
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

/** What `buildFeatures` returns for a unit tuple: the merged registry, its keys and their schema. */
type FeatureRegistryFrom<U extends readonly ContractUnit[]> = ReturnType<typeof buildFeatures<U>>
export type FeatureNameFrom<U extends readonly ContractUnit[]> =
  FeatureRegistryFrom<U>['FEATURES'][number]

/** A feature key carried without checking it against an app's registry (a row, a log line). */
const featureNameBaseSchema = z.string().min(1)

// ---- The bucket ---------------------------------------------------------------------------------

/**
 * FNV-1a 32-bit over `"<key>:<unitId>"`, reduced to 0..99.
 *
 * **This is a wire format.** Changing the hash, the separator or the modulus reshuffles every live
 * rollout — tenants already inside one would fall out of it. Treat it as frozen;
 * `packages/kit-core/tests/config/features.test.ts` pins golden vectors for exactly that reason.
 *
 * Three properties the rest of the design leans on:
 *
 *   - MONOTONIC. The bucket depends only on `(key, unitId)` — never on the percentage — and the
 *     test is `bucket < rolloutPercent`. So raising the percentage only ever ADDS units; nobody is
 *     ever dropped from a rollout that grows. This is the whole reason the percentage is not part
 *     of the hashed string, and why it must never be.
 *   - INDEPENDENT ACROSS FLAGS. `key` is in the string, so flag A's 10% cohort is uncorrelated with
 *     flag B's. Hashing the unit id alone would inflict every early rollout on the same unlucky few.
 *   - The modulo bias is real and negligible: 2^32 % 100 = 96, so buckets 0..95 are favoured by
 *     ~2.3e-8 relative. Not worth "fixing" — a different hash would silently reshuffle production.
 */
export function featureBucket(key: string, unitId: string): number {
  let hash = 0x811c9dc5
  const input = `${key}:${unitId}`
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    // `Math.imul` keeps the 32-bit multiply exact; `>>> 0` returns it to unsigned each round.
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash % 100
}

// ---- Evaluation ---------------------------------------------------------------------------------

/** Who decided an override: a global admin (`/admin`), or the organisation's own admins. */
export const FEATURE_OVERRIDE_SOURCES = ['platform', 'organisation'] as const
const featureOverrideSourceSchema = z.enum(FEATURE_OVERRIDE_SOURCES)
export type FeatureOverrideSource = z.infer<typeof featureOverrideSourceSchema>

/** A flag's stored state, without its key: the platform row plus this tenant's override. */
const featureFlagEvaluationFields = {
  state: featureFlagStateSchema,
  rolloutPercent: z.number().int().min(0).max(100),
  rolloutUnit: featureRolloutUnitSchema,
  /** `null` = no override row; the platform state decides. */
  override: z.boolean().nullable(),
  /** Whose override it is. The evaluator does not ask: an organisation's own is only ever off. */
  overrideSource: featureOverrideSourceSchema.nullish(),
}

/**
 * One flag's stored state with its key CARRIED, not checked — what the evaluator reads. The app's
 * `featureFlagEvaluationSchema` (built by `buildFeatureContracts`) is the same row over the closed
 * key set.
 */
const featureFlagEvaluationBaseSchema = z.object({
  key: featureNameBaseSchema,
  ...featureFlagEvaluationFields,
})
export type FeatureFlagEvaluationBase = z.infer<typeof featureFlagEvaluationBaseSchema>

/** Who is asking. Either id may be absent — a session with no membership, or an unauthenticated read. */
export interface FeatureEvaluationContext {
  tenantId: string | null
  userId: string | null
  /** Keys this deployment permits at all (`FEATURES_ENABLED`). Only consulted for gated flags. */
  environmentEnabled: readonly string[]
  /**
   * Keys this deployment turns off for everyone (`FEATURES_DISABLED`), gated or not, whatever the
   * rollout or an override says. Absent means none.
   */
  environmentDisabled?: readonly string[]
  /**
   * The person's role runs ahead of rollout (`RoleContractOptions.aheadOfRollout`): a flag the
   * deployment ships and the organisation has not overridden is on for them whatever its state,
   * percentage or default. Absent means no.
   */
  aheadOfRollout?: boolean
}

/** The unit a percentage rollout counts; `null` means the rollout cannot apply and answers false. */
function unitIdFor(unit: FeatureRolloutUnit, ctx: FeatureEvaluationContext): string | null {
  return unit === 'user' ? ctx.userId : ctx.tenantId
}

/**
 * Is `key` on for this request, in the flag registry `flags`? `row` is the stored state, or `null`
 * when nothing has been saved. Every branch fails closed, so an unknown or half-configured flag is
 * off rather than exposed.
 *
 * The ONE implementation of the precedence; an app calls the `evaluateFlag` its
 * `buildFeatureContracts` call bound to its own registry. Two layers, in this order, because they
 * answer two different questions:
 *
 *   1. ENVIRONMENT — does this surface exist in this deployment at all? A `[vars]` decision
 *      (`FEATURES_DISABLED`, then `FEATURES_ENABLED`), fail-closed, no database. This is what lets half-built code be
 *      released to production dark, and it is settled before any row is read.
 *   2. ROLLOUT — among deployments where it exists, which tenants (or users) have it yet? A
 *      database decision a global admin drives from `/admin`: on, off, or a percentage.
 *
 * The composition is total and is written once, here:
 *
 *   key in FEATURES_DISABLED                         -> false          (layer 1 wins outright)
 *   environmentGated && key not in FEATURES_ENABLED  -> false          (layer 1 wins outright)
 *   a tenant override row exists                     -> override.enabled
 *   state 'on' / 'off'                               -> true / false
 *   state 'rollout'                                  -> bucket(key, unitId) < rolloutPercent
 *   no row at all                                    -> the registry default
 *
 * The override beats the rollout because that is what it is FOR: the design-partner allow-list and
 * the "this customer must never get it" block-list. Its `enabled` column is the decision and the
 * row's presence is merely the exception — the same "a column, not the presence of rows" rule that
 * `visibility` follows in the schema helpers.
 */
export function evaluateFlagIn<Name extends string>(
  flags: Readonly<Record<Name, FeatureDefinition>>,
  key: Name,
  row: FeatureFlagEvaluationBase | null,
  ctx: FeatureEvaluationContext
): boolean {
  const definition: FeatureDefinition | undefined = flags[key]
  if (!definition) return false
  // Layer 1. An environment that turned it off, or has not opted in, never reaches the database.
  if (ctx.environmentDisabled?.includes(key)) return false
  if (definition.environmentGated && !ctx.environmentEnabled.includes(key)) return false
  // Layer 2. The organisation's override first: the one decision about ONE organisation, which
  // outranks a role the organisation gives its own people.
  if (row && row.override !== null) return row.override
  // The cohort runs ahead of the rollout: of `off`, any percentage and an `off` default.
  if (ctx.aheadOfRollout) return true
  if (!row) return definition.defaultState === 'on'
  if (row.state === 'on') return true
  if (row.state === 'off') return false
  const unitId = unitIdFor(row.rolloutUnit, ctx)
  if (!unitId) return false
  return featureBucket(key, unitId) < row.rolloutPercent
}

/** Every feature of `flags` on for this request, in the registry's key order. */
export function evaluateFeaturesIn<Name extends string>(
  flags: Readonly<Record<Name, FeatureDefinition>>,
  rows: readonly FeatureFlagEvaluationBase[],
  ctx: FeatureEvaluationContext
): Name[] {
  const byKey = new Map(rows.map(row => [row.key, row]))
  const on: Name[] = []
  for (const key in flags) if (evaluateFlagIn(flags, key, byKey.get(key) ?? null, ctx)) on.push(key)
  return on
}

// ---- API contracts ------------------------------------------------------------------------------

export const updateFeatureFlagRequestSchema = z
  .object({
    state: featureFlagStateSchema,
    rolloutPercent: z.number().int().min(0).max(100),
    rolloutUnit: featureRolloutUnitSchema,
  })
  .partial()
  .refine(body => Object.keys(body).length > 0, { message: 'Nothing to update' })
export type UpdateFeatureFlagRequest = z.infer<typeof updateFeatureFlagRequestSchema>

export const setTenantOverrideRequestSchema = z.object({ enabled: z.boolean() })
export type SetTenantOverrideRequest = z.infer<typeof setTenantOverrideRequestSchema>

// ---- The contracts that embed the closed key set ---------------------------------------------

/**
 * Everything `buildFeatures` answers, plus every contract that embeds `featureNameSchema` and the
 * evaluator bound to this registry: `evaluateFlag(key, row, ctx)` and `evaluateFeatures(rows, ctx)`
 * (in `FEATURE_KEYS` order, so tests can compare arrays).
 *
 * Each embedded schema validates the CLOSED set, as it always has: `/admin` naming a flag this
 * deployment does not have is refused, and a response parses to `FeatureName`, not `string`.
 */
export function buildFeatureContracts<const U extends readonly ContractUnit[]>(units: U) {
  const registry = buildFeatures(units)
  const { FEATURE_FLAGS, featureNameSchema } = registry
  type Name = FeatureNameFrom<U>

  /** One flag's stored state as the auth path reads it: the platform row plus this tenant's override. */
  const featureFlagEvaluationSchema = z.object({
    key: featureNameSchema,
    ...featureFlagEvaluationFields,
  })
  type Evaluation = z.infer<typeof featureFlagEvaluationSchema>

  /** Is `key` on for this request? `row` is the stored state, or `null` when nothing was saved. */
  const evaluateFlag = (
    key: Name,
    row: Evaluation | null,
    ctx: FeatureEvaluationContext
  ): boolean => evaluateFlagIn(FEATURE_FLAGS, key, row, ctx)

  /** Every feature on for this request, in `FEATURE_KEYS` order so tests can compare arrays. */
  const evaluateFeatures = (rows: readonly Evaluation[], ctx: FeatureEvaluationContext): Name[] =>
    evaluateFeaturesIn(FEATURE_FLAGS, rows, ctx)

  /** One flag as `/admin` sees it: the registry, the stored state, and how many tenants override it. */
  const featureFlagSchema = z.object({
    key: featureNameSchema,
    label: z.string(),
    description: z.string(),
    state: featureFlagStateSchema,
    rolloutPercent: z.number().int().min(0).max(100),
    rolloutUnit: featureRolloutUnitSchema,
    environmentGated: z.boolean(),
    /** False when `environmentGated` and this deployment does not list the key — off for everyone. */
    availableInEnvironment: z.boolean(),
    overrideCount: z.number().int().min(0),
    updatedAt: z.coerce.date().nullable(),
  })

  const featureFlagListResponseSchema = z.object({ items: z.array(featureFlagSchema) })

  const tenantFeatureOverrideSchema = z.object({
    tenantId: z.string().uuid(),
    tenantName: z.string(),
    flagKey: featureNameSchema,
    enabled: z.boolean(),
    source: featureOverrideSourceSchema.default('platform'),
    updatedAt: z.coerce.date(),
  })

  const tenantFeatureOverrideListResponseSchema = z.object({
    items: z.array(tenantFeatureOverrideSchema),
  })

  /** `GET /api/features` — what the active tenant actually has, for the CLI and for debugging. */
  const effectiveFeatureSchema = z.object({
    key: featureNameSchema,
    label: z.string(),
    enabled: z.boolean(),
  })

  const effectiveFeaturesResponseSchema = z.object({
    features: z.array(featureNameSchema),
    items: z.array(effectiveFeatureSchema),
  })

  return {
    ...registry,
    featureFlagEvaluationSchema,
    evaluateFlag,
    evaluateFeatures,
    featureFlagSchema,
    featureFlagListResponseSchema,
    tenantFeatureOverrideSchema,
    tenantFeatureOverrideListResponseSchema,
    effectiveFeatureSchema,
    effectiveFeaturesResponseSchema,
  }
}

/** What `buildFeatureContracts` returns for a unit tuple. */
type FeatureContractsFrom<U extends readonly ContractUnit[]> = ReturnType<
  typeof buildFeatureContracts<U>
>

// ---- The registered app's closed set, for generic code -------------------------------------
//
// The core keys only when nothing is registered. Generic code is handed the composed SCHEMAS and
// the bound evaluator by its host, never imports the app's.

/** The app's feature names; the core keys only when nothing is registered. */
export type FeatureName = FeatureNameFrom<RegisteredUnits>

type Registered = FeatureContractsFrom<RegisteredUnits>
export type FeatureFlagEvaluation = z.infer<Registered['featureFlagEvaluationSchema']>
export type FeatureFlag = z.infer<Registered['featureFlagSchema']>
export type TenantFeatureOverride = z.infer<Registered['tenantFeatureOverrideSchema']>
export type EffectiveFeaturesResponse = z.infer<Registered['effectiveFeaturesResponseSchema']>
