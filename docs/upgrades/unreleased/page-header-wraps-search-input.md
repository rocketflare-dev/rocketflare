---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ui/./components/shared#SearchInput
    change: compatible
---

## What changed

**Behaviour change: `PageHeader` wraps by default, at every width.** From `sm` up, its title used to be cut to one line with an ellipsis. Now it wraps, and nothing in the header is cut off:

- The title block takes the row (`flex-1 basis-[28rem]`).
- The badges are a row of their own beside the title, which drops under it and wraps within itself when there is no room.
- The actions keep the right end (`ml-auto`), never grow wider than the header (`max-w-full`), and overflow to the right (`justify-end-safe`). Pass several badges or actions as a fragment, so each one wraps.
- A page whose long title used to sit on one line now takes two lines there.

`SearchInput` (kit-ui `components/shared`):

- **Blur report.** Leaving the box reports a pending search at once, so a click elsewhere ("Clear filters", a filter, a row) acts on the search as typed. A value set from outside still drops a pending report.
- **`inputRef`.** It reaches the `<input>`, for a caller that puts the cursor back.
- **New frame.** The frame is DaisyUI 5's: the `.input` is a `<label>`, and the icon and the bare field are its children. The icon used to be painted over by the input's own background.
- **`.search-input-field`.** The field carries this class, and `styles/kit.css` hides the browser's own clear button on it, which drew a second ×.

Tests:

- kit-ui `tests/ui/page-header-title.test.tsx` pins the wrapping, where it used to pin `sm:truncate`. The assertion that a phone never truncates stays.
- `tests/ui/search-input-blur.test.tsx` is new.

Docs: `.claude/rules/kit/ui.md`.

## How to apply

- Look at the pages whose titles are long on a wide screen: they now wrap. An app that wants the old one-line title from `sm` up passes its own heading styling, or keeps its edit to `PageHeader.tsx` (`kit:verify` lists it).
- A style that targeted `SearchInput`'s `input.input` targets the `label.input` frame, or `.search-input-field` for the field.
- An app that already made these edits: take the kit's files at the upgrade. They differ from such an edit only in their comments. An app that put the `.search-input-field` rule in its own `index.css` may drop it there.

## Conflicts to expect

`packages/kit-ui/src/components/shared/PageHeader.tsx` and `SearchInput.tsx`, and `tests/ui/page-header-title.test.tsx`, for an app that made the same change with other comments: take the kit's.

## Verify

- `pnpm test ui packages/kit-ui/tests/ui/page-header-title.test.tsx packages/kit-ui/tests/ui/search-input.test.tsx packages/kit-ui/tests/ui/search-input-blur.test.tsx` passes.
- `pnpm gate` passes.
