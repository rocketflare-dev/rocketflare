/**
 * `validate(target, schema)`: `@hono/zod-validator` with a hook that throws
 * `ValidationError`, so a bad body/query/param becomes the shared 400 envelope
 * `{ error, statusCode: 400, code: 'validation_failed', details: issues }` through `onError`
 * instead of zod's raw `{ success: false, error }`. `error` names the failing fields, so a caller
 * that shows only the message (a toast, the CLI, a script) still learns what to fix; `details`
 * keeps every issue for a form that maps them onto its fields.
 *
 * Two wordings, chosen by the app (`VALIDATION_MESSAGES`, `coreConfig({ VALIDATION_MESSAGES })`):
 *
 * - `paths` (the default): `Invalid json: name: Too small…; email: Invalid email`, the first three
 *   by their code path, then `(+n more)`. Unchanged since 1.0: an API client or a plugin's test
 *   may match it.
 * - `fields`: `1 field is not valid — Email: Invalid email`, then `(and n more)`: how many failed,
 *   and the first by its field in words (`contacts.0.email` → "Email", `unitSellAmount` → "Unit
 *   sell amount"), for an app whose screens show the message as it comes.
 */
import { type Hook, zValidator } from '@hono/zod-validator'
import type { Context, Next, ValidationTargets } from 'hono'
import type { ZodSchema } from 'zod'
import { ValidationError } from './errors'
import type { AppEnv } from './types'

/** How a 400 `validation_failed` message is worded (`VALIDATION_MESSAGES`). */
export type ValidationMessages = 'paths' | 'fields'

/** An issue as far as the message reads one. */
interface PathIssue {
  path: readonly PropertyKey[]
  message: string
}

const NAMED_ISSUES = 3

/** `Invalid <target>: <path>: <message>; …` over the first few issues. */
function pathsMessage(target: string, issues: readonly PathIssue[]): string {
  const named = issues
    .slice(0, NAMED_ISSUES)
    .map(issue =>
      issue.path.length > 0
        ? `${issue.path.map(String).join('.')}: ${issue.message}`
        : issue.message
    )
  if (named.length === 0) return `Invalid ${target}`
  const more = issues.length > NAMED_ISSUES ? ` (+${issues.length - NAMED_ISSUES} more)` : ''
  return `Invalid ${target}: ${named.join('; ')}${more}`
}

/** What one invalid part of each target is called, singular and plural. */
const TARGET_NOUNS: Record<keyof ValidationTargets, [string, string]> = {
  json: ['field', 'fields'],
  form: ['field', 'fields'],
  query: ['query parameter', 'query parameters'],
  param: ['path parameter', 'path parameters'],
  header: ['header', 'headers'],
  cookie: ['cookie', 'cookies'],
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
function fieldsMessage(target: string, issues: readonly PathIssue[]): string {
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

/** The 400 message for `issues` of `target`, in the wording `style` names (`paths` by default). */
export function validationMessage(
  target: string,
  issues: readonly PathIssue[],
  style: ValidationMessages = 'paths'
): string {
  return style === 'fields' ? fieldsMessage(target, issues) : pathsMessage(target, issues)
}

const hook: Hook<unknown, AppEnv, string> = (result, c) => {
  if (!result.success) {
    // A router mounted without `configMiddleware` (a unit's own test) has no config: the default.
    const style = c.get('config')?.VALIDATION_MESSAGES
    throw new ValidationError(
      result.error.issues,
      validationMessage(result.target, result.error.issues, style)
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
