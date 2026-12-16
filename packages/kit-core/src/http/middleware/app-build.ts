/**
 * The build this Worker runs, on every `/api/*` answer: `X-App-Build: <id>`. A tab left open
 * across a deploy compares it with the build it loaded (`<meta name="rf-build">`, kit-ui's
 * `app-version`) and, once they differ, reloads at the next navigation rather than failing on a
 * chunk the deploy removed (`docs/CONCEPTS.md` §7, "Deploy skew").
 *
 * The id is the `__RF_BUILD_ID__` define kit-tools' `buildIdentity()` gives the Worker's build;
 * `dev` where nothing defines it (`vite` dev, a test's `app.request`), which the UI never acts on.
 * Never a 101 (an upgrade's headers are immutable), never a response whose headers are (a
 * fetched one passed through).
 */
import { APP_BUILD_HEADER, DEV_BUILD_ID } from '@rocketflare/kit-contracts/app-build'
import { createMiddleware } from 'hono/factory'
import type { AppEnv } from '../types'

// Replaced by the Worker's build; module-scoped, so it declares no global.
declare const __RF_BUILD_ID__: string | undefined

/** The build id the Worker was built with, `dev` without one. */
export function workerBuildId(): string {
  return typeof __RF_BUILD_ID__ === 'string' && __RF_BUILD_ID__ !== ''
    ? __RF_BUILD_ID__
    : DEV_BUILD_ID
}

/** `X-App-Build` on every response beneath where it is mounted (`/api/*`). */
export const appBuildHeader = createMiddleware<AppEnv>(async (c, next) => {
  await next()
  if (c.res.status === 101 || c.res.headers.has(APP_BUILD_HEADER)) return
  try {
    c.res.headers.set(APP_BUILD_HEADER, workerBuildId())
  } catch {
    // An immutable response (a fetch passed through): it goes without.
  }
})
