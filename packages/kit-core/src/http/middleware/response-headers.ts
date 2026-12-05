/**
 * Headers the app and its units add to every response the Worker answers: one middleware over
 * the app's own headers and every unit's `responseHeaders`, checked when it is built.
 *
 * Narrow on purpose. It only ADDS: a header a route already set keeps the route's value, and a
 * name the kit owns is refused, so neither the app nor a unit can remove or weaken the kit's
 * security headers (`security-headers.ts`, which runs outside this and sets its own last), its
 * cookies, its CORS answer, its caching or its framing. A refused name, a malformed one, a value
 * with a line break, or a name two sources set stops the app where it is built, naming the header
 * and who set it.
 *
 * Which responses: every one that passes through the Worker — API, `/auth`, errors, and the SPA
 * shell when the Worker serves it (a request the asset layer does not answer itself). Never a
 * WebSocket upgrade (its headers are immutable), never a response on a public site host (a site
 * is not the app), never a static file or a browser navigation the asset layer answers before the
 * Worker runs: a header those must carry goes in a `_headers` file in the app's static folder.
 */
import { createMiddleware } from 'hono/factory'
import type { AppEnv } from '../types'

/** What `responseHeaders` reads of a unit: its id and its headers. */
export interface ResponseHeadersUnit {
  readonly id: string
  readonly responseHeaders?: Readonly<Record<string, string>>
}

/**
 * Names the kit owns, lower-cased: its security headers, cookies, framing and body headers, and
 * caching (one `Cache-Control` on every response would let a shared cache keep a person's API
 * answers). Every `Access-Control-*` name is refused too: CORS is the kit's. `X-Robots-Tag` is
 * allowed (an app may ask for more than `NO_INDEX`'s noindex, which wins when set).
 */
const REFUSED = new Set([
  'content-security-policy',
  'content-security-policy-report-only',
  'strict-transport-security',
  'x-content-type-options',
  'x-frame-options',
  'referrer-policy',
  'permissions-policy',
  'set-cookie',
  'cache-control',
  'content-type',
  'content-length',
  'content-encoding',
  'transfer-encoding',
  'connection',
  'location',
  'vary',
])

const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/

/** The reason a header cannot be set this way, or null. */
function refusal(name: string, value: string): string | null {
  const lower = name.toLowerCase()
  if (!HEADER_NAME.test(name)) return 'is not a valid header name'
  if (REFUSED.has(lower) || lower.startsWith('access-control-')) {
    return "is the kit's own and cannot be set or replaced by the app or a unit"
  }
  if (/[\r\n]/.test(value)) return 'has a line break in its value'
  return null
}

/**
 * The middleware over the app's own headers and every unit's. Throws when built if a header is
 * refused or two sources set one name, so the mistake is found where the app is assembled.
 */
export function responseHeaders(
  units: readonly ResponseHeadersUnit[],
  app: Readonly<Record<string, string>> = {}
) {
  const headers = new Map<string, { name: string; value: string; owner: string }>()
  const sources = [
    { owner: 'the app', headers: app },
    ...units.map(u => ({ owner: `the unit '${u.id}'`, headers: u.responseHeaders ?? {} })),
  ]
  for (const source of sources) {
    for (const [name, value] of Object.entries(source.headers)) {
      const why = refusal(name, value)
      if (why) throw new Error(`Response header '${name}' (${source.owner}) ${why}.`)
      const seen = headers.get(name.toLowerCase())
      if (seen) {
        throw new Error(
          `Response header '${name}' is set by both ${seen.owner} and ${source.owner}: keep one.`
        )
      }
      headers.set(name.toLowerCase(), { name, value, owner: source.owner })
    }
  }
  const list = [...headers.values()]
  return createMiddleware<AppEnv>(async (c, next) => {
    await next()
    if (list.length === 0 || c.res.status === 101 || c.get('publicSiteCsp')) return
    for (const { name, value } of list) {
      if (!c.res.headers.has(name)) c.header(name, value)
    }
  })
}
