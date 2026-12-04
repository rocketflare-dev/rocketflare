---
breaking: false
migrations: []
areas: [ui]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`PageHeader` now wraps a long title on a phone instead of cutting it to a few letters, and keeps it to one truncated line from the `sm` breakpoint up.

- The title's `h1` carried `truncate` at every width. On a narrow screen, beside a badge, a long organisation or document name showed as a handful of characters and an ellipsis with no way to read the rest. It is now `min-w-0 break-words sm:truncate`.

## How to apply

- Take `packages/kit-ui/src/components/shared/PageHeader.tsx` and the new `packages/kit-ui/tests/ui/page-header-title.test.tsx`.
- A page that passed a shortened title, or wrapped its title in its own element to stop the truncation on phones, can pass the full title again.

## Conflicts to expect

`PageHeader.tsx` → the `h1`'s class list → keep the copy's own type classes, take `min-w-0 break-words sm:truncate`.

## Verify

- `pnpm test ui packages/kit-ui/tests/ui/page-header-title.test.tsx` passes.
- In a phone-width window, a page with a long title shows it whole, over two lines if needed.
