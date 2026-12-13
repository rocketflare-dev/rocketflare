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
import { type ValidationMessages, validationMessage } from './internal/validation-message'
import type { AppEnv } from './types'

export type { ValidationMessages }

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
