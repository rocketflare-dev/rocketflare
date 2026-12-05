/**
 * How a var is read: the zod building blocks every package's config slice declares its keys with.
 * `[vars]` and secrets arrive as strings, and `wrangler dev` passes a `KEY=` line from `.dev.vars`
 * as an empty string, so each helper says what blank means for its kind of value.
 */
import { z } from 'zod'

/** `wrangler dev` passes `KEY=` lines from .dev.vars as empty strings; treat those as unset. */
export const blankAsUnset = <T extends z.ZodType>(schema: T) =>
  z.preprocess(
    value => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    schema.optional()
  )

export const optionalString = blankAsUnset(z.string().min(1))

export const optionalSecret = (min: number) => blankAsUnset(z.string().min(min))

/** A blank-or-absent enum var, for the ones whose ABSENCE means something (auto-detect). */
export const optionalEnum = <const T extends readonly [string, ...string[]]>(values: T) =>
  blankAsUnset(z.enum(values as unknown as [T[number], ...T[number][]]))

/** `[vars]` arrive as strings; blank means "use the default", never 0. */
export const optionalPositiveInt = (fallback: number) =>
  z.preprocess(
    value =>
      value === undefined || value === null || String(value).trim() === '' ? fallback : value,
    z.coerce.number().int().positive()
  )

/** A cap that is OFF unless set: blank or absent → undefined, never 0 (budgets). */
export const optionalCap = (kind: 'int' | 'number') =>
  z.preprocess(
    value =>
      value === undefined || value === null || String(value).trim() === '' ? undefined : value,
    (kind === 'int' ? z.coerce.number().int() : z.coerce.number()).positive().optional()
  )

/** `[vars]` arrive as strings: `"false"` / `"0"` / `"no"` are false, blank is the default. */
export const optionalBoolean = (fallback: boolean) =>
  z.preprocess(value => {
    if (value === undefined || value === null || String(value).trim() === '') return fallback
    if (typeof value === 'boolean') return value
    return !['false', '0', 'no', 'off'].includes(String(value).trim().toLowerCase())
  }, z.boolean())

/**
 * A comma-separated list of lowercase identifiers (feature keys). `csvList` below coerces to email
 * addresses, which is right for `BOOTSTRAP_ADMIN_EMAILS` and wrong for anything else.
 */
export const csvKeys = z.preprocess(
  value =>
    typeof value === 'string'
      ? value
          .split(',')
          .map(s => s.trim().toLowerCase())
          .filter(Boolean)
      : (value ?? []),
  z.array(z.string())
)

export const csvList = z.preprocess(
  value =>
    typeof value === 'string'
      ? value
          .split(',')
          .map(s => s.trim().toLowerCase())
          .filter(Boolean)
      : (value ?? []),
  z.array(z.string().email())
)

/** One DNS name, lowercase, at least two labels: `acme.com`, `eu.acme.co.uk`. */
const DOMAIN_NAME =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/

/**
 * A comma-separated list of email domains, lowercase, a leading `@` dropped (`@acme.com, Acme.io`
 * → `['acme.com', 'acme.io']`). Blank or absent is the empty list.
 */
export const csvDomains = z.preprocess(
  value =>
    typeof value === 'string'
      ? value
          .split(',')
          .map(s => s.trim().toLowerCase().replace(/^@/, ''))
          .filter(Boolean)
      : (value ?? []),
  z.array(z.string().regex(DOMAIN_NAME, 'a domain name, such as acme.com'))
)
