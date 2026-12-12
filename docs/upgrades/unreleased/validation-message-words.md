---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

**Behaviour change:** a `validate()` refusal's 400 `error` now counts what failed and names the first field in words, `1 field is not valid — Email: Enter a valid email address (and n more)`, where it read `Invalid json: email: …`.

- kit-core `http/validate.ts`: `validationMessage(target, issues)` counts the distinct failing paths (`1 field is not valid`, `3 query parameters are not valid`, and so on per target) and names the first issue's field through `fieldLabel(path)`: its last named segment, camelCase and snake_case split, in sentence case (`contacts.0.email` → "Email", `unitSellAmount` → "Unit sell amount"). It then gives that issue's message and `(and n more)`. Both functions are exported.
- `details` is unchanged and still carries every zod issue; `code` is still `validation_failed`; `validateFor` is unchanged.
- The example plugin's `notes-order` test (both copies) matches the new start of the message.
- Docs: `docs/CONCEPTS.md` (Contracts) and `.claude/rules/kit/api.md`.

## How to apply

- A test or client that matches the old message (`/^Invalid json/`, `'Invalid query: …'`) matches the new one instead, e.g. `/^\d+ fields? (is|are) not valid — /`, or asserts `code: 'validation_failed'` and reads `details`.
- A UI that showed `error` as is now shows the clearer line; nothing to change.
- An app that already made this edit to `validate.ts`: take the kit's file at the upgrade. It differs from such an edit only in its header comment.

## Conflicts to expect

`packages/kit-core/src/http/validate.ts` and `packages/kit-core/tests/config/validate.test.ts` for an app that made the same change with other comments: take the kit's.

## Verify

- `pnpm test config packages/kit-core/tests/config/validate.test.ts` passes.
- `pnpm gate` passes.
