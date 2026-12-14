---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-sdk/./plugin-types#ServerPlugin
    change: compatible
---

## What changed

An app or a unit adds https origins to the kit's content security policy through `cspSources` (a payment provider's script and frames, a tag manager), checked when the app is built, instead of editing `security-headers.ts`.

- `createSecurityHeaders(units, app)` and `contentSecurityPolicies(units, app)` in `@rocketflare/kit-core/http/middleware/security-headers`; `securityHeaders` is `createSecurityHeaders()` (the kit's policies alone, as before).
- The keys are `scriptSrc`, `styleSrc`, `imgSrc`, `fontSrc`, `connectSrc`, `frameSrc` (`CSP_SOURCE_DIRECTIVES`); `frame-src` is added as `'self'` plus the sources. The strict, embeddable and development-HTML policies all carry them; a public site's policy never does.
- Refused when the app is built, naming the source and its declarer: anything but a lower-case `https://host[:port]` origin with a public DNS name (a keyword such as `'unsafe-inline'`, a nonce or hash, any wildcard, `data:`, `blob:`, `http:`, a path, whitespace, `;`), another key, a value that is not a list, and a source in one directive two declarations name.
- The app's sources: `APP_CSP_SOURCES` in the new `apps/web/src/api/csp-sources.ts` (app-owned: an upgrade adds it once and never writes it again). A unit's: `cspSources` on its `ServerPlugin` or `defineDomain` definition.
- The development HTML policy now appends `'unsafe-inline'` to whatever `script-src` holds, so the extra sources stay in development too.

## How to apply

- Take the kit's `apps/web/src/api/index.ts` (it mounts `createSecurityHeaders(units, APP_CSP_SOURCES)` in place of `securityHeaders`) and the new `apps/web/src/api/csp-sources.ts`. Where the app edited `index.ts`, carry the two lines by hand: the `APP_CSP_SOURCES` import from `./csp-sources` and the `createSecurityHeaders` mount.
- An app that edited `packages/kit-core/src/http/middleware/security-headers.ts` to add sources (to `script-src`, or a `frame-src` line): write each origin in `APP_CSP_SOURCES` under its directive (`script-src https://js.vendor.example` becomes `scriptSrc: ['https://js.vendor.example']`; `frame-src 'self' https://a.example https://b.example` becomes `frameSrc: ['https://a.example', 'https://b.example']`), or in the owning unit's `cspSources`, then take the kit's file (`pnpm kit:upgrade --held packages/kit-core/src/http/middleware/security-headers.ts --resolved --reason "sources moved to cspSources"` if it was held). Also take the kit's `packages/kit-core/tests/config/security-headers.test.ts` if the app edited it to read its own `script-src`.
- A source the check refuses was weakening the policy: a path-limited source becomes its origin; a wildcard becomes the hosts it stood for; an inline snippet moves into a file the app serves.

## Conflicts to expect

`packages/kit-core/src/http/middleware/security-headers.ts` in an app that added sources there: keep the kit's file and move the sources to `cspSources`.

## Verify

- `pnpm test config packages/kit-core/tests/config/csp-sources.test.ts` and `pnpm test api packages/kit-core/tests/api/csp-sources-app.test.ts` pass (with `TEST_KIT_PACKAGES=kit-core` in an app).
- In development, a page's `Content-Security-Policy` response header lists the app's sources.
- `pnpm gate` passes.
