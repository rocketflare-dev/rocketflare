# kit-core: http/middleware

Every middleware, one file each. `apps/web/src/api/index.ts` applies them in this order. **Each needs what
the earlier ones set, so a reorder breaks something without an error.** Paths starting with `src/` are
from kit-core's root.

| # | File | Why it sits here |
|---|---|---|
| 1 | `error-handler.ts` | first, so a config failure gets the envelope too |
| 2 | `request-logger.ts` | a request id for everything after it |
| 3 | `config.ts`, `platform.ts`, `units.ts`, `contracts.ts` | everything below reads them; no middleware reads `c.env` |
| 4 | `security-headers.ts`, `response-headers.ts` | covers the errors later middleware answers, and gives an API answer with no `Cache-Control` its `no-store` |
| 5 | `body-limit.ts` | before any parsing or database work |
| 6 | `cors.ts` | answers a preflight before `csrf` can refuse it |
| 7 | `csrf.ts` | a cheap refusal before a database client opens |
| 8 | `database.ts` | the first step with a real cost |
| 9 | `public-sites.ts` | before every mount, so a site host reaches none of them |
| 10 | `tracing.ts` | wraps the handler, then flushes |
| per mount | `auth.ts`, the unit middlewares, `feature.ts` | in that order: the door and the flag read what auth sets |

- **Return a 101 untouched**: setting a header on a WebSocket upgrade drops the socket. CORS skips
  upgrades too
- **`/mcp` and the OAuth documents answer their own CORS**: any origin, no credentials
- **Set `embeddable` only in a route that has proved the content type**, before any 304. Never by path,
  never for SVG
- **A site's visitor is resolved inside the nested dispatch, never on the outer context** (`public-sites.ts`): the outer
  variables are copied into the render the cache keeps. It has a database client of its own, since that render may still
  be running and what one remembers (`rememberForRequest`) the other must not read
- Defer through `deferOrAwait(c, fn)`, never `c.executionCtx.waitUntil`: the database client closes only
  after what it tracked has settled
- `resolveCookieAuthAllowingSuspended` is for `GET /auth/session` and `POST /auth/select-tenant` only,
  never a route that reads tenant data
- Read the session with `cookieJar(c)` and `readSessionToken`, never a cookie by name: the name differs on
  local http
- A missing feature is 404, not 403, which would confirm that it exists
- A limit on an action that costs money or sends mail is enforced in the service (`enforceRateLimit`), so
  a rewritten route cannot drop it
- A bare router in a test mounts the test kit's `testUnitsMiddleware` and `testContractsMiddleware`

## Adding one

1. `createMiddleware<AppEnv>(…)`. If it sets a context variable, add the field to `AppVariables` in
   `src/http/types.ts`, which names no platform type
2. Export it in `package.json` if the app mounts it, and insert it in `apps/web/src/api/index.ts` at the
   step whose inputs it needs
3. Update the table above and add a test
