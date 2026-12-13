/**
 * What a logged error is allowed to say. Workers logs are kept and read outside the database, and
 * an error can carry what the database holds: drizzle puts a failed query's VALUES in its message
 * and on the object, a Postgres `detail` quotes a row, a fetch error quotes a URL with its token.
 * So only named fields are written, and their text is scrubbed: never "every property".
 *
 * The logger's serializer for `err` and `error` (`./logger.ts`). pino's own `stdSerializers.err`
 * writes every enumerable property and the whole message, which is the leak this exists to stop.
 */

const MAX_MESSAGE = 500
const MAX_FRAMES = 10
const MAX_CAUSES = 3

/**
 * Credential-shaped text, most specific first. The twin of kit-ai's `redactSecrets` patterns
 * (`models/internal/errors.ts`), repeated here because kit-core comes before kit-ai and cannot
 * import it: change both together. kit-ai's last pattern, any unbroken 32+ character run, is
 * {@link redactLongRun} here, because a log line must keep the ids a person reads it for.
 */
const SECRET_PATTERNS: RegExp[] = [
  /\b(?:authorization|x-api-key|api[-_]?key|auth[-_]?token)\b\s*[:=]\s*(?:bearer\s+)?\S+/gi,
  /\bBearer\s+\S+/gi,
  /\b(?:sk|fw|gsk|xai|pk)[-_][A-Za-z0-9._-]{8,}/gi,
  /\bAKIA[0-9A-Z]{8,}\b/g,
]

const LONG_RUN = /\b[A-Za-z0-9_-]{32,}\b/g
const UUIDS = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi

/**
 * An unbroken run of 32+ characters is credential-shaped when, its UUIDs taken out, 32+ characters
 * remain that mix letters and digits (a token, a key). A UUID, an id built around one (`run_<uuid>`)
 * and a run of letters or of digits alone (a name, a number) are kept.
 */
function redactLongRun(run: string): string {
  const rest = run.replace(UUIDS, '')
  return rest.length >= 32 && /[A-Za-z]/.test(rest) && /\d/.test(rest) ? '[redacted]' : run
}

/**
 * An address: a local part, then a domain ending in a dot-TLD. Never `@<digit>`, so a package path
 * in a stack (`pkg@1.2.3/…`) is left alone. Every quantifier is bounded, so a long run without an
 * `@` costs a fixed amount per character.
 */
const EMAIL =
  /[^\s@"'<>()]{1,64}@(?!\d)[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,8}\.[a-z]{2,24}\b/gi

/** How much of a text is scrubbed: the cap and a margin, cut at a word, so nothing is cut through. */
const SCRUB_WINDOW = MAX_MESSAGE * 2
/** A stack's frames are scrubbed in a larger window: ten frames of long paths. */
const STACK_WINDOW = 4000

/** `text` up to `max` characters, cut at its last whitespace so no token is left half-cut. */
function cutAtWord(text: string, max: number): string {
  if (text.length <= max) return text
  let end = max
  while (end > 0 && !/\s/.test(text.charAt(end - 1))) end--
  return `${text.slice(0, end)}…`
}

function scrub(text: string, window = SCRUB_WINDOW): string {
  const withoutValues = cutAtWord(text.replace(/\n\s*params:[\s\S]*$/, ''), window)
  return SECRET_PATTERNS.reduce(
    (out, pattern) => out.replace(pattern, '[redacted]'),
    withoutValues
      .replace(/(\/\/)[^\s/@]{1,256}@/g, '$1[redacted]@')
      .replace(EMAIL, '[email]')
      .replace(/\?[^\s"'?]{0,256}=[^\s"']*/g, '?[redacted]')
  ).replace(LONG_RUN, redactLongRun)
}

export interface LoggedError {
  type: string
  message: string
  code?: string | number
  status?: number
  stack?: string
  cause?: unknown
}

/**
 * The pino serializer for `err` and `error`. A value that is not an error passes through. Never
 * throws: an error whose properties throw when read (a getter, a revoked proxy) is written as its
 * type and `[unserialisable]`, so logging a failure never becomes a second one.
 */
export function serializeError(value: unknown, depth = 0): unknown {
  try {
    return serialize(value, depth)
  } catch {
    return { type: safeType(value), message: '[unserialisable]' }
  }
}

/** The error's name when reading it does not throw, else `Error`. */
function safeType(value: unknown): string {
  try {
    const name = (value as { name?: unknown } | null)?.name
    return typeof name === 'string' ? name.slice(0, 100) : 'Error'
  } catch {
    return 'Error'
  }
}

function serialize(value: unknown, depth: number): unknown {
  if (typeof value === 'string') return scrub(value).slice(0, MAX_MESSAGE)
  if (typeof value !== 'object' || value === null) return value
  const error = value as Record<string, unknown>
  if (typeof error.message !== 'string') return value
  const logged: LoggedError = {
    type: typeof error.name === 'string' ? error.name : 'Error',
    message: scrub(error.message).slice(0, MAX_MESSAGE),
  }
  if (typeof error.code === 'string' || typeof error.code === 'number') logged.code = error.code
  if (typeof error.status === 'number') logged.status = error.status
  if (typeof error.stack === 'string') {
    // The frames only, under a header of the SCRUBBED message: the stack's own first lines repeat
    // the raw message, values and all.
    const frames = error.stack.split('\n').filter(line => /^\s+at /.test(line))
    if (frames.length > 0) {
      const header = `${logged.type}: ${logged.message}`
      logged.stack = [header, scrub(frames.slice(0, MAX_FRAMES).join('\n'), STACK_WINDOW)].join(
        '\n'
      )
    }
  }
  if (error.cause !== undefined && depth < MAX_CAUSES) {
    // A cause that is not an error (a plain object, an array) is written as its type only: it can
    // hold anything, a failed query's values among them.
    const cause = serializeError(error.cause, depth + 1)
    logged.cause =
      cause === error.cause && typeof cause === 'object' && cause !== null ? typeOnly(cause) : cause
  }
  return logged
}

/** What a value that may hold anything is written as: its type, never its contents. */
function typeOnly(value: object): { type: string } {
  const name = (value as { constructor?: { name?: unknown } }).constructor?.name
  return { type: typeof name === 'string' && name !== '' ? name : 'Object' }
}

/** An object shaped like a query (`query` or `params`): its values may be people's data. */
function queryShaped(value: unknown): value is object {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Error) &&
    ('params' in value || 'query' in value)
  )
}

/**
 * The logger's `formatters.log`: every top-level field that is an Error goes through
 * `serializeError` (`err` and `error` already have it as their serializer), and a query-shaped
 * object (`query` or `params`) is reduced to its type, whatever key it is logged under.
 */
export function scrubLogFields(fields: Record<string, unknown>): Record<string, unknown> {
  let out = fields
  for (const [key, value] of Object.entries(fields)) {
    const serialised = key === 'err' || key === 'error'
    const safe =
      value instanceof Error && !serialised
        ? serializeError(value)
        : queryShaped(value)
          ? typeOnly(value)
          : value
    if (safe === value) continue
    if (out === fields) out = { ...fields }
    out[key] = safe
  }
  return out
}
