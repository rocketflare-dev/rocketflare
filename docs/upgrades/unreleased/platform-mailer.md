---
breaking: false
migrations: []
areas: [api, config, tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The Cloudflare email sender of 0.52.0 is a platform member, `platform.mailer`, so no kit code reads the `EMAIL` binding; `EMAIL_SENDER` is a key of kit-core's config slice, and the mailer has a conformance suite.

- `Platform` gains `mailer: Mailer | null` (`apps/web/src/platform/types.ts`: `Mailer`, `OutgoingEmail`). On Cloudflare it is Email Sending over the `EMAIL` `send_email` binding (`apps/web/src/platform/cloudflare/mailer.ts`, the one file that reads it), `null` without the binding. `EMPTY_PLATFORM.mailer` is `null`.
- `sendEmail(cfg, logger, message, mailer?)`, `requestMagicLink(db, cfg, logger, input, mailer?)` and `hasEmail(cfg, mailer?)` take the platform's mailer where 0.52.0 took the binding (`EmailBinding`), and `MagicLinkDeps` gains an optional `mailer`. The magic-link route passes `platformOf(c).mailer`, the `email.send` handler `ctx.platform.mailer`. Which sender sends is unchanged: `EMAIL_SENDER` names it, the other is never tried.
- 0.52.0's `EmailBinding` and `OutboundEmail` are not in the 1.0 line: `AppBindings` (`apps/web/src/env.ts`) types `EMAIL` as Cloudflare's own `SendEmail`, and the binding fake `RecordingSendEmail` (`apps/web/tests/mocks/bindings.ts`) implements it, so a test passes it with no cast.
- `EMAIL_SENDER` is declared in `coreConfig` (`apps/web/src/kit-config/core.ts`), with 0.52.0's values and default.
- `@testkit/conformance/platform/mailer` (`describeMailer`) states the mailer's rules and asserts them; `apps/web/tests/config/platform-mailer-conformance.test.ts` runs it over the Cloudflare mailer and over the new neutral fake `RecordingMailer` (`apps/web/tests/mocks/email.ts`).

## How to apply

- Take the kit's `apps/web/src/platform/{types.ts,cloudflare/mailer.ts,cloudflare/platform.ts}`, `apps/web/src/kit-config/core.ts`, `apps/web/src/api/services/email.ts`, `apps/web/src/api/auth/magic-link-sign-in.ts`, `apps/web/src/api/routes/auth/magic-link.ts`, `apps/web/src/api/queues/handlers/email-send.ts` and `apps/web/src/env.ts`.
- Where the copy's own code passed `c.env.EMAIL` or `ctx.env.EMAIL` to `sendEmail` (0.52.0's step 3), pass `platformOf(c).mailer` or `ctx.platform.mailer` instead; an import of `EmailBinding` or `OutboundEmail` becomes `Mailer` or `OutgoingEmail` from `apps/web/src/platform/types`.
- A copy that builds a `Platform` object by hand adds `mailer` (`null`, or a `Mailer`).
- Take the kit's `apps/web/tests/kit/conformance/platform/mailer.ts`, `apps/web/tests/config/platform-mailer-conformance.test.ts` and `apps/web/tests/mocks/{bindings,email}.ts`.

## Conflicts to expect

- `apps/web/src/api/services/email.ts` → `sendEmail`'s fourth parameter is `mailer?: Mailer | null`, and the Cloudflare send is `sendViaMailer` over it; the `{ name, email }` sender is built in `platform/cloudflare/mailer.ts` → take the kit's and re-apply any sender or template the app added.

## Verify

- `pnpm test config apps/web/tests/config/platform-mailer-conformance.test.ts` passes.
- `pnpm test api apps/web/tests/api/email.test.ts apps/web/tests/api/jobs-consumer.test.ts` passes.
- `pnpm gate` passes.
