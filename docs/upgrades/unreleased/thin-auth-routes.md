---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

Every security check of the sign-in routes moved out of `api/routes/auth/` into the identity layer, `api/auth/`, so the routes are thin examples an app can rewrite without weakening a check.

- New in `apps/web/src/api/auth/`: `oauth-sign-in.ts` (`startOAuthSignIn`, `finishOAuthSignIn`: the flow cookie, the state check, account linking, IdP-managed tenancy), `magic-link-sign-in.ts` (`requestEmailSignIn`, `verifyMagicLinkSignIn`, `requestMagicLink`, `requestSignInEmail`), `cli-login.ts` (`cliLoginStart`, `confirmCliLogin`, `validateCliRedirectUri`), `dev-login.ts` (`devSignIn`), `session-actions.ts` (`authMethods`, `selectSessionTenant`, `signOut`), `login.ts` (`establishSession`, `loginRequestMeta`, the old `completeLogin`) and `login-redirects.ts` (`safeRedirectPath`, `LoginErrorCode`, `AuthRedirect`).
- `apps/web/src/api/routes/auth/helpers.ts` is deleted; `routes/auth/sso.ts` moved to `apps/web/src/units/sso.ts` (`ssoDecisionFor`, unchanged).
- `api/auth/cookies.ts` functions take a `CookieJar` (`cookieJar(c)`) instead of the Hono context; `middleware/csrf.ts` gains `assertSameOrigin(cfg, url, headers)`, which `assertSameOriginRequest(c)` now wraps.
- `plugins/api/identity.ts` imports nothing from `routes/`; the plugin API's members are unchanged.
- `requestSignInEmail` takes `({ db, config, logger, sso }, input)`; `requestMagicLink` keeps its signature.
- Behaviour, status codes, redirects, cookies and error codes are unchanged; `packages/kit-core/tests/api/identity-sign-in-flows.test.ts` tests each moved check without a route.

## How to apply

- Take the kit's new files `packages/kit-core/src/identity/sign-in/oauth-sign-in.ts`, `magic-link-sign-in.ts`, `cli-login.ts`, `dev-login.ts`, `session-actions.ts`, `login.ts` and `login-redirects.ts`, and the kit's `packages/kit-core/src/identity/sessions/cookies.ts`, `sso-policy.ts` (the `SsoCheck` type), `plugin-login-methods.ts` (the exported `LoginMethodSource`), `packages/kit-core/src/http/middleware/csrf.ts` and `packages/kit-core/src/http/middleware/auth.ts` unchanged.
- Move `apps/web/src/api/routes/auth/sso.ts` to `apps/web/src/units/sso.ts` (the kit's version fixes the relative imports), and delete `apps/web/src/api/routes/auth/helpers.ts`.
- If the copy never edited a file under `apps/web/src/api/routes/auth/`, take the kit's `cli.ts`, `dev-login.ts`, `magic-link.ts`, `oauth.ts` and `session.ts` there unchanged.
- If the copy edited a route under `apps/web/src/api/routes/auth/`, keep the copy's own behaviour in the route but replace each block of logic the kit moved with a call to the matching identity function: `GET /auth/:provider` → `startOAuthSignIn`, its callback → `finishOAuthSignIn`, `POST /auth/magic-link/request` → `requestEmailSignIn`, `POST /auth/magic-link/verify` → `verifyMagicLinkSignIn`, `GET /auth/cli` → `cliLoginStart`, `POST /auth/cli/confirm` → `confirmCliLogin`, `POST /auth/dev-login` → `devSignIn`, `/auth/methods` → `authMethods`, `/auth/select-tenant` → `selectSessionTenant`, `/auth/logout` → `signOut`. Pass `cookieJar(c)` for cookies, `emails => ssoDecisionFor(db, cfg, emails, logger)` as `sso`, `() => resolveCookieAuth(c)` as `currentAuth`, and answer a returned `AuthRedirect` with `c.redirect(next.location, next.status)`. A check the copy added of its own belongs in the route before or after the call, never by re-implementing a moved check.
- Replace every remaining import of `routes/auth/helpers`: `completeLogin(c, db, cfg, user, tenantId)` becomes `establishSession({ db, config: cfg }, cookieJar(c), loginRequestMeta(c.req.raw.headers), user, tenantId)`, `safeRedirectPath` and `LoginErrorCode` come from `api/auth/login-redirects`, `loginErrorRedirect(c, code)` becomes `c.redirect(loginErrorPath(code), 302)`, and `ssoRequiredRedirect(c, decision, extra)` becomes `c.redirect(ssoRequiredLoginPath(decision, extra), 302)`.
- Replace every call of `setSessionCookie`, `clearSessionCookie`, `readSessionToken`, `setFlowCookie`, `clearFlowCookie` or `readFlowCookie` that passes the Hono context `c` with one that passes `cookieJar(c)`.
- In tests, import `requestMagicLink`, `requestSignInEmail` and `verifyUrl` from `@/api/auth/magic-link-sign-in`, `validateCliRedirectUri` from `@/api/auth/cli-login`, `safeRedirectPath` from `@/api/auth/login-redirects`, and change `vi.mock('@/api/routes/auth/sso', …)` to `vi.mock('@/units/sso', …)`. A test calling `requestSignInEmail(db, cfg, logger, input)` calls `requestSignInEmail({ db, config: cfg, logger, sso: emails => ssoDecisionFor(db, cfg, emails, logger) }, input)`.
- Take the kit's `packages/kit-core/tests/api/identity-sign-in-flows.test.ts` unchanged.

## Conflicts to expect

- `apps/web/src/api/routes/auth/*.ts` → logic replaced by calls into `api/auth/` → keep the copy's own additions around the calls, take the calls.
- `packages/kit-sdk/src/identity.ts` → imports moved from `routes/auth/helpers` to `api/auth/login*` and the `units/sso` import → take the kit's imports.

## Verify

- `grep -rnE "from '[^']*routes/auth/" apps/web/src apps/web/tests | grep -v "^apps/web/src/api/routes/"` prints only the `authRouter` import in `apps/web/src/api/index.ts`.
- `pnpm test api packages/kit-core/tests/api/identity-sign-in-flows.test.ts` passes.
- `node packages/kit-tools/bin/plugin-api-doc.mjs` reports the plugin surface up to date.
- `pnpm gate` passes.
