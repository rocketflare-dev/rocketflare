/**
 * AI error normalisation: every provider failure becomes one `AiError` with a small, stable
 * `code` the routes/UI branch on, a redacted message (a vendor body can echo the request headers —
 * including the key that was just rejected), and `describeAiError` for the sentence a person sees.
 * `AiNotConfiguredError` is the 503 `ai_not_configured` envelope the resolver throws BEFORE any
 * stream opens.
 */
import type { AiProvider } from '@rocketflare/kit-contracts/ai/config'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { ServiceUnavailableError } from '@rocketflare/kit-core/http/errors'

export type AiErrorCode = 'auth' | 'rate_limit' | 'invalid_request' | 'unavailable' | 'unknown'

export class AiError extends Error {
  constructor(
    public readonly code: AiErrorCode,
    public readonly provider: AiProvider,
    message: string,
    public readonly status?: number,
    options?: { cause?: unknown }
  ) {
    super(redactSecrets(message), options)
    this.name = 'AiError'
  }
}

/**
 * A provider failure that a later attempt may not meet: `rate_limit` or `unavailable`. The rule an
 * agent run's step retry applies to an `AiError`; `auth`, `invalid_request` and `unknown` fail the
 * same way again until a person changes something. Anything that is not an `AiError` is `false`.
 */
export function isRetryableAiError(err: unknown): boolean {
  return err instanceof AiError && (err.code === 'unavailable' || err.code === 'rate_limit')
}

/**
 * Why a model call found no model it may use, beyond "nothing is configured at all":
 * `require_configured` — the call asked for an organisation-configured model only
 * (`ModelCallOptions.requireConfigured`) and the chain would have fallen to the platform key or
 * Workers AI; `strict_privacy` — the call is `privacy: 'strict'` and the model it resolved to is
 * Workers AI, a shared platform model; `unpriced_model` — the deployment pays for the model it
 * resolved to, a cost cap applies, and the price table (`priceFor`) cannot cost that model, so
 * the cap could never count it.
 */
export type AiNotConfiguredReason = 'require_configured' | 'strict_privacy' | 'unpriced_model'

/**
 * 503 `ai_not_configured`: nothing resolves for the tenant (no config row, no platform key), or
 * nothing it may use for THIS call (`reason`, also in `details.reason`). One error class for all
 * of them, so every caller that already answers the zero-key case answers these the same way.
 */
export class AiNotConfiguredError extends ServiceUnavailableError {
  constructor(
    scope: 'chat' | 'embeddings' = 'chat',
    readonly reason?: AiNotConfiguredReason
  ) {
    super(
      reason === 'require_configured'
        ? 'No AI model is configured for this organisation, and this call accepts no platform fallback. Add one in Settings → AI.'
        : reason === 'strict_privacy'
          ? 'This call requires strict privacy, which Workers AI cannot offer. Configure another chat provider in Settings → AI.'
          : reason === 'unpriced_model'
            ? 'A cost cap applies and this model has no known price. Choose a model with a price in Settings → AI.'
            : scope === 'chat'
              ? 'No AI chat provider is configured. Add one in Settings → AI, or set ANTHROPIC_API_KEY.'
              : 'No embeddings provider is configured. Add one in Settings → AI, bind Workers AI, or set EMBEDDINGS_API_KEY.',
      ERROR_CODES.aiNotConfigured
    )
    this.name = 'AiNotConfiguredError'
    if (reason) (this as { details?: unknown }).details = { reason }
  }
}

/** Longest error text any surface shows. Enough for a sentence, not a body. */
const MAX_ERROR_LENGTH = 200

/**
 * Patterns that must never reach a response body or a log line, most specific first. The last is
 * deliberately blunt: any unbroken 32+ char token in an error sentence is far more likely to be a
 * credential than something a reader needed.
 */
const LONG_TOKEN = /\b[A-Za-z0-9_-]{32,}\b/g
const SECRET_PATTERNS: RegExp[] = [
  /\b(?:authorization|x-api-key|api[-_]?key|auth[-_]?token)\b\s*[:=]\s*(?:bearer\s+)?\S+/gi,
  /\bBearer\s+\S+/gi,
  /\b(?:sk|fw|gsk|xai|pk)[-_][A-Za-z0-9._-]{8,}/gi,
  /\bAKIA[0-9A-Z]{8,}\b/g,
  LONG_TOKEN,
]

/** Replace anything credential-shaped with a marker. */
export function redactSecrets(text: string): string {
  return SECRET_PATTERNS.reduce((out, pattern) => out.replace(pattern, '[redacted]'), text)
}

/**
 * {@link redactSecrets} for what a person reads of their own call, where a long name is likelier than
 * a key: a run of 32 or more characters that is plainly words joined by hyphens (a page's slug) stays.
 */
export function redactForReader(text: string): string {
  return SECRET_PATTERNS.reduce(
    (out, pattern) =>
      out.replace(pattern, found =>
        pattern === LONG_TOKEN && isWordySlug(found) ? found : '[redacted]'
      ),
    text
  )
}

/**
 * Lower-case words, and at most three short numbers (`spring-price-list-for-partners-2026`). What a
 * key has and this refuses: capitals, letters and digits in one part, a part nobody could say, and
 * parts all of one length (a recovery code).
 */
function isWordySlug(token: string): boolean {
  const parts = token.split('-')
  const words = parts.filter(part => !/^\d{1,4}$/.test(part))
  return (
    words.length >= 3 &&
    parts.length - words.length <= 3 &&
    new Set(words.map(word => word.length)).size > 1 &&
    words.every(
      word =>
        /^[a-z]{1,20}$/.test(word) &&
        !/[^aeiouy]{6}/.test(word) &&
        (word.length < 4 || /[aeiouy]/.test(word))
    )
  )
}

/** Status → code. `null` status = transport failure. */
export function codeForStatus(status: number | null | undefined): AiErrorCode {
  if (status === null || status === undefined) return 'unavailable'
  if (status === 401 || status === 403) return 'auth'
  if (status === 429 || status === 529) return 'rate_limit'
  if (status === 400 || status === 404 || status === 413 || status === 422) return 'invalid_request'
  if (status >= 500) return 'unavailable'
  return 'unknown'
}

/** Exhausted-account phrases providers are KNOWN to send (Anthropic 400, OpenAI 429). */
const ACCOUNT_EXHAUSTED = [
  /credit balance is too low/i,
  /insufficient_quota/i,
  /exceeded your current quota/i,
]

/**
 * The Workers AI binding throws a plain `Error` with no status; its message names the platform's
 * internal code (`3040: Capacity temporarily exceeded, please try again.`). Only the codes whose
 * failure is transient are mapped, to the HTTP status the platform answers for them: 3040 is the
 * documented 429 "out of capacity" (developers.cloudflare.com/workers-ai/platform/errors/), and
 * 3043 is its internal server error, seen from the binding but not in that table. Every other
 * code — a missing model, the account's spent daily allocation — keeps no status and stays
 * terminal, as does the same text from any other provider.
 */
const WORKERS_AI_TRANSIENT_STATUS: Readonly<Record<string, number>> = { '3040': 429, '3043': 500 }

/** The status carried by an SDK error (`APIError.status`) or a `Response`-shaped failure, else null. */
function statusOf(err: unknown, provider: AiProvider): number | null {
  if (typeof err !== 'object' || err === null) return null
  const status = (err as { status?: unknown }).status
  if (typeof status === 'number') return status
  if (provider !== 'workers_ai' || !(err instanceof Error)) return null
  const code = /(?:^|\s)(\d{4}):\s/.exec(err.message)?.[1]
  return (code && WORKERS_AI_TRANSIENT_STATUS[code]) || null
}

/**
 * Turn whatever a provider/adapter threw into an `AiError`. Idempotent (an `AiError` passes
 * through), never throws itself, never keeps the raw body beyond a redacted, truncated sentence.
 */
export function normalizeAiError(err: unknown, provider: AiProvider): AiError {
  if (err instanceof AiError) return err
  const status = statusOf(err, provider)
  const raw = err instanceof Error ? err.message : String(err)
  if (err instanceof Error && (err.name === 'AbortError' || /abort/i.test(err.message))) {
    return new AiError(
      'unavailable',
      provider,
      'The request to the AI provider was aborted',
      undefined,
      {
        cause: err,
      }
    )
  }
  if (status !== null && ACCOUNT_EXHAUSTED.some(p => p.test(raw))) {
    return new AiError('auth', provider, 'The AI provider account is out of credit', status, {
      cause: err,
    })
  }
  const code =
    status !== null
      ? codeForStatus(status)
      : /timeout|ECONN|fetch failed|network/i.test(raw)
        ? 'unavailable'
        : 'unknown'
  const safe = redactSecrets(raw).trim()
  const message = safe.length > MAX_ERROR_LENGTH ? `${safe.slice(0, MAX_ERROR_LENGTH)}…` : safe
  return new AiError(
    code,
    provider,
    message || 'The AI provider call failed',
    status ?? undefined,
    {
      cause: err,
    }
  )
}

/** The actionable sentence for a person, derived from the code — never the vendor body. */
export function describeAiError(err: AiError): string {
  // An image refused before any request (`./images.ts`): the kit's own sentence, no vendor body.
  if (err.name === 'AiImageRefusedError') return err.message
  if (/out of credit/i.test(err.message)) {
    return 'The AI provider account is out of credit. Top up the account with the provider — the key and model are fine.'
  }
  switch (err.code) {
    case 'auth':
      return 'The AI provider rejected the credentials. Check the API key in Settings → AI.'
    case 'rate_limit':
      return 'The AI provider is rate-limited or overloaded right now. Wait a few seconds and retry.'
    case 'invalid_request':
      return err.status === 404
        ? 'The AI provider does not recognise the configured model. Check the model in Settings → AI.'
        : 'The AI provider rejected the request. This usually means the model id is wrong for this provider.'
    case 'unavailable':
      return 'The AI provider did not answer. Wait a moment and retry.'
    default:
      return err.status
        ? `The AI provider answered with an unexpected status (${err.status}).`
        : 'The AI provider call failed.'
  }
}
