---
breaking: false
migrations: []
areas: [api, shared]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A mail subject is always sent on one line, and an organisation name no longer accepts control characters or line separators.

- `sendEmail` replaces each run of control characters or line separators in the subject with one space before either sender, and before the undelivered-mail log line.
- `tenantNameSchema` answers 400 for a name holding a control character, U+2028 or U+2029. A name stored earlier is left as it is and still produces a one-line subject.
- `docs/CONCEPTS.md` §6 records the rule.

## How to apply

- Take the kit's `sendEmail` and `singleLine` in `apps/web/src/api/services/email.ts`.
- Take the kit's `tenantNameSchema` in `packages/shared/src/tenants.ts`.
- Take the kit's `apps/web/tests/api/security/mail-subject-single-line.test.ts` and the new cases in `apps/web/tests/api/email.test.ts`.
- Where the app sends mail without `sendEmail` (`rg "EMAIL\\.send\\(|api.resend.com" apps/web/src`), pass the subject through the same replacement.

## Conflicts to expect

- `apps/web/src/api/services/email.ts` → `sendEmail` names its parameter `input` and builds `message` from it → keep that first line when re-applying a sender or template the app added.

## Verify

- `pnpm test api apps/web/tests/api/email.test.ts apps/web/tests/api/security/mail-subject-single-line.test.ts` passes.
- `pnpm gate` passes.
