/**
 * The app's query families, merged once: the kit's (`./query-keys`), the app's own
 * (`createKitUi({ queryKeys })`) and every unit's (`UiPlugin.queryKeys`, `<id>:` roots), in that
 * order. A root is a family's first key element AND the `entity` a server nudge names, so two
 * sources declaring one root would share a cache: one's invalidation refetching the other's
 * screens, or one silently shadowing the other in the merge. The merge refuses it, naming both.
 *
 * The type is the intersection of what each source declares, read with `DeclaredBy` so that a
 * unit with no families contributes nothing, never an index signature (which would make every
 * root, declared or not, typecheck).
 */
import type { DeclaredBy } from '@rocketflare/kit-contracts/registry/units'
import { type KitQueryKeys, queryKeys as kitQueryKeys } from './query-keys'

/** Families by root: what `queryKeys` holds, and what the app or a unit adds. */
export type QueryFamilies = Readonly<Record<string, unknown>>

/**
 * The app's own families. Any root but the kit's: naming a kit root is a compile error here, and
 * the merge refuses it at assembly as well (a root built at runtime escapes the type).
 */
export type AppQueryKeys = QueryFamilies & { readonly [K in keyof KitQueryKeys]?: never }

/** `A | B | C` → `A & B & C`. Distributes over the union, then collapses it by inference. */
type UnionToIntersection<U> = (U extends unknown ? (u: U) => void : never) extends (
  i: infer I
) => void
  ? I
  : never

/** Every family the units declare, as one type; `unknown` (no contribution) when none does. */
export type UnitQueryKeys<U extends readonly unknown[]> =
  UnionToIntersection<NonNullable<DeclaredBy<U[number], 'queryKeys'>>> extends infer I
    ? [I] extends [never]
      ? unknown
      : I
    : never

/** `kitUi.queryKeys`: the kit's families, the app's (`A`) and the units' (`U`). */
export type MergedQueryKeys<A, U extends readonly unknown[]> = KitQueryKeys & A & UnitQueryKeys<U>

/** One source of families, with the name a collision is reported under. */
export interface QueryKeySource {
  readonly name: string
  readonly families: QueryFamilies | undefined
}

/** Two sources declaring one root. */
export class QueryKeyRootCollisionError extends Error {
  constructor(
    readonly root: string,
    readonly first: string,
    readonly second: string
  ) {
    super(
      `The query-key root '${root}' is declared by ${first} and by ${second}. A root is one ` +
        'family and one realtime entity: rename one of them (a unit’s roots start with `<id>:`).'
    )
    this.name = 'QueryKeyRootCollisionError'
  }
}

/** The kit's families, then each source's in order, as one read-only object. */
export function mergeQueryKeys(sources: readonly QueryKeySource[]): QueryFamilies {
  const owners = new Map<string, string>()
  const merged: Record<string, unknown> = {}
  for (const { name, families } of [{ name: 'the kit', families: kitQueryKeys }, ...sources]) {
    for (const [root, family] of Object.entries(families ?? {})) {
      const first = owners.get(root)
      if (first !== undefined) throw new QueryKeyRootCollisionError(root, first, name)
      owners.set(root, name)
      merged[root] = family
    }
  }
  return Object.freeze(merged)
}
