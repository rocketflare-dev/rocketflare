/**
 * The route pins' harness: a case is one command and the request it sends first; `pinCases`
 * answers that request with a 401, a 403, a 404, a 500 and no server at all, and asserts the
 * request and what each answer ends in (exit code, message, code, hint). Shared by the kit's pins
 * (`route-pins.test.ts`) and the example commands' (`route-pins-examples.test.ts`).
 */

import type { CommandContext } from '@rocketflare/kit-cli/context'
import { expect, it } from 'vitest'
import type { FetchLike } from '../../../packages/kit-cli/src/api'
import { captureError, jsonResponse, TEST_KEY, tempStore, testContext } from './helpers'

/** One wire request, as the server sees it: method, path with its query, JSON body. */
export interface Sent {
  method: string
  path: string
  body?: unknown
}

export interface Case {
  name: string
  run: (ctx: CommandContext) => Promise<unknown>
  /** What the command sends first; a failing first request is the one these pins answer. */
  sends: Sent
}

type Answer = number | 'network'

/** A fetch answering every request with `answer`, and the requests it saw. */
function answering(answer: Answer) {
  const sent: Sent[] = []
  const fetch: FetchLike = async (input, init = {}) => {
    const url = new URL(input)
    sent.push({
      method: init.method ?? 'GET',
      path: `${url.pathname}${url.search}`,
      ...(typeof init.body === 'string' ? { body: JSON.parse(init.body) } : {}),
    })
    if (answer === 'network') throw new TypeError('fetch failed')
    return jsonResponse(
      { error: `refused with ${answer}`, statusCode: answer, code: `code_${answer}` },
      answer
    )
  }
  return { fetch, sent }
}

/** What each answer ends in: exit code, message, code and hint. */
const OUTCOMES: Record<string, { answer: Answer; exitCode: number; hint?: string }> = {
  '401': { answer: 401, exitCode: 2, hint: 'Run `rocketflare login` to authenticate.' },
  '403': { answer: 403, exitCode: 3, hint: 'Your role in this tenant does not allow that.' },
  '404': { answer: 404, exitCode: 1 },
  '500': { answer: 500, exitCode: 1 },
}

export async function contextFor(fetch: FetchLike) {
  const { store, cleanup } = await tempStore({
    ROCKETFLARE_API_KEY: TEST_KEY,
    ROCKETFLARE_URL: 'http://api.test',
  })
  const { ctx } = await testContext({ store, fetch })
  return { ctx, cleanup }
}

/** One test per case and answer: the request sent, and what the answer ends in. */
export function pinCases(cases: readonly Case[]): void {
  for (const c of cases) {
    for (const [label, outcome] of Object.entries(OUTCOMES)) {
      it(`${c.name}: ${label} → exit ${outcome.exitCode}`, async () => {
        const { fetch, sent } = answering(outcome.answer)
        const { ctx, cleanup } = await contextFor(fetch)
        try {
          const error = await captureError(c.run(ctx))
          // `evals promote` without `--run` would retry a 404 as a run: with `--run` it sends one.
          expect(sent[0]).toEqual(c.sends)
          expect({
            exitCode: error.exitCode,
            message: error.message,
            code: error.code,
            hint: error.hint,
          }).toEqual({
            exitCode: outcome.exitCode,
            message: `refused with ${label}`,
            code: `code_${label}`,
            hint: outcome.hint,
          })
        } finally {
          await cleanup()
        }
      })
    }
    it(`${c.name}: the server unreachable → exit 1, network_error`, async () => {
      const { fetch, sent } = answering('network')
      const { ctx, cleanup } = await contextFor(fetch)
      try {
        const error = await captureError(c.run(ctx))
        expect(sent[0]).toEqual(c.sends)
        expect({ exitCode: error.exitCode, code: error.code, message: error.message }).toEqual({
          exitCode: 1,
          code: 'network_error',
          message: 'Could not reach http://api.test (fetch failed)',
        })
      } finally {
        await cleanup()
      }
    })
  }
}
