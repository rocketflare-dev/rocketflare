/**
 * Request pins for the UI's hooks: what a hook sends (method, path with its query, body, the
 * headers and credentials it sets) and what it does with each status it branches on, recorded at
 * `fetch`, so a hook rebuilt on a route contract is held to the request it sent before.
 *
 * `pinRequests(cases)` writes one test per case. A case renders its hook inside the app's UI
 * assembly and a query client, runs its action (a mutation's `mutate`), and compares the first
 * request with `sends`. A case with `answer` gives the hook that response instead of `{}` and
 * checks `after` once the hook has settled: the toast it showed, the error it holds.
 */

import { needTestKitUi, testAppKitUi } from '@rocketflare/kit-testkit/fixtures/test-app'
import {
  createTestQueryClient,
  type FetchLike,
  jsonResponse,
} from '@rocketflare/kit-testkit/fixtures/ui'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { expect, it, vi } from 'vitest'
import { useToastStore } from '../../../src/components/shared/Toast'
import { KitUiProvider } from '../../../src/kit-ui'

// Every pinned hook renders inside the app's UI assembly: load it before the file's tests run.
needTestKitUi()

/** One request as `fetch` received it. */
export interface SentRequest {
  method: string
  /** The path and query exactly as the hook wrote them. */
  url: string
  body?: unknown
  headers: Record<string, string>
  credentials?: string
}

/** The headers every `api` call sets. */
export const API_HEADERS = { 'content-type': 'application/json', 'x-requested-with': 'fetch' }

export interface PinCase<R> {
  /** `<hook>: <what>`, the test's title. */
  name: string
  /** The hook, called inside the providers. */
  hook: () => R
  /** What to do once it rendered (a mutation's `mutate`); a query sends by itself. */
  run?: (result: R) => void
  /** The first request, field by field (`headers` compared whole; `API_HEADERS` by default). */
  sends: Partial<SentRequest> & Pick<SentRequest, 'method' | 'url'>
  /** The answer to give (default 200 `{}`). */
  answer?: () => Response
  /** After the hook settled: what it did with the answer. */
  after?: (result: R, outcome: PinOutcome) => void | Promise<void>
}

export interface PinOutcome {
  /** The toasts shown, `type: message`. */
  toasts: string[]
  /** Every request sent. */
  sent: SentRequest[]
}

function headersOf(init: RequestInit | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  new Headers(init?.headers).forEach((value, key) => {
    out[key] = value
  })
  return out
}

/** Stub `fetch` to record each request and answer with `answer`. */
export function recordFetch(answer: (sent: SentRequest) => Response) {
  const sent: SentRequest[] = []
  const fn = vi.fn<FetchLike>(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const raw = init?.body
    const request: SentRequest = {
      method: (init?.method ?? 'GET').toUpperCase(),
      url,
      headers: headersOf(init),
      ...(init?.credentials && { credentials: init.credentials }),
      ...(raw !== undefined && raw !== null && { body: JSON.parse(String(raw)) as unknown }),
    }
    sent.push(request)
    return answer(request)
  })
  vi.stubGlobal('fetch', fn)
  return sent
}

/** Render `hook` inside the app's UI assembly and a fresh query client. */
export function renderPinnedHook<R>(hook: () => R) {
  const queryClient = createTestQueryClient()
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <KitUiProvider value={testAppKitUi()}>
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      </KitUiProvider>
    )
  }
  return { queryClient, ...renderHook(hook, { wrapper: Wrapper }) }
}

/** One test per case: the request it sends and, with `after`, what it does with the answer. */
export function pinRequests<R>(cases: readonly PinCase<R>[]): void {
  for (const c of cases) {
    it(c.name, async () => {
      const sent = recordFetch(() => (c.answer ? c.answer() : jsonResponse({})))
      const { result, queryClient } = renderPinnedHook(c.hook)
      if (c.run) act(() => c.run?.(result.current))
      await waitFor(() => expect(sent.length).toBeGreaterThan(0))
      const { headers = API_HEADERS, ...fields } = c.sends
      const { headers: actualHeaders, ...actual } = sent[0] as SentRequest
      expect(actual).toEqual({ credentials: 'include', ...fields })
      expect(actualHeaders).toEqual(headers)
      if (c.after) {
        await waitFor(() => expect(queryClient.isFetching() + queryClient.isMutating()).toBe(0))
        const toasts = useToastStore.getState().toasts.map(t => `${t.type}: ${t.message}`)
        await c.after(result.current, { toasts, sent })
      }
      await queryClient.cancelQueries()
      queryClient.clear()
    })
  }
}

/** A shared-envelope error response. */
export function envelope(status: number, code?: string, error = `Failed with ${status}`) {
  return jsonResponse({ error, statusCode: status, ...(code && { code }) }, status)
}
