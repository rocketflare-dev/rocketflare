---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A unit's own emails can use the kit's layout: `emailShell`, `emailButton` and `escapeHtml` from `@rocketflare/kit-sdk/email` (and `@/plugins/api`), the functions the kit's sign-in, invitation and access emails are drawn with.

- `emailShell(config, title, bodyHtml)` is the whole document: the app's name (`APP_NAME`) above, "Sent by …" below; `config` needs only `APP_NAME`, so `ctx.config` serves. `emailButton(url, label)` is the call to action with the link written out under it. `escapeHtml(value)` escapes a value for the body.
- They moved out of kit-core's private `email/outbound.ts` into the kit-internal `email/internal/layout.ts`; the kit's own emails are byte-for-byte what they were.
- New public members: `emailShell`, `emailButton`, `escapeHtml` in `@rocketflare/kit-sdk/email`; `@/plugins/api` re-exports them.

## How to apply

- Nothing is required. A unit that copied the kit's email HTML may replace the copy with `emailShell(ctx.config, subject, body)` and `emailButton(url, label)`, and send the result as an `email.send` job.
- In an app whose `apps/web/src/plugins/api/index.ts` was changed, add `emailButton`, `emailShell` and `escapeHtml` to its `@rocketflare/kit-sdk/email` re-exports.

## Conflicts to expect

- `apps/web/src/plugins/api/index.ts`, where an app changed its `@rocketflare/kit-sdk/email` re-exports: keep both sets.

## Verify

- `pnpm test config packages/kit-core/tests/config/email-layout.test.ts` passes.
- `pnpm gate` passes.
