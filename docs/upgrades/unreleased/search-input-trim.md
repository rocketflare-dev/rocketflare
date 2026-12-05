---
breaking: false
migrations: []
areas: [ui]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`SearchInput` now hands its page a trimmed search, with whitespace alone sent as no search, and a value the page sets itself cancels a debounce still pending.

- Every list query's `q` is `z.string().trim().min(1)`, so typing only spaces sent a search the API answered with a 400. The debounced `onChange` now receives `value.trim()`; the box itself keeps what the person typed.
- A debounce pending when the page changed `value` (a "clear filters" link) fired afterwards and put the old text back. The box now remembers what it last sent: the page echoing that back changes nothing, and any other value cancels the pending debounce and replaces the box's text.
- Behaviour an app could notice: an `onChange` that relied on receiving the untrimmed text now gets it trimmed.

## How to apply

- Take `packages/kit-ui/src/components/shared/SearchInput.tsx` and the new `packages/kit-ui/tests/ui/search-input.test.tsx`.
- A page that trimmed the search itself, or mapped a blank search to `undefined` before the query, can keep or drop that code; a `key` remount used to defeat the stale debounce can be removed.

## Conflicts to expect

`SearchInput.tsx` → the value-sync effect and the debounce callback change → take the kit's version, keep the copy's own markup.

## Verify

- `pnpm test ui packages/kit-ui/tests/ui/search-input.test.tsx` passes.
