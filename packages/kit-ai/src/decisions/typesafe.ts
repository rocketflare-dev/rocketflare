/**
 * TypeSafe's System One API (Jev) behind the `DecisionClient` seam. Plain `fetch`, no SDK:
 * `@typesafe-ai/sdk` targets Node ≥ 20 and the Worker needs nothing it adds.
 *
 *   POST {baseUrl}/v1/systemone   Authorization: Bearer <key>
 *   { model, state, questions }  →  { model, answers: { [id]: { type, noul|choice|score, probabilities?, confidence? } }, usage }
 *
 * The request is our `DecisionRequest` verbatim — the contract was written in TypeSafe's
 * vocabulary so this adapter maps nothing. What it does own:
 * - **Errors** become `AiError` by status (`codeForStatus`: 401/403 auth, 422 invalid_request,
 *   429/529 rate_limit, 5xx unavailable), so the agent runtime's retry classification applies.
 * - **429/529 retry here first**, briefly, with backoff (TypeSafe's guidance); a run-level retry is
 *   the second line, not the first.
 */
import type { FetchLike } from '../models/internal/client'
import { AiError, codeForStatus, normalizeAiError, redactSecrets } from '../models/internal/errors'
import { parseSystemOne, type SystemOneEngine } from './system-one'
import type { DecisionClient, DecisionResult } from './types'

const ENGINE: SystemOneEngine = { provider: 'typesafe', name: 'TypeSafe' }

export const TYPESAFE_BASE_URL = 'https://api.typesafe.ai'
/** A decision is a ~150 ms call; anything near this is an outage, not a slow answer. */
export const TYPESAFE_TIMEOUT_MS = 30_000
/** Waits before each retry of a 429/529. Two retries, then the error stands. */
export const TYPESAFE_RETRY_DELAYS_MS = [250, 1_000] as const

export interface TypesafeClientOptions {
  apiKey: string
  baseUrl?: string | null
  fetch?: FetchLike
  /** Injected for tests so a retry does not cost real time. */
  sleep?: (ms: number) => Promise<void>
}

export function createTypesafeClient(options: TypesafeClientOptions): DecisionClient {
  const doFetch = options.fetch ?? fetch
  const sleep = options.sleep ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)))
  const url = `${(options.baseUrl || TYPESAFE_BASE_URL).replace(/\/+$/, '')}/v1/systemone`

  async function post(body: string, signal: AbortSignal): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const res = await doFetch(url, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${options.apiKey}`,
          'content-type': 'application/json',
        },
        body,
        signal,
      })
      const retryable = res.status === 429 || res.status === 529
      const delay = TYPESAFE_RETRY_DELAYS_MS[attempt]
      if (!retryable || delay === undefined) return res
      await res.body?.cancel()
      await sleep(delay)
    }
  }

  return {
    provider: 'typesafe',
    method: 'typesafe',
    async ask(request, { model, signal }): Promise<DecisionResult> {
      const body = JSON.stringify({ model, state: request.state, questions: request.questions })
      let res: Response
      try {
        res = await post(body, signal ?? AbortSignal.timeout(TYPESAFE_TIMEOUT_MS))
      } catch (err) {
        throw normalizeAiError(err, 'typesafe')
      }
      if (!res.ok) throw await errorFrom(res)
      let json: unknown
      try {
        json = await res.json()
      } catch (err) {
        throw new AiError(
          'unknown',
          'typesafe',
          'TypeSafe returned a body that is not JSON',
          res.status,
          {
            cause: err,
          }
        )
      }
      return parseSystemOne(ENGINE, request, json, model, res.status)
    },
  }
}

/** The status decides the code; the body contributes at most a redacted sentence. */
async function errorFrom(res: Response): Promise<AiError> {
  let detail = ''
  try {
    const text = await res.text()
    detail = redactSecrets(text).replace(/\s+/g, ' ').trim().slice(0, 160)
  } catch {
    // the status is enough
  }
  const message = `TypeSafe answered ${res.status}${detail ? `: ${detail}` : ''}`
  return new AiError(codeForStatus(res.status), 'typesafe', message, res.status)
}
