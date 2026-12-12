/**
 * `validate(target, schema)`: `@hono/zod-validator` with a hook that throws
 * `ValidationError`, so a bad body/query/param becomes the shared 400 envelope
 * `{ error, statusCode: 400, code: 'validation_failed', details: issues }` through `onError`
 * instead of zod's raw `{ success: false, error }`.
 *
 * **The message says what failed, in words.** It counts what failed and names the first issue's
 * field by name, not by its code path — `contacts.0.email` → "Email", `unitSellAmount` → "Unit sell
 * amount" — so the line reads `1 field is not valid — Email: Enter a valid email address`, then
 * `(and n more)`. A client that shows only the message (a toast, the CLI, a script) still says which
 * field to fix; `details` keeps every issue for a form that maps them onto its fields.
 */
import { type Hook, zValidator } from '@hono/zod-validator'
import type { Context, Next, ValidationTargets } from 'hono'
import type { ZodSchema } from 'zod'
import { ValidationError } from './errors'
import type { AppEnv } from './types'

/** What one invalid part of each target is called, singular and plural. */
const TARGET_NOUNS: Record<keyof ValidationTargets, [string, string]> = {
  json: ['field', 'fields'],
  form: ['field', 'fields'],
  query: ['query parameter', 'query parameters'],
  param: ['path parameter', 'path parameters'],
  header: ['header', 'headers'],
  cookie: ['cookie', 'cookies'],
}

/** An issue as far as the message reads one. */
interface PathIssue {
  path: readonly PropertyKey[]
  message: string
}

const pathOf = (issue: PathIssue) => issue.path.map(String).join('.')

/**
 * The field a path names, in words: its last segment that is a name rather than an index,
 * camelCase and snake_case split, in sentence case — `contacts.0.email` → "Email",
 * `unitSellAmount` → "Unit sell amount". Null for a path with no name in it (the body itself).
 */
export function fieldLabel(path: readonly PropertyKey[]): string | null {
  const key = [...path]
    .reverse()
    .find((segment): segment is string => typeof segment === 'string' && !/^\d+$/.test(segment))
  const words = key
    ?.replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/[_\s-]+/g, ' ')
    .trim()
    .toLowerCase()
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : null
}

/** "2 fields are not valid — Title: String must contain … (and 1 more)". */
export function validationMessage(target: string, issues: readonly PathIssue[]): string {
  const [one, many] = TARGET_NOUNS[target as keyof ValidationTargets] ?? ['value', 'values']
  const [first] = issues
  if (!first) return `Some ${many} are not valid`
  // Counted by path: one field can fail two ways, and that is still one thing to fix.
  const count = new Set(issues.map(pathOf)).size
  const what = count === 1 ? `1 ${one} is not valid` : `${count} ${many} are not valid`
  const label = fieldLabel(first.path)
  const where = label ? `${label}: ` : ''
  const more = issues.length > 1 ? ` (and ${issues.length - 1} more)` : ''
  return `${what} — ${where}${first.message}${more}`
}

const hook: Hook<unknown, AppEnv, string> = result => {
  if (!result.success) {
    throw new ValidationError(
      result.error.issues,
      validationMessage(result.target, result.error.issues)
    )
  }
}

export function validate<T extends ZodSchema, Target extends keyof ValidationTargets>(
  target: Target,
  schema: T
) {
  return zValidator<T, Target, AppEnv, string, typeof hook>(target, schema, hook)
}

/**
 * `validate(target, schema)` with the schema built for THIS request: a contract that embeds the
 * app's own set (its roles, read from the request's role matrix) is a function of what the
 * request carries, never of an import.
 */
export function validateFor<T extends ZodSchema, Target extends keyof ValidationTargets>(
  target: Target,
  schemaOf: (c: Context<AppEnv>) => T
): ReturnType<typeof validate<T, Target>> {
  return (async (c: Context<AppEnv>, next: Next) =>
    validate(target, schemaOf(c))(c, next)) as unknown as ReturnType<typeof validate<T, Target>>
}
