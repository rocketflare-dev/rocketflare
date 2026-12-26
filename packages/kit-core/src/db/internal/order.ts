/**
 * Newest first, in the order the kit's `.desc()` indexes are in. Drizzle declares `column.desc()` in an
 * index as `DESC NULLS LAST`, and a query's plain `desc(column)` means `DESC NULLS FIRST`: Postgres does
 * not match the two, even on a NOT NULL column, so the first page of a list read and sorted every row
 * the organisation has. A list sorted by such an index orders by `newestFirst(column)`. A plain index
 * (no `.desc()`) serves a plain `desc(column)`, read backwards.
 */
import { type AnyColumn, type SQL, sql } from 'drizzle-orm'

/** `column DESC NULLS LAST`: what an index declared with `column.desc()` is sorted by. */
export function newestFirst(column: AnyColumn): SQL {
  return sql`${column} desc nulls last`
}
