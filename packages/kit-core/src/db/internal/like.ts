/**
 * `LIKE` / `ILIKE` patterns built from input. `%` and `_` are pattern characters and `\` is
 * Postgres's default escape, so all three are escaped before the input is wrapped: a search for
 * `100%` then matches a percent sign, not "100 followed by anything". The pattern is still a bound
 * parameter — this is about the rows a search returns (and a pattern of wildcards scanning every
 * row), not about injection. Every pattern built from input goes through here.
 */

/** `q` with `\`, `%` and `_` escaped, for use inside a pattern. */
export function escapeLike(q: string): string {
  return q.replace(/[\\%_]/g, '\\$&')
}

/** `%q%`: the column contains `q`, literally. */
export function containsPattern(q: string): string {
  return `%${escapeLike(q)}%`
}

/** `q%`: the column starts with `q`, literally. */
export function prefixPattern(q: string): string {
  return `${escapeLike(q)}%`
}
