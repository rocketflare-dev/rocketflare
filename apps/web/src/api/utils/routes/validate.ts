/**
 * `validate(target, schema)`: `@hono/zod-validator` with a hook that throws
 * `ValidationError`, so a bad body/query/param becomes the shared 400 envelope
 * `{ error, statusCode: 400, code: 'validation_failed', details: issues }` through `onError`
 * instead of zod's raw `{ success: false, error }`.
 */
import { type Hook, zValidator } from '@hono/zod-validator'
import type { Context, Next, ValidationTargets } from 'hono'
import type { ZodSchema } from 'zod'
import type { AppEnv } from '../../types'
import { ValidationError } from '../core/errors'

const hook: Hook<unknown, AppEnv, string> = result => {
  if (!result.success) {
    throw new ValidationError(result.error.issues, `Invalid ${result.target}`)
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
