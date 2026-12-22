---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-core/./platform/types#OutgoingEmail
    change: compatible
  - row: kit-testkit/./conformance/platform/mailer#SentMail
    change: compatible
---

## What changed

`platform.mailer.send` carries an optional `bcc`, `replyTo` and extra `headers`, and every mailer refuses a header it owns, a line break in a header, or a `bcc` or `replyTo` that is not one address.

- `OutgoingEmail` gains `bcc`, `replyTo` and `headers` (for `List-Unsubscribe`); the Cloudflare mailer passes them to the `EMAIL` binding and the test kit's `RecordingMailer` keeps them.
- `checkOutgoingEmail` (`@rocketflare/kit-core/email/outgoing`) runs in both mailers before anything is sent; a refusal rejects `send` with `OutgoingEmailError`. It also refuses a line break in `to`, `from` or `subject`.
- The mailer conformance suite adds M7 (the three fields arrive verbatim) and M8 (the refusals, nothing sent).
- The outbox (`queueEmail`) and Resend still carry none of the three.

## How to apply

- In an app whose `src/kit.ts` builds its own platform with its own `Mailer`, call `checkOutgoingEmail(message)` from `@rocketflare/kit-core/email/outgoing` first in its `send`, pass `bcc`, `replyTo` and `headers` to its sender, and return them from the `sent()` probe it hands `TestApp.platform.mailer`, so the mailer suite's M7 and M8 pass. <!-- applies: grep apps/web/src/**/*.ts implements Mailer -->
- An app that edited `packages/kit-platform-cloudflare/src/mailer.ts` or `packages/kit-core/src/platform/types.ts` to pass these fields itself keeps the kit's version and drops its own. <!-- applies: grep packages/kit-platform-cloudflare/src/mailer.ts bcc -->

## Conflicts to expect

- `packages/kit-platform-cloudflare/src/mailer.ts` → `send` calls `checkOutgoingEmail` and passes `bcc`, `replyTo`, `headers` → take the kit's.
- `packages/kit-core/src/platform/types.ts` → `OutgoingEmail` gains the three fields → take the kit's.

## Verify

- `pnpm test --kit kit-core packages/kit-core/tests/config/outgoing-email.test.ts` passes.
- `pnpm gate` passes.
