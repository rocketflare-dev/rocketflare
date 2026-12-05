/**
 * Page-based pagination glue: `paginationQuerySchema` → `{ limit, offset }`, and
 * `paginated(items, total, query)` → `{ items, pagination }` per
 * `@rocketflare/kit-contracts/pagination`.
 */
import { type PaginationQuery, paginationMeta } from '@rocketflare/kit-contracts/pagination'

export function pageWindow(query: PaginationQuery): { limit: number; offset: number } {
  return { limit: query.pageSize, offset: (query.page - 1) * query.pageSize }
}

export function paginated<T>(items: T[], total: number, query: PaginationQuery) {
  return { items, pagination: paginationMeta(query.page, query.pageSize, total) }
}

/** `count(*)` arrives as a string or bigint from Postgres; normalise. */
export function asCount(value: unknown): number {
  return typeof value === 'number' ? value : Number(value ?? 0)
}
