/**
 * `request(path, init?)` drives the real Hono app with test bindings and a collecting
 * ExecutionContext, then drains `waitUntil` so the per-request DB close (middleware/database.ts)
 * has completed before assertions run — the production path, no test hooks in src/. The app is the
 * one the app hands the test kit (`./test-app.ts`).
 */

import type { Hono } from 'hono'
import type { AppEnv } from '@rocketflare/kit-core/http/types'
import {
  createExecutionContext,
  createTestEnv,
  type TestEnv,
  waitOnExecutionContext,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { loadTestApp } from './test-app'

/**
 * Build the app now, over the units installed now (it is otherwise built at its first request), so
 * a file that splices fixture units in (`withServerPlugins`) never becomes the set it is built over.
 */
export async function buildAppNow(): Promise<void> {
  await (await loadTestApp()).buildApp()
}

export interface RequestOptions {
  /** Defaults to a fresh `createTestEnv()`. */
  env?: TestEnv
  /** Another `Hono<AppEnv>` (e.g. a router under test) instead of the full app. */
  app?: Hono<AppEnv>
  /** JSON body convenience — sets Content-Type and stringifies. */
  json?: unknown
}

export async function request(
  path: string,
  init: RequestInit = {},
  options: RequestOptions = {}
): Promise<Response> {
  const env = options.env ?? createTestEnv()
  const ctx = createExecutionContext()
  const headers = new Headers(init.headers)
  let body = init.body
  if (options.json !== undefined) {
    headers.set('Content-Type', 'application/json')
    body = JSON.stringify(options.json)
  }
  const target = options.app ?? (await (await loadTestApp()).app())
  const res = await target.request(path, { ...init, headers, body }, env, ctx)
  await waitOnExecutionContext(ctx)
  return res
}

export async function json<T = unknown>(res: Response): Promise<T> {
  return (await res.json()) as T
}
