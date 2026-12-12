---
breaking: false
migrations: []
areas: [ui]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ui/./components/shared#SectionPanel
    change: compatible
  - row: kit-ui/./components/shared#URLTabs
    change: compatible
  - row: kit-ui/./components/shared#TabConfig
    change: compatible
---

## What changed

Two small additions to kit-ui's shared blocks.

- **`SectionPanel`:**
  - It takes `id?`, set on its `<section>`, for a `#fragment` link from a contents list.
  - Its header's actions stay at the right end when they wrap under a long title (`ml-auto justify-end`).
- **`URLTabs`:**
  - It takes `keepMounted?`. Every tab's content stays mounted, with the inactive ones `hidden`, so an unsaved edit outlives a switch to another tab. The default is off.
  - `TabConfig.badge` is a `ReactNode`. A string or number is still drawn as the small badge; any other node draws itself.
  - A text space now separates the label from the badge. A tab's accessible name reads "Documents 3", where it read "Documents3".

## How to apply

- Nothing.
- A test that found a tab with a count by its exact old name (`{ name: 'Documents3' }`) now uses the spaced one, or a regex.
- An app that already made these edits: take the kit's files at the upgrade. `URLTabs.tsx` may differ from such an edit only in the badge's doc comment.

## Conflicts to expect

None for an app that made the same edits.

## Verify

- `pnpm test ui packages/kit-ui/tests/ui/section-panel.test.tsx packages/kit-ui/tests/ui/url-tabs.test.tsx` passes.
- `pnpm gate` passes.
