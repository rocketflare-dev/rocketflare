---
breaking: false
migrations: []
areas: [ui]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ui/./components/agents/RunInputSummary#RunInputSummary
    change: compatible
---

## What changed

`RunInputSummary` takes `valueLabels?: InputValueLabels`. These are words for an agent input's enum values, by field name and then value (`{ target: { executive_summary: 'Executive summary' } }`). A JSON Schema enum carries no labels, so a page that knows what a value means passes them in.

- kit-ui `components/agents/inputSummary.ts`: `summariseInput(input, schema, valueLabels?)` replaces only a value the field's own enum offers. Free text, an unlisted value and an inherited key are shown as they are.
- `InputValueLabels` is exported beside `RunInputSummary`.

## How to apply

- Nothing.
- A page that shows a run's input with enum values may pass `valueLabels`, a stable object (a module constant).
- An app that already made this edit: take the kit's files at the upgrade. They are the same text.

## Conflicts to expect

None for an app that made the same edit.

## Verify

- `pnpm test config packages/kit-ui/tests/config/input-value-labels.test.ts` passes.
- `pnpm gate` passes.
