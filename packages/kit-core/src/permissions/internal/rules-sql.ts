/**
 * The role matrix's conditions as SQL: the rows an ability lets its holder act on, derived from
 * the SAME rules an instance check reads (`abilityToQuery`, `permissions/conditions.ts`), so a list
 * returns exactly the rows `can(action, subject(type, row))` would allow — filtered in the query,
 * never in memory. ANDed with the tenant predicate and never replacing it.
 *
 * `undefined` = every row (an unconditional rule: the caller adds nothing); `false` (as SQL) = no
 * row. A condition with no translation throws `UntranslatableConditionError` — it cannot reach
 * here, because the matrix check translates every condition at startup and refuses that one.
 */
import type { Actions, AppAbility } from '@rocketflare/kit-contracts/registry/permissions'
import type { ShapedSubjectType, SubjectShapes } from '@rocketflare/kit-contracts/registry/subjects'
import {
  and,
  type Column,
  eq,
  inArray,
  isNotNull,
  isNull,
  not,
  notInArray,
  or,
  type SQL,
  sql,
} from 'drizzle-orm'
import { abilityToQuery, type QueryEmitter } from '../conditions'

/** The column each declared field of a subject is stored in. */
export type SubjectColumns<S extends ShapedSubjectType> = {
  readonly [F in keyof SubjectShapes[S]]: Column
}

const ALL = Symbol('all rows')
const NONE = Symbol('no rows')
type Q = SQL | typeof ALL | typeof NONE

const asSql = (q: Q): SQL => (q === ALL ? sql`true` : q === NONE ? sql`false` : q)

function emitterFor(columns: Readonly<Record<string, Column>>): QueryEmitter<Q> {
  const col = (field: string) => {
    const c = columns[field]
    if (!c) throw new Error(`rulesToSql: no column for ${field}`)
    return c
  }
  const split = (values: readonly (string | null)[]) => ({
    present: values.filter((v): v is string => v !== null),
    hasNull: values.includes(null),
  })
  return {
    all: () => ALL,
    none: () => NONE,
    eq: (f, v) => (v === null ? isNull(col(f)) : eq(col(f), v)),
    ne: (f, v) => (v === null ? isNotNull(col(f)) : sql`${col(f)} is distinct from ${v}`),
    in: (f, values) => {
      const { present, hasNull } = split(values)
      const parts: SQL[] = []
      if (present.length) parts.push(inArray(col(f), present))
      if (hasNull) parts.push(isNull(col(f)))
      if (parts.length === 0) return NONE
      return parts.length === 1 ? (parts[0] as SQL) : (or(...parts) as SQL)
    },
    nin: (f, values) => {
      const { present, hasNull } = split(values)
      // CASL: a NULL is outside any list that does not hold NULL.
      if (hasNull) {
        return present.length
          ? (and(notInArray(col(f), present), isNotNull(col(f))) as SQL)
          : isNotNull(col(f))
      }
      return present.length ? (or(notInArray(col(f), present), isNull(col(f))) as SQL) : ALL
    },
    and: parts => {
      if (parts.includes(NONE)) return NONE
      const kept = parts.filter((p): p is SQL => p !== ALL)
      if (kept.length === 0) return ALL
      return kept.length === 1 ? (kept[0] as SQL) : (and(...kept) as SQL)
    },
    or: parts => {
      if (parts.includes(ALL)) return ALL
      const kept = parts.filter((p): p is SQL => p !== NONE)
      if (kept.length === 0) return NONE
      return kept.length === 1 ? (kept[0] as SQL) : (or(...kept) as SQL)
    },
    not: part => (part === ALL ? NONE : part === NONE ? ALL : not(part)),
  }
}

/**
 * The rows of `subject` that `ability` lets its holder `action`, as a WHERE fragment over
 * `columns`: `undefined` for every row, SQL `false` for none, else the translated conditions.
 */
export function rulesToSql<S extends ShapedSubjectType>(
  ability: Pick<AppAbility, 'rulesFor' | 'rules'>,
  action: Actions,
  subject: S,
  columns: SubjectColumns<S>
): SQL | undefined {
  const q = abilityToQuery(
    ability,
    action,
    subject,
    emitterFor(columns as Readonly<Record<string, Column>>)
  )
  return q === ALL ? undefined : asSql(q)
}
