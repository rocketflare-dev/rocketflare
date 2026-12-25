/**
 * The config builder: each kit package declares a SLICE of the Worker's config (its keys, and the
 * cross-key checks over them), and the app composes the slices in its own `src/config.ts` into one
 * schema and one `loadConfig(env)`.
 *
 * **The type is inferred per slice, then intersected.** Merging the zod SHAPES first and inferring
 * once widens the result to an index signature (every key `any`), which is what the single-schema
 * `config.ts` cast around. `ConfigOf<slices>` infers each slice's object type alone and intersects
 * them, so every key keeps its own type and no index signature appears.
 *
 * At run time the slices' shapes are merged into ONE object schema, in the order given, then the
 * units' `config` shapes (a plugin's or a domain's `[vars]`: validated with everything else, but not
 * typed: a unit reads its own keys through its own shape). Then ONE refinement runs every slice's
 * `refine` in order, over the whole parsed config, and only when every key parsed (zod runs no
 * refinement over an object with an invalid key).
 *
 * Only vars and secrets live here; bindings stay on the env. Nothing reads `process.env`: the
 * source is the env object the runtime hands the entry point.
 */
import { z } from 'zod'

/**
 * How a var of the app's own slice reads a string: `blankAsUnset(schema)` (a `KEY=` line from
 * `.dev.vars` is unset, not ''), `optionalBoolean(fallback)` (`false`/`0`/`no`/`off` are false,
 * blank is the fallback). The same helpers the kit's slices use.
 */
export { blankAsUnset, optionalBoolean } from './internal/vars'

/** A package's share of the config: its keys, and an optional check across them. */
export interface ConfigSlice<S extends z.ZodRawShape = z.ZodRawShape> {
  readonly shape: S
  /**
   * Cross-key checks, given the whole parsed config (typed as this slice's keys: the others are
   * present too). Add an issue with `ctx.addIssue`; never throw.
   */
  // biome-ignore lint/suspicious/noExplicitAny: a slice list holds each slice's own typed refine
  readonly refine?: (cfg: any, ctx: z.RefinementCtx) => void
}

/**
 * What one slice's keys parse to. A slice with no keys (an app that adds none yet) is `object`: zod
 * infers an empty shape as an index signature of `never`, which would refuse every other key.
 */
export type SliceConfig<S extends ConfigSlice> = [keyof S['shape']] extends [never]
  ? object
  : z.output<z.ZodObject<S['shape']>>

type UnionToIntersection<U> = (U extends unknown ? (u: U) => void : never) extends (
  i: infer I
) => void
  ? I
  : never

/** Flatten an intersection into one object type: the same members, read as one interface. */
type Simplify<T> = { [K in keyof T]: T[K] } & {}

/** The config a list of slices parses to: each slice inferred alone, then intersected. */
export type ConfigOf<L extends readonly ConfigSlice[]> = Simplify<
  UnionToIntersection<{ [I in keyof L]: SliceConfig<L[I]> }[number]>
>

/** Declare a slice: its shape, and a refinement typed by that shape. */
export function configSlice<const S extends z.ZodRawShape>(
  shape: S,
  refine?: (cfg: z.output<z.ZodObject<S>>, ctx: z.RefinementCtx) => void
): ConfigSlice<S> {
  return refine ? { shape, refine } : { shape }
}

/** Thrown by `loadConfig`; the message lists every missing/invalid key. */
export class ConfigError extends Error {
  constructor(public readonly issues: z.ZodIssue[]) {
    const details = issues.map(issue => `  - ${issue.path.join('.')}: ${issue.message}`).join('\n')
    super(`Invalid environment configuration:\n${details}`)
    this.name = 'ConfigError'
  }
}

/** Of each loaded config, the keys its env gave a value. */
const givenKeys = new WeakMap<object, ReadonlySet<string>>()

/**
 * Whether the env gave `key` a value, rather than its default filling it: for a permission that a
 * forgotten var must not grant (`APP_ENV` reads `development` when missing). False for a config that
 * `loadConfig` did not return, a copy of one included.
 */
export function isGiven(cfg: object, key: string): boolean {
  return givenKeys.get(cfg)?.has(key) ?? false
}

/** Two slices declaring one key: a kit or app mistake, refused when the config is built. */
export class ConfigSliceCollisionError extends Error {
  constructor(public readonly key: string) {
    super(`Config key ${key} is declared by two slices`)
    this.name = 'ConfigSliceCollisionError'
  }
}

export interface BuildConfigInput<L extends readonly ConfigSlice[]> {
  /** The kit's slices, lowest package first, then the app's own. */
  readonly slices: L
  /**
   * The units' shared halves: each plugin's and domain's `config` shape joins the schema after the
   * slices (a unit's key of the same name as a slice's replaces it, as it always has).
   */
  readonly units: readonly { readonly config?: z.ZodRawShape }[]
}

export interface BuiltConfig<C> {
  /** The composed schema. */
  readonly schema: z.ZodType<C>
  /**
   * Validate an env, memoised on the env OBJECT, not its contents: in production `env` is one
   * object for the life of the isolate, so this parses once; in `wrangler dev` a .dev.vars edit
   * yields a new object and re-validates. Failures are not cached, so every caller sees the same
   * error.
   */
  loadConfig(env: unknown): C
}

/** Compose slices and units into one schema and its memoised loader. */
export function buildConfig<const L extends readonly ConfigSlice[]>(
  input: BuildConfigInput<L>
): BuiltConfig<ConfigOf<L>> {
  const shape: z.ZodRawShape = {}
  for (const slice of input.slices) {
    for (const key of Object.keys(slice.shape)) {
      if (key in shape) throw new ConfigSliceCollisionError(key)
    }
    Object.assign(shape, slice.shape)
  }
  Object.assign(shape, ...input.units.map(u => u.config ?? {}))
  const refinements = input.slices.flatMap(s => (s.refine ? [s.refine] : []))
  const schema = z.object(shape).superRefine((cfg, ctx) => {
    for (const refine of refinements) refine(cfg, ctx)
  }) as unknown as z.ZodType<ConfigOf<L>>

  const cache = new WeakMap<object, ConfigOf<L>>()
  return {
    schema,
    loadConfig(env: unknown): ConfigOf<L> {
      const key = typeof env === 'object' && env !== null ? env : undefined
      if (key) {
        const hit = cache.get(key)
        if (hit) return hit
      }
      const result = schema.safeParse(env ?? {})
      if (!result.success) throw new ConfigError(result.error.issues)
      const given = Object.entries(env ?? {}).filter(([, value]) => value !== undefined)
      givenKeys.set(result.data as object, new Set(given.map(([name]) => name)))
      if (key) cache.set(key, result.data)
      return result.data
    },
  }
}
