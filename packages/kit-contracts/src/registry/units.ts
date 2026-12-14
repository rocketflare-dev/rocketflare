/**
 * What the kit's contract builders read from a unit: the part of a plugin's or a domain's shared
 * half that opens one of the kit's closed sets (agent keys, job variants, CASL subjects, feature
 * keys, the `access.changed` roots). `SharedPlugin` (`../plugins/types.ts`) is assignable to it,
 * and so is the app's example-agents unit, which declares nothing but agent keys.
 *
 * This folder (`src/kit/`) is the kit's generic contract code: it imports zod, its own files and
 * leaf siblings, and never the app's unit lists (`units.ts`, `app.ts`, the plugin barrel, a plugin's
 * or a domain's tree). `packages/kit-testkit/checks/config/shared-imports.test.ts` checks it, and
 * `pnpm --filter ./packages/kit-contracts typecheck` compiles it alone.
 */
import type { ZodObject, ZodRawShape, ZodTypeAny } from 'zod'
import type { FeatureDefinition } from './features'

/**
 * One job envelope variant: a zod object whose `type` is the discriminant. Spelled as zod's own
 * discriminated-union option type, so a variant that would not compose into `jobInputSchema` is
 * rejected where the unit author is looking.
 */
export type JobVariant = ZodObject<{ type: ZodTypeAny } & ZodRawShape>

/** The fields of a unit the builders read. Every one is optional except the id. */
export interface ContractUnit {
  readonly id: string
  readonly agentKeys?: readonly string[]
  readonly jobs?: readonly JobVariant[]
  readonly subjects?: readonly string[]
  readonly features?: Readonly<Record<string, FeatureDefinition>>
  readonly realtimeRoots?: readonly string[]
}

/**
 * The value of an OPTIONAL unit field across a union of unit literals, skipping the units that do
 * not declare it.
 *
 * Why not `(typeof UNITS)[number]['agentKeys']`: the list holds `as const` LITERALS, and a literal
 * that omits an optional field genuinely has no such property — so the indexed access is a compile
 * error rather than `undefined`, and adding a unit with no agents would break the agent-key
 * derivation for every other unit. `Extract` narrows the union to the members that DO declare the
 * field first; with none, it is `never`, and `never` is exactly the empty contribution every one of
 * these derivations wants.
 */
export type DeclaredBy<P, K extends PropertyKey> =
  Extract<P, Record<K, unknown>> extends infer Declaring
    ? Declaring extends Record<K, unknown>
      ? Declaring[K]
      : never
    : never

/** Distributive `keyof`: over a union it is every member's keys, not only the ones they share. */
export type KeysOfEach<T> = T extends unknown ? keyof T : never
