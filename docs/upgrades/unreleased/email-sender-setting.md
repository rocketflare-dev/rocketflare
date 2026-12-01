---
breaking: false
migrations: []
areas: [api, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A deployment names its email sender with `EMAIL_SENDER`: `resend` (the default, and what a missing var means) or `cloudflare`, which sends through an `EMAIL` `send_email` binding with no API key and no fallback.

- `sendEmail`, `hasEmail`, `requestMagicLink` and `requestSignInEmail` take the `EMAIL` binding as an optional last argument (`EmailBinding`), so existing calls compile and keep sending through Resend.
- `AppBindings` gains the optional `EMAIL?: EmailBinding`, the one `send` call the app makes (`OutboundEmail` in, `{ messageId }` out), declared in `config.ts` without Cloudflare's types.
- The parity test wants `[[send_email]]` identical in both tomls or in neither, and the `EMAIL` binding in a `cloudflare` toml.
- `pnpm provision` skips its Resend phases when the tomls say `cloudflare`; `email verify <env>` then checks the binding.
- The rationale and the comparison are in `docs/DEPLOY.md` § Email sender and `docs/CONCEPTS.md` §6.

## How to apply

- Take the kit's `apps/web/src/api/services/email.ts`, the `EMAIL_SENDER` key and `hasEmail` in `apps/web/src/config.ts`, and `AppBindings` in `apps/web/src/api/types.ts`.
- Pass the binding at the two kit call sites: `c.env.EMAIL` in `routes/auth/magic-link.ts`, `ctx.env.EMAIL` in `queues/handlers/email-send.ts`.
- Where your own code calls `sendEmail` directly (`rg "sendEmail\\(" apps/web/src`), pass `c.env.EMAIL` or `ctx.env.EMAIL` as the fourth argument. It is needed only under `cloudflare`, where a call without it logs the mail instead of sending it.
- Add `EMAIL_SENDER = "resend"` under `EMAIL_FROM` in BOTH tomls, with the kit's comment. Keep `resend` unless the app's owner asks for Cloudflare: an existing app does not change sender by upgrading.
- Run `pnpm web types` and commit `apps/web/worker-configuration.d.ts`.
- Add `EMAIL_SENDER=resend` to `apps/web/.dev.vars`, above `RESEND_API_KEY`.
- Only to move to Cloudflare Email Sending: follow `docs/DEPLOY.md` § Email sender (onboard the domain, the `[[send_email]]` block in both tomls, then the var).

## Conflicts to expect

- `apps/web/src/api/services/email.ts` → `sendEmail` is split into one function per sender; the templates did not move → take the kit's `sendEmail` and re-apply any sender or template the app added.

## Verify

- `pnpm test api apps/web/tests/api/email.test.ts` passes.
- `pnpm test config apps/web/tests/config/wrangler-parity.test.ts` passes.
- `pnpm gate` passes.
