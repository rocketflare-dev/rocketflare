---
breaking: false
migrations: []
areas: [api, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

In development on an `http:` `APP_URL`, the session and OAuth flow cookies are now named for the port (`dev-session-3000`) and not `Secure`, so two local apps keep separate sessions and Safari stays signed in.

- Cookies ignore the port, so two apps on one machine (`localhost:3000`, `localhost:3100`) shared one `__Host-session` and each sign-in signed the other app out. Safari refuses a `Secure` cookie over `http://localhost`, and `__Host-` requires `Secure`, so it never kept a local session.
- `api/auth/cookies.ts`: `cookieJar(c)` applies the naming (`scopedCookieJar`, `cookieNameFor`, `localCookieScope`). Identity code keeps passing `SESSION_COOKIE_NAME` / `OAUTH_STATE_COOKIE_NAME` and `secure: true`; deployed, staging, and on any `https:` `APP_URL` (the dev tunnel) the cookie is still `__Host-session` with `Secure`, `Path=/` and no `Domain`. Production never takes the local naming, whatever its `APP_URL`.
- `middleware/csrf.ts` now reads the session through the same jar (`readSessionToken(cookieJar(c))`) instead of `getCookie` by name, so the CSRF check, the auth middleware, logout and the `/ws` upgrade agree on the name.
- A read falls back to `__Host-session`, which a browser signed in before the change still holds; logout clears both.
- New optional var `DEV_COOKIE_SCOPE` (`port`, the default when missing, or `host` for the deployed names locally). The test environment (`createTestEnv`) sets `host`, so existing tests and plugin tests that parse `__Host-session` keep working.
- Behaviour an app could notice: local scripts or docs that name `__Host-session` in a `curl` call must use a cookie jar (`-c`/`-b`) or the new name.

## How to apply

- Take `packages/kit-core/src/identity/sessions/cookies.ts`, `packages/kit-core/src/http/middleware/csrf.ts`, the `DEV_COOKIE_SCOPE` entry in `apps/web/src/config.ts`, the `DEV_COOKIE_SCOPE` line in `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`, and the new `packages/kit-core/tests/api/security/session-cookie-scope.test.ts`.
- Add the commented `DEV_COOKIE_SCOPE` lines to `apps/web/.dev.vars.example`, and the cookie note in `SETUP.md`.
- A copy that worked around the collision (a different host per app such as `127.0.0.1` vs `localhost`, or a renamed cookie in a local edit of `cookies.ts`) can remove the workaround; one that told Safari users to use the tunnel or another browser can drop that advice.
- A copy whose own code reads the session cookie with `getCookie(c, SESSION_COOKIE_NAME)` should read it with `readSessionToken(cookieJar(c))` instead, or it will miss the local cookie.

## Conflicts to expect

`cookies.ts` → `cookieJar` now wraps the raw jar in `scopedCookieJar` → keep any local cookie of the copy's own, take the wrapper.

## Verify

- `pnpm test api packages/kit-core/tests/api/security/session-cookie-scope.test.ts` passes.
- `pnpm dev`, sign in, and the browser holds `dev-session-3000` (not `Secure`); a second local app on another port stays signed in alongside it.
