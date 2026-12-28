/**
 * Finding a thing by its name: every word typed is somewhere in it, and the closer the name is to
 * what was typed the earlier it comes. The words are matched literally (`%` and `_` are escaped).
 */
import { and, type SQL, sql } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import { containsPattern, prefixPattern } from '../db/internal/like'

/** What was typed, a word at a time; past eight they are ignored. */
export const wordsOf = (q: string) => q.trim().split(/\s+/).filter(Boolean).slice(0, 8)

/** Every word of `q` is in `text`. */
export function namesMatch(text: AnyPgColumn | SQL, q: string): SQL {
  return and(...wordsOf(q).map(w => sql`${text} ilike ${containsPattern(w)}`)) ?? sql`false`
}

/** Sort ascending: 0 the same, 1 starts with it, 2 a word starts with it, 3 anywhere. */
export function nameRank(text: AnyPgColumn | SQL, q: string): SQL<number> {
  const typed = q.trim()
  return sql<number>`case when lower(${text}) = lower(${typed}) then 0 when ${text} ilike ${prefixPattern(typed)} then 1 when ${text} ilike ${`% ${prefixPattern(typed)}`} then 2 else 3 end`
}

/** The same two rules for a name already in memory; null when it does not match. */
export function textRank(text: string, q: string): number | null {
  const name = text.toLowerCase()
  const typed = q.trim().toLowerCase()
  if (!typed || !wordsOf(typed).every(w => name.includes(w))) return null
  if (name === typed) return 0
  if (name.startsWith(typed)) return 1
  return name.includes(` ${typed}`) ? 2 : 3
}
